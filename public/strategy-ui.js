(() => {
  const section=document.querySelector('#analytics');
  const panel=document.createElement('article');
  panel.className='card strategy';
  panel.innerHTML=`
    <h2>Time series &amp; rule studio</h2>
    <p class="muted">Compare past sales, today’s inventory and two projected price paths.</p>
    <form id="strategy-form">
      <div class="form-grid">
        <label>Category<select id="strategy-category"></select></label>
        <label>Product<select id="strategy-sku"></select></label>
        <label class="full">Daily sales history · optional JSON<input id="strategy-history" type="file" accept=".json,application/json"><small>One row per SKU per IST date. Use date, sku, units, price_paise and optional cost_paise. Select the original file again to replace history.</small></label>
      </div>
      <details class="strategy-config"><summary>Forecast assumptions &amp; price limits</summary><div class="form-grid" id="strategy-settings"></div></details>
      <div class="section-head"><h3>Markdown rules</h3><button id="strategy-add" type="button">Add rule</button></div>
      <p class="muted">When multiple conditions match, the deepest markdown from base price wins before price limits are applied. Approved calendar plans take precedence.</p>
      <div id="strategy-rules"></div>
      <div class="planner-actions"><button class="primary" id="strategy-run" type="submit" disabled>Run comparison</button><button id="strategy-export" type="button" disabled>Download comparison</button></div>
    </form>
    <p id="strategy-status" role="status" aria-live="polite"></p>
    <div id="strategy-result" hidden>
      <div class="strategy-cards"></div>
      <label>Trend measure <select id="strategy-metric"><option value="revenue_paise">Revenue</option><option value="units">Units sold</option><option value="contribution_paise">Gross contribution</option></select></label>
      <p class="strategy-legend"><span>● <span id="strategy-history-label">Imported sales record</span></span><span>– – Projected · existing policy</span><span>● Projected · scenario</span></p>
      <canvas width="1100" height="300" aria-label="Trends by IST date. Values are also available in the daily data table."></canvas>
      <p class="muted">Projections start tomorrow with today’s stock. Prices are evaluated once at opening. Demand uses entered hourly velocity, assumed elasticity and the saved seasonality profile. Stock carries forward without replenishment. Today’s sales record may be partial.</p><details><summary>Daily data and coverage</summary><div class="table-wrap" id="strategy-data"></div></details>
      <details><summary>Today's SKU price decisions</summary><div class="table-wrap" id="strategy-quotes"></div></details>
    </div>`;
  section.querySelector('#analytics-content').before(panel);
  const $=selector=>panel.querySelector(selector);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=value=>value==null?'—':new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(value/100);
  const quantity=value=>value==null?'—':Number(value).toLocaleString('en-IN',{maximumFractionDigits:2});
  const number=(key,value)=>key==='units'?quantity(value):money(value);
  const fields={
    sellingHours:['Selling hours per day',1,24],openHour:['Opening hour IST (0–23)',0,23],days:['Projection days',1,14],
    demandPct:['Demand relative to entered velocity (%)',0,300],elasticity:['Assumed price elasticity',-5,-0.1,0.1],
    floorPct:['Minimum markup on unit cost (%)',0,200],upliftPct:['Maximum uplift from base (%)',0,15],
    minMovePct:['Minimum price movement (%)',0,40],stepPaise:['Price ladder step (paise)',1,100000],
    maxChanges:['Daily price changes per SKU',0,50],approvalPct:['Flag change for approval at (%)',0,100],
    highValuePaise:['Flag stock value for approval at (₹)',0,10000000000]
  };
  let meta, result, setupSequence=0;
  const categoryOptions=()=>'<option value="all">All categories</option>'+Object.entries(meta.categories).map(([key,v])=>`<option value="${esc(key)}">${esc(v.label)}</option>`).join('');
  function productOptions(){
    const prior=$('#strategy-sku').value;
    $('#strategy-sku').innerHTML='<option value="">All products</option>'+meta.products.filter(p=>$('#strategy-category').value==='all'||p.category===$('#strategy-category').value).map(p=>`<option value="${esc(p.sku)}">${esc(p.name)} · ${esc(p.sku)}</option>`).join('');
    if([...$('#strategy-sku').options].some(o=>o.value===prior))$('#strategy-sku').value=prior;
  }
  function addRule(){
    const target=$('#strategy-rules');
    if(!meta||target.children.length>=12)return;
    const row=document.createElement('div');row.className='strategy-rule';
    row.innerHTML=`<label>Category<select name="category">${categoryOptions()}</select></label><label>Condition<select name="variable">${Object.entries(meta.ruleInputs).map(([key,v])=>`<option value="${esc(key)}">${esc(v.label)} ${v.operator}</option>`).join('')}</select></label><label>Threshold<input type="number" name="threshold" min="0" step="any" value="24" required></label><label>Markdown from base (%)<input type="number" name="markdown" min="1" max="60" value="10" required></label><button type="button" aria-label="Remove rule">Remove</button>`;
    const field=row.querySelector('[name=variable]'), threshold=row.querySelector('[name=threshold]');
    field.onchange=()=>{threshold.max=meta.ruleInputs[field.value].max;};field.onchange();
    row.querySelector('button').onclick=()=>{row.remove();$('#strategy-add').disabled=false;$('#strategy-add').focus();};
    target.append(row);field.focus();$('#strategy-add').disabled=target.children.length>=12;
  }
  async function setup(){
    const sequence=++setupSequence;
    const response=await fetch('/api/strategy',{signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error('Unable to load store inventory.');
    const latest=await response.json();
    if(sequence!==setupSequence)return;
    const first=!meta;meta=latest;
    if(first){
      $('#strategy-category').innerHTML=categoryOptions();
      $('#strategy-settings').innerHTML=Object.entries(fields).map(([key,[label,min,max,step]])=>`<label>${label}<input type="number" name="${key}" min="${min}" max="${max}" step="${step??(key==='highValuePaise'?0.01:1)}" value="${meta.scenarioDefaults[key]/(key==='highValuePaise'?100:1)}" required></label>`).join('')+'<label class="full"><span>Allow below-cost salvage in the last 24 hours for perishables</span><input name="salvage" type="checkbox"></label>';
    }
    productOptions();$('#strategy-run').disabled=!meta.products.length;
    if(!meta.products.length)$('#strategy-status').textContent='Add inventory to run a comparison.';
  }
  $('#strategy-category').onchange=productOptions;
  $('#strategy-add').onclick=addRule;
  $('#strategy-form').onsubmit=async event=>{
    event.preventDefault();$('#strategy-run').disabled=true;$('#strategy-export').disabled=true;$('#strategy-result').hidden=true;
    $('#strategy-status').textContent='Comparing both price paths…';
    try {
      const file=$('#strategy-history').files[0];let history=[],history_source='uploaded';
      if(file){
        if(file.size>5000000)throw Error('Select a JSON file under 5 MB with up to 5,000 daily rows.');
        const data=JSON.parse(await file.text());history=Array.isArray(data)?data:data?.observations;
        if(!Array.isArray(history))throw Error('Provide a JSON array or an object with an observations array.');
        if(history.length>5000)throw Error('Choose a file with at most 5,000 daily rows.');
        if(data?.provenance?.synthetic===true||history.some(r=>r?.synthetic===true))history_source='synthetic';
        history=history.map(r=>({date:r?.date,sku:r?.sku,units:r?.units,price_paise:r?.price_paise,cost_paise:r?.cost_paise}));
      }
      const config=Object.fromEntries(Object.keys(fields).map(key=>[key,$('#strategy-settings [name='+key+']').valueAsNumber*(key==='highValuePaise'?100:1)]));
      config.highValuePaise=Math.round(config.highValuePaise);config.salvage=$('#strategy-settings [name=salvage]').checked;
      const rules=[...$('#strategy-rules').children].map(row=>Object.fromEntries([...row.querySelectorAll('input,select')].map(el=>[el.name,el.type==='number'?el.valueAsNumber:el.value])));
      const response=await fetch('/api/strategy/simulate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({category:$('#strategy-category').value,sku:$('#strategy-sku').value,config,rules,history,history_source}),signal:AbortSignal.timeout(15000)});
      const data=await response.json();if(!response.ok)throw Error(data.error||'Comparison failed.');
      result=data;render();$('#strategy-export').disabled=false;
      $('#strategy-status').textContent=`${data.scope_count} SKUs · IST calendar · ${data.unknown_history_rows} history rows ignored because the SKU is absent from inventory.`;
    } catch(e){$('#strategy-status').textContent=e.message;}
    finally{$('#strategy-run').disabled=false;}
  };
  function table(head,rows){return '<table><thead><tr>'+head.map(v=>'<th scope="col">'+esc(v)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';}
  function render(){
    $('#strategy-history-label').textContent=result.history_source==='observed_pos'?'Actual/Observed POS':result.history_source==='synthetic'?'Imported synthetic history':'Imported sales record';
    const yesterday=result.actual.at(-2),tomorrow=result.scenario[0],baseline=result.baseline[0];
    const historySource=yesterday.observed_skus===0?'Missing history':result.history_source==='observed_pos'?'Actual/Observed POS':result.history_source==='synthetic'?'Synthetic Demo':'Uploaded sales';
    const inventorySource=state.workspace==='demo'?'Demo inventory snapshot':'Entered/Live';
    const cards=[
      ['t−1 · Yesterday',historySource,yesterday.units==null?'No record':money(yesterday.revenue_paise),`${yesterday.date} · ${yesterday.observed_skus}/${result.scope_count} SKUs recorded`],
      ['t · Today',inventorySource,quantity(result.current.reduce((n,r)=>n+r.stock,0))+' units on hand',`${result.today} · ${result.current.filter(r=>r.price!==r.saved).length} proposed price changes`],
      ['t+1 · Tomorrow','Projected/Assumed',money(tomorrow.revenue_paise),`${tomorrow.date} · ${money(tomorrow.revenue_paise-baseline.revenue_paise)} vs existing policy · projected revenue`]
    ];
    $('.strategy-cards').innerHTML=cards.map(([label,source,value,note])=>`<section class="strategy-period"><h3>${esc(label)}</h3><p class="evidence-label">${esc(source)}</p><strong>${esc(value)}</strong><small>${esc(note)}</small></section>`).join('');
    $('#strategy-quotes').innerHTML=table(['Product','Saved','Existing policy','Scenario','Status','Rule signal'],result.current.map(r=>[r.name+' · '+r.sku,money(r.saved),money(r.baseline),money(r.price),r.status,r.reason]));
    $('#strategy-result').hidden=false;plot();
  }
  function plot(){
    if(!result)return;
    const metric=$('#strategy-metric').value,points=[...result.actual,...result.scenario];
    const series=[result.actual.map(r=>r[metric]),[...Array(31).fill(null),...result.baseline.map(r=>r[metric])],[...Array(31).fill(null),...result.scenario.map(r=>r[metric])]];
    const values=series.flat().filter(v=>v!=null);
    const lo=Math.min(0,...values),hi=Math.max(lo+1,...values);
    const canvas=panel.querySelector('canvas'),ctx=canvas.getContext('2d'),width=canvas.width,height=canvas.height;
    const x=i=>120+i/(points.length-1)*(width-150),y=v=>height-42-(v-lo)/(hi-lo)*(height-66);
    ctx.clearRect(0,0,width,height);ctx.font='15px system-ui';
    const boundary=(x(30)+x(31))/2;
    ctx.fillStyle='#f0f6f3';
    ctx.fillRect(boundary,y(hi),x(points.length-1)-boundary,y(lo)-y(hi));
    ctx.strokeStyle='#719484';
    ctx.setLineDash([4,4]);
    ctx.beginPath();
    ctx.moveTo(boundary,y(hi));
    ctx.lineTo(boundary,y(lo));
    ctx.stroke();
    ctx.setLineDash([]);
    for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4;ctx.strokeStyle='#d8ded8';ctx.beginPath();ctx.moveTo(x(0),y(v));ctx.lineTo(x(points.length-1),y(v));ctx.stroke();ctx.fillStyle='#35413b';ctx.fillText(number(metric,v),4,y(v)+5);}
    [0,Math.round(30/2),30,points.length-1].filter((i,j,a)=>i===0||i-a[j-1]>=3||j===a.length-1&&i>33).forEach(i=>ctx.fillText(i===30?'Today':points[i].date.slice(5),x(i)-18,height-12));
    const colors=['#265687','#a24914','#086044'];
    series.forEach((list,index)=>{
      ctx.strokeStyle=ctx.fillStyle=colors[index];ctx.lineWidth=3;ctx.setLineDash(index===1?[7,5]:[]);
      ctx.beginPath();let previous=false;
      list.forEach((value,i)=>{if(value==null){previous=false;return;}if(previous)ctx.lineTo(x(i),y(value));else ctx.moveTo(x(i),y(value));previous=true;});ctx.stroke();ctx.setLineDash([]);
      list.forEach((value,i)=>{if(value!=null){ctx.beginPath();ctx.arc(x(i),y(value),index===2?3:2.5,0,2*Math.PI);ctx.fill();}});
    });
    $('#strategy-data').innerHTML=table(['IST date',$('#strategy-history-label').textContent,'SKUs recorded','Existing policy projection','Scenario projection','Scenario ending stock','Scenario expired stock'],points.map((p,i)=>[p.date,i<31?number(metric,series[0][i]):'—',i<31?p.observed_skus+'/'+result.scope_count:'—',number(metric,series[1][i]),number(metric,series[2][i]),quantity(p.remaining_units),quantity(p.expired_units)]));
  }
  $('#strategy-metric').onchange=plot;
  $('#strategy-export').onclick=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='pricenode-rule-comparison.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const refresh=()=>setup().catch(e=>{$('#strategy-status').textContent=e.message;});
  document.addEventListener('pricenode:refresh',refresh);
  refresh();
})();
