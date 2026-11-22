(() => {
  const panel=document.createElement('article');
  panel.className='card';
  panel.hidden=true;
  panel.innerHTML=`<p class="evidence-label">Actual/Observed POS</p><h2>Store sales and baseline</h2>
    <p class="muted">Import one completed IST day per SKU per row. Include zero-sales rows for complete coverage. The prior equal-length period is a descriptive baseline.</p>
    <details><summary>Import POS and closing stock CSV</summary>
      <p class="muted">Columns: date_ist, sku, units_sold, revenue_paise, avg_price_paise, is_promo, is_stockout and optional closing_stock, cogs_paise, waste_units, waste_cost_paise. Flags use true/false. Legacy daily CSV remains supported. Use YYYY-MM-DD and integer values. A corrected file updates matching SKU dates.</p>
      <form id="pos-import"><label>POS CSV<input type="file" accept=".csv,text/csv" required></label><button class="primary">Import daily rows</button></form>
      <p id="pos-import-status" role="status"></p><ul id="pos-issues"></ul>
    </details>
    <form id="pos-report" class="form-grid">
      <label>Period end (IST)<input type="date" required></label>
      <label>Period length<select><option value="7">7 days</option><option value="28">28 days</option><option value="84">84 days</option></select></label>
      <button>Compare periods</button>
    </form>
    <p id="pos-status" role="status"></p><div id="pos-results" class="table-wrap" hidden></div>`;
  document.querySelector('#analytics-content').before(panel);
  const get=id=>panel.querySelector('#'+id);
  const form=get('pos-report'),end=form.querySelector('input'),days=form.querySelector('select');
  end.value=new Date(Date.now()+19800000-86400000).toISOString().slice(0,10);
  end.max=end.value;
  let revision=0;
  function reportTable(data){
    const table=document.createElement('table');
    const heading=table.createTHead().insertRow();
    for(const text of ['Period','Units','Revenue','SKU-days recorded','Closing stock at period end','Observed contribution','Write-off units / cost']){
      const th=document.createElement('th');
      th.scope='col';
      th.textContent=text;
      heading.append(th);
    }
    const body=table.createTBody();
    for(const p of [data.actual,data.baseline]){
      const row=body.insertRow();
      for(const value of [p.from+' – '+p.to,p.rows?p.units:'—',p.rows?money(p.revenue_paise):'—',
        p.rows+' / '+p.expected_rows,p.closing_stock_skus?p.closing_stock_at_end+' units ('+p.closing_stock_skus+' SKUs)':'—',p.contribution_paise==null?'—':money(p.contribution_paise),
        (p.waste_units??'—')+' / '+(p.waste_cost_paise==null?'—':money(p.waste_cost_paise))])
        row.insertCell().textContent=value;
    }
    get('pos-results').replaceChildren(table);
    get('pos-results').hidden=false;
    get('pos-status').textContent=data.delta
      ?'Period difference · '+data.delta.units+' units · '+money(data.delta.revenue_paise)
      :'Period difference requires complete SKU-day coverage in both periods.';
  }
  async function load(){
    if(panel.hidden||!form.checkValidity())return;
    const run=++revision;
    get('pos-results').hidden=true;
    get('pos-status').textContent='Loading observed POS history…';
    try{
      const query=new URLSearchParams({end:end.value,days:days.value,category:selection()});
      const data=await request('/api/pos?'+query);
      if(run===revision)reportTable(data);
    }catch(error){if(run===revision)get('pos-status').textContent=error.message;}
  }
  form.addEventListener('submit',event=>{event.preventDefault();load();});
  form.addEventListener('change',load);
  document.querySelector('#category-filter').addEventListener('change',load);
  document.addEventListener('pricenode:refresh',()=>{
    panel.hidden=state.workspace!=='live';
    load();
  });
  const upload=get('pos-import');
  upload.addEventListener('submit',async event=>{
    event.preventDefault();
    const button=upload.querySelector('button');
    if(button.disabled)return;
    const status=get('pos-import-status'),issues=get('pos-issues');
    issues.replaceChildren();
    button.disabled=true;
    status.textContent='Validating and importing POS rows…';
    try{
      const file=upload.querySelector('input').files[0];
      if(file.size>800000)throw Error('Use a CSV below 800 KB. Split large extracts by date.');
      const {head,rows}=readCsvTable(await file.text());
      const modern=head.includes('date_ist');
      const required=modern?['date_ist','sku','units_sold','revenue_paise','avg_price_paise','is_promo','is_stockout']:['sku','date','units','revenue_paise'];
      for(const field of required)if(!head.includes(field))throw Error('Missing column '+field);
      for(const field of head)if(![...required,'closing_stock','cogs_paise','waste_units','waste_cost_paise'].includes(field))throw Error('Unexpected column '+field);
      const records=rows.map((row,index)=>{
        if(row.length!==head.length)throw Error('Data row '+(index+1)+' has the wrong number of columns.');
        const getField=key=>row[head.indexOf(key)]?.trim()||'';
        const number=key=>/^\d+$/.test(getField(key))?Number(getField(key)):-1;
        const flag=key=>getField(key)==='true'?true:getField(key)==='false'?false:null;
        const common={sku:getField('sku'),revenue_paise:number('revenue_paise'),closing_stock:getField('closing_stock')?number('closing_stock'):null};
        for(const key of ['cogs_paise','waste_units','waste_cost_paise'])if(getField(key))common[key]=number(key);
        return modern?{...common,date_ist:getField('date_ist'),units_sold:number('units_sold'),avg_price_paise:number('avg_price_paise'),
          is_promo:flag('is_promo'),is_stockout:flag('is_stockout')}:{...common,date:getField('date'),units:number('units')};
      });
      const result=await request('/api/pos',{rows:records});
      status.textContent=result.changed+' daily records saved · '+(result.received-result.changed)+' unchanged.';
      await load();
    }catch(error){
      status.textContent=error.message;
      for(const issue of error.issues?.slice(0,20)??[]){
        const item=document.createElement('li');
        item.textContent='Data row '+issue.row+' · '+issue.message;
        issues.append(item);
      }
      if(error.issues?.length>20)status.textContent+=' Showing the first 20 rejected rows.';
    }finally{button.disabled=false;}
  });
})();
