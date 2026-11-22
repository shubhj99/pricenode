(() => {
  const get = id => document.getElementById(id);
  const make = (tag, value) => {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  };
  const metrics = [
    {key:'revenue_paise', label:'Revenue', color:'#056a56', dash:''},
    {key:'contribution_paise', label:'Gross contribution', color:'#375cb5', dash:'8 3'},
    {key:'units', label:'Units sold', color:'#9c482a', dash:'2 4'}
  ];
  const format = (value, key) => key === 'units' ? value.toLocaleString('en-IN') : money(value);
  const history = document.createElement('article');
  history.className = 'card mc-card';
  history.hidden = true;
  history.innerHTML = `<div class="section-head"><div><p class="eyebrow">SYNTHETIC DEMO</p><h2>Sales performance</h2></div><label>Sales period <select id="mc-period"><option value="7">Last 7 recorded days</option><option value="30" selected>Last 30 recorded days</option><option value="90">Last 90 recorded days</option><option value="0">Full history</option></select></label></div>
    <p class="muted" id="mc-history-status" role="status"></p><div id="mc-trends" hidden><div class="mc-kpis" id="mc-kpis"></div>
    <p class="muted">Select metrics to compare. Each line starts at 100 on the first displayed day. Daily values appear in the table.</p>
    <div id="mc-chart"></div><details><summary>Daily values</summary><p><a id="mc-download" href="/api/demo-history.csv" download>Download SKU history (CSV)</a></p><div class="mc-values table-wrap"><table><thead><tr><th>Date</th><th>Revenue</th><th>Gross contribution</th><th>Units sold</th></tr></thead><tbody id="mc-days"></tbody></table></div></details></div>`;
  get('analytics-content').before(history);
  const selected = new Set(metrics.map(m => m.key));
  let days = [], historySeq = 0, count = 0;
  const svgNS = 'http://www.w3.org/2000/svg';
  function shape(type, attrs, value) {
    const node = document.createElementNS(svgNS,type);
    Object.entries(attrs).forEach(([key,val]) => node.setAttribute(key,val));
    if (value !== undefined) node.textContent = value;
    return node;
  }
  function drawChart(rows) {
    const svg = shape('svg', {viewBox:'0 0 840 220',class:'mc-chart',role:'img','aria-label':'Daily indexed sales metrics. Exact values in the daily values table.'});
    const series = metrics.filter(m => selected.has(m.key) && rows[0][m.key] > 0)
      .map(metric => ({metric, values:rows.map(row => row[metric.key]*100/rows[0][metric.key])}));
    if (!series.length) {get('mc-chart').textContent='Select a metric with a positive opening value to draw its trend.';return;}
    const indexes = series.flatMap(s => s.values);
    const low = Math.floor(Math.min(95,...indexes)/5)*5, high = Math.ceil(Math.max(105,...indexes)/5)*5;
    const y = value => 180-(value-low)*159/(high-low);
    const x = index => 51+index*767/Math.max(1,rows.length-1);
    for (let i=0;i<=4;i++) {
      const val = low+(high-low)*i/4;
      svg.append(shape('line',{x1:51,x2:818,y1:y(val),y2:y(val),stroke:'#d6dfda','stroke-dasharray':'3 4'}),
        shape('text',{x:46,y:y(val)+4,'text-anchor':'end',fill:'#486457','font-size':13},val.toFixed(0)));
    }
    for (const {metric,values} of series) {
      svg.append(shape('polyline',{points:values.map((v,i)=>x(i)+','+y(v)).join(' '),fill:'none',stroke:metric.color,'stroke-width':3,'stroke-dasharray':metric.dash}));
      svg.append(shape('circle',{cx:x(values.length-1),cy:y(values.at(-1)),r:3,fill:metric.color}));
    }
    svg.append(shape('text',{x:51,y:208,fill:'#486457','font-size':14},rows[0].date),
      shape('text',{x:818,y:208,'text-anchor':'end',fill:'#486457','font-size':14},rows.at(-1).date));
    get('mc-chart').replaceChildren(svg);
  }
  const metricButtons = metrics.map((m,i) => {
    const button = make('button','');
    button.className = 'mc-s'+i;
    button.append(make('span',m.label),make('strong',''));
    button.addEventListener('click',()=>{
      if(selected.has(m.key)) selected.delete(m.key); else selected.add(m.key);
      renderHistory();
    });
    get('mc-kpis').append(button);
    return button;
  });
  function renderHistory() {
    const rows = days.slice(-Number(get('mc-period').value));
    get('mc-trends').hidden = !rows.length;
    if (!rows.length) {get('mc-history-status').textContent='No demo sales records for this category.';return;}
    get('mc-history-status').textContent = count.toLocaleString('en-IN')+' SKUs · '+rows.length+' days · '+rows[0].date+' through '+rows.at(-1).date+' · Synthetic sales';
    metrics.forEach((m,i)=>{
      const btn = metricButtons[i];
      btn.setAttribute('aria-pressed',selected.has(m.key));
      btn.lastChild.textContent=format(rows.reduce((s,r)=>s+r[m.key],0),m.key);
    });
    drawChart(rows);
    get('mc-days').replaceChildren(...[...rows].reverse().map(r=>{
      const tr=make('tr','');tr.append(make('td',r.date),...metrics.map(m=>make('td',format(r[m.key],m.key))));return tr;
    }));
  }
  async function loadHistory() {
    const seq=++historySeq;
    history.hidden=state.workspace!=='demo';
    if(history.hidden) return;
    get('mc-download').href='/api/demo-history.csv?category='+encodeURIComponent(selection());
    get('mc-history-status').textContent='Loading demo sales history…';
    get('mc-trends').hidden=true;
    try {
      const result=await request('/api/demo-history?category='+encodeURIComponent(selection()));
      if(seq!==historySeq) return;
      days=result.days;count=result.sku_count;renderHistory();
    } catch(err) {if(seq===historySeq)get('mc-history-status').textContent=err.message+' · Select Refresh analytics to retry.';}
  }
  get('mc-period').addEventListener('change',renderHistory);
  get('analytics-refresh').addEventListener('click',loadHistory);

  const market=document.createElement('article');
  market.className='card mc-card';
  market.innerHTML=`<div class="market-head"><div><p class="eyebrow">COMPETITOR PRICES</p><h2>Market price scanner</h2></div><span class="market-mode">Public offer · advice only</span></div>
    <p class="muted" id="mc-sources" role="status">Loading retailer sources…</p>
    <div class="market-examples"><button type="button" id="mc-example" hidden>Use Amul butter demo listing</button> <button type="button" id="mc-ikea" hidden>Use IKEA POKAL demo listing</button></div><form class="mc-form" id="mc-scan"><label>Store product<select id="mc-sku" required></select></label>
    <label>Retailer product URL<input id="mc-url" type="url" placeholder="https://" required></label>
    <label class="mc-confirm"><input id="mc-match" type="checkbox" required> I checked that the brand, variant and pack size match this SKU.</label>
    <button type="submit" class="primary">Scan current price</button></form>
    <div id="mc-feedback" class="mc-scan-feedback" hidden><p role="status" class="mc-result" id="mc-scan-status"></p><dl class="mc-offer" id="mc-offer" hidden></dl></div>
    <details id="mc-log"><summary>Saved market observations</summary><div class="mc-values table-wrap"><table><thead><tr><th>Observed (IST)</th><th>Product</th><th>Retailer</th><th>Offer</th><th>Advice status</th></tr></thead><tbody id="mc-quotes"></tbody></table></div></details>`;
  get('decisions').querySelector('.execution-card').after(market);
  const examples = [
    {id:'mc-example',sku:'DEMO-PERISHABLE-C01-1',name:'Amul Unsalted Butter 100 g Carton',url:'https://bbnow.bigbasket.com/pd/40069116/amul-unsalted-butter-100-g-carton/'},
    {id:'mc-ikea',sku:'DEMO-GENERAL-C05-1',name:'IKEA POKAL Glass Clear Glass 35 cl',url:'https://www.ikea.com/in/en/p/pokal-glass-clear-glass-60623185/'}
  ];
  const ist=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'medium'});
  const time=stamp=>ist.format(new Date(stamp))+' IST';
  function listingKey(sku,url){
    let canonical=url;
    try{canonical=new URL(url).href;}catch{}
    return sku+' '+canonical.replace(/\/$/,'');
  }
  const failedScans=new Set();
  const states={
    current:'Current advice', held:'Store policy hold', expired:'Advice expired',
    changed:'Product changed', invalidated:'Superseded or unavailable', unavailable:'Advice unavailable'
  };
  const errorTitles={
    MARKET_BLOCKED:'Retailer blocked access (HTTP 403)', MARKET_CRAWL:'Listing excluded from scanning',
    MARKET_HTTP:'Retailer page unavailable', MARKET_NETWORK:'Retailer connection failed',
    MARKET_PARSE:'Offer could not be verified', MARKET_MATCH:'Product or pack mismatch',
    MARKET_STALE:'Retailer page too old'
  };
  let marketSeq=0, pending=false, observations=[], historyAvailable=false;
  let expiryTimer, lastResult;
  function quoteState(q){
    if(q.advice_state==='expired'||!q.expires_at||Date.parse(q.expires_at)<=Date.now())return 'expired';
    if(q.advice_state==='invalidated'||q.advice_state==='changed')return q.advice_state;
    if(!historyAvailable||failedScans.has(listingKey(q.sku,q.url)))return 'unavailable';
    return q.advice_state;
  }
  function reasonFor(q,status){
    if(status==='expired')return 'Run a new scan for current advice.';
    if(status==='unavailable')return 'Run a successful scan to refresh this listing.';
    return q.reason;
  }
  function feedback(status,title,message=''){
    get('mc-feedback').hidden=!title;
    get('mc-feedback').dataset.status=status;
    get('mc-offer').hidden=true;
    get('mc-countdown')?.remove();
    get('mc-scan-status').replaceChildren(make('strong',title));
    if(message)get('mc-scan-status').append(make('span',message));
  }
  function updateCountdown(){
    const label=get('mc-countdown');
    if(!label||!lastResult)return;
    const seconds=Math.max(0,Math.ceil((Date.parse(lastResult.expires_at)-Date.now())/1000));
    label.textContent='Advice expires in '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  }
  setInterval(updateCountdown,1000);
  function showResult(){
    if(!lastResult)return;
    const q=lastResult,status=quoteState(q);
    feedback(status,states[status],reasonFor(q,status));
    const fields=[
      ['Exact match',q.title],['Retailer offer',money(q.price_paise)],
      ['Scanned',time(q.observed_at)],['Advice expires',q.expires_at?time(q.expires_at):'Unavailable']
    ];
    if(status==='current')fields.push(['Suggested price',money(q.recommended_paise)]);
    get('mc-offer').replaceChildren(...fields.map(([label,value])=>{
      const pair=make('div','');
      pair.append(make('dt',label),make('dd',value));
      return pair;
    }));
    get('mc-offer').hidden=false;
    if(status==='current'){const n=document.createElement('p');n.id='mc-countdown';n.className='muted';get('mc-offer').after(n);updateCountdown();}
  }
  function renderQuotes(){
    clearTimeout(expiryTimer);
    const now=Date.now();
    const expiries=[...observations,lastResult].filter(Boolean).map(q=>Date.parse(q.expires_at)).filter(t=>t>now);
    if(expiries.length)expiryTimer=setTimeout(renderQuotes,Math.min(...expiries)-now+5);
    const products=new Set(state.products.filter(inCategory).map(p=>p.sku));
    const quotes=observations.filter(q=>products.has(q.sku));
    get('mc-quotes').replaceChildren(...quotes.map(q=>{
      const status=quoteState(q), row=make('tr','');
      row.append(...[time(q.observed_at),q.sku,q.retailer+' · '+q.title,money(q.price_paise)].map(v=>make('td',v)));
      if(q.url)row.children[2].append(make('small',q.url));
      const advice=make('td','');
      advice.append(make('strong',status==='current'?money(q.recommended_paise):states[status]),make('small',reasonFor(q,status)));
      row.append(advice);
      return row;
    }));
    if(!quotes.length){
      const cell=make('td','No saved observations for this category.');
      cell.colSpan=5;
      const row=make('tr','');
      row.append(cell);
      get('mc-quotes').append(row);
    }
    showResult();
  }
  function syncProducts() {
    const select=get('mc-sku'),previous=select.value;
    select.replaceChildren(new Option('Choose a product',''),...state.products.filter(inCategory).map(p=>new Option(p.name+' · '+p.sku,p.sku)));
    if([...select.options].some(o=>o.value===previous)) select.value=previous;
    if(select.value!==previous) updateProductUrl();
    for(const sample of examples) get(sample.id).hidden=state.workspace!=='demo'||!state.products.some(p=>inCategory(p)&&p.sku===sample.sku&&p.name.toLowerCase()===sample.name.toLowerCase());
    renderQuotes();
  }
  function resetMatch() { lastResult=null;get('mc-match').checked=false;feedback('idle',''); }
  function updateProductUrl() {
    get('mc-url').value=examples.find(s=>s.sku===get('mc-sku').value&&!get(s.id).hidden)?.url||'';
    resetMatch();
  }
  get('mc-sku').addEventListener('change',updateProductUrl);
  for(const sample of examples) get(sample.id).addEventListener('click',()=>{
    if(pending) return;
    get('mc-sku').value=sample.sku;updateProductUrl();get('mc-match').focus();
  });
  get('mc-url').addEventListener('input',resetMatch);
  async function loadMarket() {
    const seq=++marketSeq;
    try {
      const data=await request('/api/market');
      if(seq!==marketSeq) return;
      observations=data.observations;
      historyAvailable=true;
      if(lastResult)lastResult=observations.find(q=>q.id===lastResult.id)||{...lastResult,advice_state:'invalidated'};
      get('mc-sources').textContent='Supported retailers · '+data.sources.map(s=>s.name+' ('+s.channel+')').join(', ')+'. Offers reflect the public product page and may vary by delivery location.';
    } catch(error){
      if(seq!==marketSeq)return;
      historyAvailable=false;
      get('mc-sources').textContent='Market history could not be refreshed. '+error.message;
    }
    renderQuotes();
  }
  get('mc-scan').addEventListener('submit',async e=>{
    e.preventDefault();
    if(pending)return;
    pending=true;
    ++marketSeq;
    lastResult=null;
    const form=e.currentTarget;
    const body={sku:get('mc-sku').value,url:get('mc-url').value.trim(),confirmed:get('mc-match').checked};
    const key=listingKey(body.sku,body.url);
    failedScans.add(key);
    renderQuotes();
    const scanning=form.querySelector('button[type=submit]');
    form.setAttribute('aria-busy','true');
    scanning.disabled=true;
    const sameSelection=()=>get('mc-sku').value===body.sku&&get('mc-url').value.trim()===body.url;
    feedback('pending','Scanning public offer','Checking the listing and exact product match.');
    try {
      const {observation}=await request('/api/market/scan',body,30000);
      failedScans.delete(key);
      failedScans.delete(listingKey(observation.sku,observation.url));
      if(sameSelection()){
        lastResult=observation;
        historyAvailable=true;
        showResult();
      }
      await loadMarket();
    } catch(error){
      if(sameSelection()){
        const connection=['TimeoutError','AbortError','TypeError'].includes(error.name);
        feedback('error',errorTitles[error.code]||(connection?'Connection to scanner interrupted':'Scan unsuccessful'),error.message);
      }
      await loadMarket();
    } finally{
      pending=false;
      form.removeAttribute('aria-busy');
      scanning.disabled=false;
    }
  });
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)renderQuotes();});
  get('category-filter').addEventListener('change',()=>{syncProducts();loadHistory();});
  document.addEventListener('pricenode:refresh',()=>{syncProducts();loadHistory();loadMarket();});
  if(state.workspace){syncProducts();loadHistory();loadMarket();}
})();
