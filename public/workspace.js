const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const currencyFormatter=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2});
const money=p=>currencyFormatter.format(p/100);
const priceHTML=p=>{const [whole,decimals]=money(p).split('.');return esc(whole)+(decimals?'<span class="decimal">.'+esc(decimals)+'</span>':'');};
const date=s=>s?new Date(s).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'—';
let state={products:[],proposals:[],audit:[],checks:[],categories:{},export_scope:[]},decision=null,busy=false;
const selection=()=>$('#category-filter').value;
const inCategory=p=>selection()==='all'||p.category===selection();
const label=c=>state.categories[c]?.label||c;
const categoryDescriptions={
  perishable:'Use a distinct SKU per lot. Expiry and stock cover drive downward-only prices. Critical-expiry policy can allow a below-cost salvage price.',
  apparel:'Group each style and colour. Missing stock in both recorded M and L sizes can trigger XS, XXL or XXXL clearance. The standard floor is cost plus 8%, with upside capped at 15% over base and at MRP.',
  electronics:'Lifecycle and age can trigger clearance. The nominal floor is cost plus 8% and upside is capped at 15% over base and at MRP. An entered competitor reference is checked against the floor.',
  pharma:'Enter the batch, expiry and retailer-confirmed ceiling. Verify applicable statutory limits before use. Pricing uses unit cost as the floor and caps the quote at the entered ceiling, MRP, base and saved price.',
  general:'The nominal floor is cost plus 8%. Demand-led uplift is capped at 15% over base and at MRP. Optional expiry blocks expired stock.'
};
function notify(text,error=false){$('#message').textContent=text;$('#message').className=error?'error':'';}
async function request(path,body,timeout=15000){
  const response=await fetch(path,{...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),signal:AbortSignal.timeout(timeout)});
  let data;try{data=await response.json();}catch{throw Error('The server returned an unreadable response.');}
  if(response.status===401&&location.pathname!=='/login')location.replace('/login');
  if(!response.ok)throw Object.assign(Error(data.error||'Request failed'),{status:response.status,code:data.code,issues:data.issues});
  return data;
}
function showWorkspace(){
  const badge=$('#workspace-mode'), help=$('#workspace-help');
  const demo=state.workspace==='demo', live=state.workspace==='live';
  badge.dataset.workspace=state.workspace;
  if(state.user)$('#evaluate').textContent='Evaluate & send for approval';
  badge.firstChild.nodeValue=demo?'DEMO WORKSPACE':live?'LIVE STORE · INTERNAL TEST':'LOCAL BROWSER WORKSPACE';
  help.textContent=demo?'Sample data in the separate Demo database. Use it to practice the workflow.':
    live?'Store data saved locally in a separate database. Use the PriceNode menu to switch workspaces.':
    'Local browser mode. The desktop app provides separate Demo and Live Store databases.';
  $('.store small').textContent=demo?'Synthetic samples · local data':live?'Store inputs · local data':'Local browser · INR';
  $('#inventory-limit').textContent=demo?'Demo workspace holds up to 1,000 products.':'This workspace holds up to 500 products.';
  $('#samples-open').hidden=live;
}
async function refresh(){
  state=await request('/api/state');if(state.user)document.body.dataset.role=state.user.role;showWorkspace();render();
  document.dispatchEvent(new Event('pricenode:refresh'));
  $('#saved').textContent='Local data refreshed · '+new Date().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'});
}
async function mutate(path,body,success){
  if(busy)throw Error('A request is already in progress.');
  busy=true;
  const controls=[...document.querySelectorAll('#evaluate,[data-decision],#product-form button[type=submit],#decision-submit,#import-submit,#sample-add')];
  const savedDisabled=controls.map(button=>button.disabled);
  controls.forEach(button=>button.disabled=true);
  try{
    await request(path,body);
    try{await refresh();notify(success);}
    catch{notify(success+' Reload PriceNode to refresh the view.',true);$('#saved').textContent='Workspace view needs refresh';}
    return true;
  }catch(error){notify(error.message,true);throw error;}
  finally{
    busy=false;
    controls.forEach((button,index)=>button.disabled=savedDisabled[index]);
  }
}
const empty=(title,text,action='')=>`<div class="empty"><h3>${title}</h3><p>${text}</p>${action}</div>`;
function events(rows){return rows.length?rows.map(e=>`<div class="event"><div><strong>${esc(e.action)}</strong><p>${esc(e.detail)}</p></div><time datetime="${esc(e.at)}">${esc(e.timestamp_ist||date(e.at))}${e.actor_username?'<small>'+esc(e.actor_username)+'</small>':''}</time></div>`).join(''):empty('Your decision trail starts here','Inventory updates and price decisions will appear here.');}
const filter=$('#category-filter');
const segments=$('#category-segments');
for(const option of filter.options){
  const button=document.createElement('button');
  button.type='button';
  button.dataset.category=option.value;
  button.textContent=option.value==='all'?'All':option.textContent;
  button.setAttribute('aria-pressed',String(option.selected));
  segments.append(button);
}
function chooseCategory(category){
  filter.value=category;
  filter.dispatchEvent(new Event('change'));
}
function renderCategoryCards(pending){
  const container=$('#category-cards');
  const focused=container.contains(document.activeElement)?document.activeElement.dataset.category:null;
  const cards=Object.entries(state.categories).filter(([key])=>key!=='general'||state.products.some(p=>p.category==='general'));
  container.innerHTML=cards.map(([key,c])=>{
    const count=state.products.filter(p=>p.category===key).length;
    const awaiting=new Set(pending.filter(p=>p.category===key).map(p=>p.sku)).size;
    const selected=selection()===key;
    return `<button type="button" class="category-card${selected?' selected':''}" data-category="${esc(key)}" aria-pressed="${selected}"><span class="tile-head"><span class="tile-name"><i class="category-icon icon-${esc(key)}" aria-hidden="true"></i>${esc(c.label)}</span><span class="tile-status${awaiting?' pending':''}">${awaiting} pending</span></span><span class="tile-quantity"><strong>${count}</strong> SKUs</span><span class="tile-bottom"><progress max="${Math.max(1,count)}" value="${awaiting}" aria-label="SKUs awaiting review"></progress><span class="tile-arrow" aria-hidden="true">→</span></span></button>`;
  }).join('');
  if(focused) Array.from(container.children).find(button=>button.dataset.category===focused)?.focus({preventScroll:true});
}
function renderMetrics(products,pending,value,approved){
  const mix=approved+pending.length;
  const metrics=[
    ['Stock at cost',priceHTML(value),'Current stock × unit cost',''],
    ['Awaiting your decision',pending.length,'Approved / awaiting review','feature'],
    ['Products in view',products.length,'Saved inventory records',''],
    ['Approved decisions',approved,'Within the latest 500 recommendations','']
  ];
  $('#metrics').innerHTML=metrics.map(([title,amount,caption,kind])=>`<div class="metric ${kind}"><span class="label">${title}</span><strong>${amount}</strong><small>${caption}</small>${kind?`<progress class="decision-mix${mix?'':' empty-mix'}" max="${Math.max(1,mix)}" value="${approved}" aria-label="${approved} approved, ${pending.length} awaiting review"></progress>`:''}</div>`).join('');
}
let selectedProposalId;
function render(){
  const products=state.products.filter(inCategory),proposals=state.proposals.filter(inCategory),pending=proposals.filter(p=>p.status==='pending'),checks=state.checks.filter(inCategory);
  const value=products.reduce((a,p)=>a+p.stock*p.cost_paise,0),approved=proposals.filter(p=>p.status==='approved').length;
  renderExportScope(products);
  $('#nav-count').textContent=pending.length;
  $('#category-context').textContent=selection()==='all'?'One engine. Category-specific decisions.':state.categories[selection()]?.description||'';
  for(const button of segments.children)button.setAttribute('aria-pressed',String(button.dataset.category===selection()));
  renderCategoryCards(state.proposals.filter(p=>p.status==='pending'));
  renderMetrics(products,pending,value,approved);
  const next=pending[0];
  const move=next&&next.old_paise>0?(next.new_paise-next.old_paise)/next.old_paise*100:null;
  const preview=next?`<p class="work-price">${esc(next.name)} <span>${priceHTML(next.old_paise)} → ${priceHTML(next.new_paise)}</span>${move===null?'':`<span class="delta">${move>0?'+':''}${move.toFixed(1)}%</span>`}</p>`:'';
  $('#worklist').innerHTML=products.length?`<div class="work-item"><span class="work-number">${pending.length}</span><div><h3>Review price recommendations</h3><p>Category-specific reasons with manager approval.</p>${preview}</div><button class="text-button" data-view="decisions">Review →</button></div><div class="work-item"><span class="work-number">${checks.length}</span><div><h3>Stock &amp; policy holds</h3><p>${checks.length?esc(checks.length===1?checks[0].reason:`${checks.length} SKUs have a hold. Open inventory to review the reasons.`):'No expiry, sale restriction or pricing holds in this view.'}</p></div><button class="text-button" data-view="inventory">View →</button></div><div class="work-item"><span class="work-number">↓</span><div><h3>Download saved prices</h3><p>Use the CSV for manual store execution.</p></div><a class="text-button price-export" href="/api/export" download>Export →</a></div>`:empty('Bring this category into your workspace','Add products, import CSV or explore a category sample.','<button class="primary" id="start-inventory">Add inventory →</button> <button id="samples-empty">Explore samples</button>');
  $('#recent').innerHTML=events(state.audit.slice(0,4));$('#audit').innerHTML=events(state.audit);
  $('#policy-list').innerHTML=Object.entries(state.categories).map(([key,c])=>`<div class="policy-row"><strong>${esc(c.label)}</strong><div><p>${esc(c.description)}</p><small>${esc(categoryDescriptions[key])}</small></div></div>`).join('')+'<p class="muted">Pricing conflicts appear as holds. Review entered ceilings and references with the retailer before using a price.</p>';
  renderProducts();
  const manager=state.user?.role==='manager';
  const selected=proposals.find(p=>p.id===selectedProposalId)??proposals.find(p=>p.status==='pending')??proposals[0];
  const visible=manager&&selected?[selected]:proposals;
  const details=visible.length?visible.map(p=>`<article class="recommendation"><div><h3>${esc(p.name)} <span class="status ${p.status==='pending'?'pending':''}">${esc(p.status==='approved'?'Approved · intended price saved':p.status==='pending'?'Pending approval':p.status)}</span></h3><p>${esc(p.sku)} · ${esc(label(p.category))} · ${esc(date(p.created_at))} · ${esc(p.policy_version)}</p><div class="price-change"><del>${priceHTML(p.old_paise)}</del> &nbsp;→&nbsp; ${priceHTML(p.new_paise)}</div><p>${esc(p.reason)}</p>${p.submit_note?'<p>Submitted · '+esc(p.submit_note)+'</p>':''}${p.counter_note?'<p>Counter · '+esc(p.counter_note)+'</p>':''}${p.note?`<p>Decision note: ${esc(p.note)}</p>`:''}</div>${p.status==='pending'&&(!state.user||state.user.role==='manager')?`<div class="actions"><button data-math="${esc(p.id)}">Price detail</button>${state.user?'<button data-decision="counter" data-id="'+esc(p.id)+'">Counter</button>':''}<button data-decision="reject" data-id="${esc(p.id)}">Reject</button><button class="primary" data-decision="approve" data-id="${esc(p.id)}">Approve price</button></div>`:''}</article>`).join(''):empty('No recommendations in this category','Add inventory, then evaluate all prices. Products on hold or already at the rule price will not create recommendations.');
  const inbox=$('#proposals');
  if(manager&&selected){
    const queue=proposals.map(p=>`<button type="button" data-proposal="${esc(p.id)}" aria-pressed="${p.id===selected.id}"><strong>${esc(p.name)}</strong><small>${esc(p.status)} · ${priceHTML(p.new_paise)}</small></button>`).join('');
    inbox.innerHTML=`<div class="approval-inbox"><div class="approval-queue" role="group" aria-label="Price proposals">${queue}</div><div>${details}</div></div>`;
  }else inbox.innerHTML=details;
  document.querySelectorAll('a[href^="/api/export"]').forEach(a=>a.href='/api/export'+(selection()==='all'?'':'?category='+encodeURIComponent(selection())));
}
function renderExportScope(products){
  const skus=new Set(products.map(p=>p.sku));
  const totals={eligible:0,expired:0,restricted:0,invalid:0,zero_stock:0,unapproved:0};
  for(const entry of state.export_scope){
    if(skus.has(entry.sku))totals[entry.exclusion??'eligible']++;
  }
  const scope=selection()==='all'?'All categories':label(selection());
  $('#execution-scope').textContent=scope+' · '+totals.eligible+' eligible saved prices · Excluded '+totals.expired+' expired, '
    +totals.restricted+' restricted, '+totals.invalid+' invalid and '+totals.zero_stock+' out of stock'+(state.user?', '+(totals.unapproved||0)+' awaiting eligible approval':'')+'.';
}
function expiryStatus(product,now){
  const ms=Date.parse(product.expires_at)-now;
  if(ms<=0)return 'Expired';
  if(product.category==='perishable'&&ms<=48*3600000)return ms<=24*3600000?'Due within 24 hours':'Due within 48 hours';
  if(product.category==='pharma'&&ms<=45*86400000)return ms<=21*86400000?'Due within 21 days':'Due within 45 days';
  return '';
}
function renderProducts(){
  const now=Date.now();
  const query=$('#search').value.toLowerCase(),rows=state.products.filter(inCategory).filter(p=>(p.name+' '+p.sku+' '+(p.style_id||'')+' '+(p.batch||'')).toLowerCase().includes(query));
  $('#products').innerHTML=rows.length?rows.map(p=>{
    const holds=state.checks.filter(c=>c.sku===p.sku),detail=p.category==='apparel'?[p.style_id,p.size].filter(Boolean).join(' · '):p.category==='electronics'?p.lifecycle:p.batch?'Batch '+p.batch:'';
    const risk=expiryStatus(p,now);
    return `<tr><td><strong>${esc(p.name)}</strong><small>${esc(p.sku)}${detail?' · '+esc(detail):''}</small></td><td><span class="status">${esc(label(p.category))}</span>${holds.map(h=>`<small class="error">${esc(h.reason)}</small>`).join('')}</td><td class="numeric">${p.stock}</td><td class="numeric">${priceHTML(p.current_paise)}</td><td class="numeric">${priceHTML(p.mrp_paise)}</td><td>${esc(date(p.expires_at))}${risk?'<small class="expiry-attention">'+esc(risk)+'</small>':''}</td><td>${p.lots?.length?'<button class="text-button" data-lots="'+esc(p.sku)+'">Lots</button>':''}<button class="text-button" data-edit="${esc(p.sku)}" aria-label="Edit ${esc(p.name)} ${esc(p.sku)}">Edit →</button></td></tr>`;
  }).join(''):'<tr><td colspan="7">No products found in this category. Add a product, import CSV or load category samples.</td></tr>';
}
function view(name){
  document.dispatchEvent(new CustomEvent('pricenode:view',{detail:name}));
  const labels={planner:['Price planner','Plan the right price, at the right time.','Calendar windows, seasonal demand assumptions and reproducible scenarios.'],analytics:['Analytics','Understand every pricing decision.','Inventory signals, policy exposure and manager decision activity.'],overview:['Overview','A clearer view of every category.','Manage perishables, apparel, electronics and pharma from one workspace.'],inventory:['Inventory','One product master. Every category.','Category-specific inputs, saved alongside your stock and prices.'],decisions:['Price decisions','Every price has a reason.','Review category policies before approving a saved store price.'],activity:['Activity log','A record you can come back to.','Store-wide inventory changes and decisions, saved with timestamps.']};
  if(!labels[name])return;document.querySelectorAll('.view').forEach(s=>s.hidden=s.id!==name);
  document.querySelectorAll('nav button').forEach(b=>{b.classList.toggle('active',b.dataset.view===name);if(b.dataset.view===name)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  $('#breadcrumb').textContent=labels[name][0];$('#page-title').textContent=labels[name][1];$('#page-subtitle').textContent=labels[name][2];
}
function categoryFields(){
  const category=$('#product-category').value,form=$('#product-form');
  document.querySelectorAll('[data-fields]').forEach(group=>{const visible=group.dataset.fields.split(' ').includes(category);group.hidden=!visible;group.querySelectorAll('input,select').forEach(x=>{x.disabled=!visible;});});
  form.elements.expires_at.required=['pharma','perishable'].includes(category);form.elements.batch.required=category==='pharma';form.elements.price_ceiling_paise.required=category==='pharma';
  $('#category-help').textContent=categoryDescriptions[category];
}
function openProduct(sku){
  const form=$('#product-form');form.reset();const p=state.products.find(x=>x.sku===sku);
  $('#form-title').textContent=p?'Edit product':'Add product';form.elements.sku.readOnly=!!p;
  form.elements.category.value=selection()==='all'?'perishable':selection();
  const primary=p?.lots?.find(l=>l.primary_lot);
  const formData=primary?{...p,stock:primary.stock_units,cost_paise:primary.cost_paise,expires_at:primary.expires_at_ist}:p;
  if(formData)for(const [key,value]of Object.entries(formData)){const input=form.elements.namedItem(key);if(!input)continue;if(key.endsWith('_paise'))input.value=value==null?'':value/100;else if(key.endsWith('_at'))input.value=value?new Date(Date.parse(value)-new Date(value).getTimezoneOffset()*60000).toISOString().slice(0,16):'';else input.value=value??'';}
  categoryFields();$('#form-error').textContent='';$('#product-dialog').showModal();
}
function openSamples(){$('#sample-error').textContent='';$('#sample-category').value=['all','general'].includes(selection())?'apparel':selection();$('#samples-dialog').showModal();}
document.addEventListener('click',async e=>{
  const button=e.target.closest('button');if(!button)return;
  if(button.dataset.view)view(button.dataset.view);
  if(button.dataset.category)chooseCategory(button.dataset.category);
  if(button.dataset.close)$('#'+button.dataset.close).close();
  if(button.id==='add-product')openProduct();
  if(button.id==='start-inventory'){view('inventory');openProduct();}
  if(button.dataset.edit)openProduct(button.dataset.edit);
  if(button.id==='import-open'){clearImportReport();$('#import-dialog').showModal();}
  if(['samples-open','samples-empty'].includes(button.id))openSamples();
  if(button.id==='sample-add')try{const category=$('#sample-category').value;await mutate('/api/sample',{category},`${label(category)} sample records added. Evaluate all prices to explore recommendations.`);chooseCategory(category);$('#samples-dialog').close();}catch(e){$('#sample-error').textContent=e.message;}
  if(button.id==='evaluate'&&state.user){$('#submit-form').reset();$('#submit-status').textContent='';$('#submit-dialog').showModal();return;}
  if(button.id==='evaluate')try{await mutate('/api/evaluate',{},'All categories evaluated. Review recommendations and policy holds.');view('decisions');}catch{}
  if(button.dataset.proposal){selectedProposalId=button.dataset.proposal;render();[...$('#proposals').querySelectorAll('[data-proposal]')].find(item=>item.dataset.proposal===selectedProposalId)?.focus();}
  if(button.dataset.math){
    try{
      const q=await request('/api/proposal/details?id='+encodeURIComponent(button.dataset.math));
      const parts=['Allowed '+money(q.floor_paise)+' to '+money(q.ceiling_paise),
        'Unit gross contribution '+money(q.old_margin_paise)+' to '+money(q.new_margin_paise),
        q.corridor_status,q.diagnostics];
      button.closest('article').querySelector('[data-math-result]')?.remove();
      const p=document.createElement('p');p.dataset.mathResult='';p.textContent=parts.join(' · ');
      button.closest('article').append(p);
    }catch(error){notify(error.message,true);}
  }
  if(button.dataset.decision){decision={id:button.dataset.id,action:button.dataset.decision};const p=state.proposals.find(p=>p.id===decision.id);$('#decision-title').textContent=decision.action==='approve'?'Approve price change':decision.action==='counter'?'Counter-propose price':'Reject recommendation';$('#decision-summary').textContent=`${label(p.category)} · ${p.name}: ${money(p.old_paise)} → ${money(p.new_paise)}`;$('#counter-label').hidden=decision.action!=='counter';$('#counter-paise').required=decision.action==='counter';$('#counter-paise').value=p.new_paise;$('#decision-note').value='';$('#decision-error').textContent='';$('#decision-submit').textContent=decision.action==='approve'?'Approve & save price':decision.action==='counter'?'Save counter-proposal':'Reject recommendation';$('#decision-dialog').showModal();}
});
$('#category-filter').addEventListener('change',render);$('#product-category').addEventListener('change',categoryFields);$('#search').addEventListener('input',renderProducts);
$('#product-form').addEventListener('submit',async e=>{
  e.preventDefault();const fields=Object.fromEntries(new FormData(e.target)),p={...fields};
  for(const key of ['stock','velocity','target_velocity','base_paise','mrp_paise','cost_paise','competitor_paise','price_ceiling_paise'])if(key in fields)p[key]=fields[key]===''?null:key.endsWith('_paise')?Math.round(Number(fields[key])*100):Number(fields[key]);
  for(const key of ['expires_at','received_at','season_end_at'])if(key in fields)p[key]=fields[key]?new Date(fields[key]).toISOString():null;
  try{await mutate('/api/products',p,'Product saved. Re-evaluate all prices to refresh recommendations.');$('#product-dialog').close();}catch(e){$('#form-error').textContent=e.message;}
});
$('#decision-form').addEventListener('submit',async e=>{e.preventDefault();try{await mutate('/api/decide',{...decision,note:$('#decision-note').value,...(decision.action==='counter'?{price_paise:$('#counter-paise').valueAsNumber}:{})},decision.action==='approve'?'Approved and saved as the intended price. Use the CSV for manual execution.':decision.action==='counter'?'Counter-proposal saved for approval.':'Recommendation rejected. The intended price is unchanged.');$('#decision-dialog').close();}catch(e){$('#decision-error').textContent=e.message;}});
$('#submit-form').onsubmit=async e=>{
  e.preventDefault();
  try{await mutate('/api/evaluate',{note:e.target.elements.note.value},'Recommendations sent to the Manager inbox.');
    $('#submit-dialog').close();view('decisions');}
  catch(error){$('#submit-status').textContent=error.message;}
};
function readCsvTable(text){
  text=text.replace(/^\ufeff/,'');let rows=[],row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else quoted=false;}else field+=c;}else if(c==='"'){if(field)throw Error('Unexpected quote in CSV');quoted=true;}else if(c===','){row.push(field);field='';}else if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);rows.push(row);row=[];field='';}else field+=c;}
  if(quoted)throw Error('Unclosed quoted field in CSV');if(field||row.length){row.push(field);rows.push(row);}rows=rows.filter(r=>r.some(c=>c.trim()));
  if(rows.length<2)throw Error('CSV must contain a header and at least one row');
  const head=rows.shift().map(s=>s.trim().toLowerCase());if(new Set(head).size!==head.length)throw Error('Duplicate CSV column names');
  return {head,rows};
}
function parseCsv(text){
  const {head,rows}=readCsvTable(text);
  for(const c of ['sku','item_name','stock','hourly_velocity','base_price','mrp','cost'])if(!head.includes(c))throw Error('Missing column: '+c);
  const products=[],issues=[],importTime=Date.now();
  rows.forEach((row,i)=>{
    try{
    if(row.length!==head.length)throw Error(`Row ${i+2}: column count does not match header`);
    const get=k=>(row[head.indexOf(k)]??'').trim(),num=(k,optional=false)=>{const s=get(k);if(optional&&!s)return null;if(!s||!Number.isFinite(Number(s)))throw Error(`Row ${i+2}: invalid ${k}`);return Number(s);};
    const expiry=num('exp_hours',true);if(expiry!==null&&(expiry<0||expiry>87600))throw Error(`Row ${i+2}: exp_hours must be 0–87600`);
    const p={sku:get('sku'),name:get('item_name'),stock:num('stock'),velocity:num('hourly_velocity'),target_velocity:num('target_velocity',true)??num('hourly_velocity'),base_paise:Math.round(num('base_price')*100),mrp_paise:Math.round(num('mrp')*100),cost_paise:Math.round(num('cost')*100)};
    if(head.includes('exp_hours'))p.expires_at=expiry===null?null:new Date(importTime+expiry*3600000).toISOString();
    for(const key of ['category','style_id','size','batch','lifecycle','sale_status','pricing_mode'])if(head.includes(key))p[key]=get(key)||(['category','lifecycle','sale_status','pricing_mode'].includes(key)?undefined:'');
    for(const key of ['received_at','season_end_at'])if(head.includes(key)){if(get(key)&&!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(get(key)))throw Error(`Row ${i+2}: ${key} requires an ISO timestamp with timezone`);p[key]=get(key)||null;}
    for(const [column,key]of [['competitor_price','competitor_paise'],['price_ceiling','price_ceiling_paise']])if(head.includes(column)){const n=num(column,true);p[key]=n===null?null:Math.round(n*100);}
    products.push(p);
    }catch(error){issues.push({row:i+1,message:error.message.replace(/^Row \d+: /,'')});}
  });
  if(issues.length)throw Object.assign(Error('CSV rejected. No rows were saved.'),{issues});
  return products;
}
function clearImportReport(){
  $('#csv-file').removeAttribute('aria-invalid');
  $('#import-error').className='';
  $('#import-error').textContent='';
  $('#import-rejections').hidden=true;
  $('#import-issues').replaceChildren();
}
$('#csv-file').addEventListener('change',clearImportReport);
$('#import-submit').addEventListener('click',async()=>{
  const button=$('#import-submit');
  if(button.disabled)return;
  button.disabled=true;
  clearImportReport();
  $('#import-error').textContent='Validating the file…';
  let sending=false;
  try{
    const file=$('#csv-file').files[0];
    if(!file)throw Error('Choose a CSV file first.');
    if(file.size>500000)throw Error('CSV must be smaller than 500 KB.');
    const products=parseCsv(await file.text());
    sending=true;
    await mutate('/api/import',{products},products.length+' products imported successfully.');
    $('#import-dialog').close();
    view('inventory');
  }catch(error){
    const issues=Array.isArray(error.issues)?error.issues:[];
    const rejected=!sending||(error.status>=400&&error.status<500);
    $('#import-error').className='error';
    $('#import-error').textContent=issues.length
      ?'Import rejected. No rows were saved. Fix the listed records and re-upload the file.'
      :rejected?error.message:'Could not confirm the import. Refresh the workspace and check inventory before retrying.';
    if(rejected)$('#csv-file').setAttribute('aria-invalid','true');
    for(const issue of issues){
      const row=document.createElement('li');
      row.textContent='Row '+(issue.row+1)+' · '+issue.message;
      $('#import-issues').append(row);
    }
    $('#import-rejections').hidden=!issues.length;
  }finally{button.disabled=false;}
});
notify('Loading your store…');refresh().then(()=>{notify('');view('overview');}).catch(e=>{notify('Cannot connect to PriceNode. '+e.message+' Refresh the page to retry.',true);$('#saved').textContent='Workspace unavailable';$('#workspace-mode').firstChild.nodeValue='WORKSPACE UNAVAILABLE';});
