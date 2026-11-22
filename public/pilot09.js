(() => {
  const header=document.querySelector('.header-right');
  const identity=document.createElement('div');
  identity.id='role-tools';
  identity.hidden=true;
  identity.innerHTML=`<strong id="actor-label"></strong><button id="role-signout">Sign out</button>
    <details id="demo-switch" hidden><summary>Quick switch · Demo</summary>
    <div><button data-role="operator">Operator</button><button data-role="manager">Manager</button><button data-role="executive">Executive</button></div></details>`;
  header.prepend(identity);
  const admin=document.createElement('article');
  admin.className='card pilot-admin';
  admin.hidden=true;
  admin.innerHTML=`<h2>Workspace administration</h2>
    <details><summary>Category guardrails</summary>
      <form id="pilot-guardrails"><label>Policy settings JSON<textarea rows="12" required></textarea></label>
      <p class="muted">Margin and uplift use basis points. 800 = 8%. Decay points are [hours to expiry, markdown basis points].</p>
      <label>Rationale<input name="note" required maxlength="500"></label><button>Save guardrails</button></form>
    </details>
    <details id="pilot-users" hidden><summary>Local users</summary>
      <p>Changing a user's access signs them out.</p><div id="pilot-user-list"></div>
      <form id="pilot-user-form" class="form-grid"><label>Username<input name="username" required></label>
      <label>Name<input name="display_name" required></label>
      <label>Role<select name="role"><option>operator</option><option>manager</option><option>executive</option></select></label>
      <label>Password<input name="password" type="password" autocomplete="new-password" required minlength="12"></label><button>Create account</button></form>
    </details>
    <details id="pilot-recovery"><summary>Verified workspace backup and restore</summary>
      <p>Backups include local users, inventory, lots, sales and audit. Store them securely. Restore checks stage a verified copy and keep a pre-restore snapshot.</p>
      <a href="/api/snapshot" download>Download complete SQLite snapshot</a>
      <form id="pilot-restore"><label>Snapshot for staging<input type="file" accept=".pnbackup" required></label>
      <button>Verify and stage restore</button></form>
    </details>
    <p id="pilot-admin-status" role="status"></p>`;
  document.querySelector('#activity').prepend(admin);
  const handoff=document.createElement('article');
  handoff.className='card';
  handoff.hidden=true;
  handoff.innerHTML=`<h2>Manual price checks</h2><p class="muted">Store staff record POS and shelf readings against an exported price. Hardware delivery remains unverified.</p>
    <form id="handoff-form" class="form-grid">
      <label>Exported row<select name="id" required></select></label>
      <label>POS price (paise)<input name="pos_paise" type="number" min="1" step="1" required></label>
      <label>Shelf price (paise)<input name="shelf_paise" type="number" min="1" step="1" required></label>
      <label>Check note<input name="note" maxlength="500" required></label><button>Record manual check</button>
    </form><p id="handoff-status" role="status"></p><p id="handoff-kpi"></p>
    <div class="table-wrap" tabindex="0" aria-label="Export and price-check records"><table><thead><tr><th>SKU</th><th>CSV price</th><th>Exported (IST)</th><th>Manual check (IST)</th><th>POS / shelf</th></tr></thead><tbody></tbody></table></div>`;
  document.querySelector('#activity').append(handoff);
  const lotDialog=document.createElement('dialog');
  lotDialog.innerHTML=`<form id="lot-form"><div class="section-head"><h2>SKU lots</h2><button type="button" id="close-lots">Close</button></div><p id="lot-list"></p>
    <p class="muted">Edit the primary lot in inventory. Extra lots share one shelf price and the most restrictive lot governs pricing.</p>
    <div class="form-grid">
    <label>Extra lot<select id="lot-edit"><option value="">New lot</option></select></label>
    <label>Lot code<input name="lot_code" required maxlength="80"></label>
    <label>Stock units<input name="stock_units" type="number" step="any" min="0" required></label>
    <label>Expiry (IST)<input name="expires_at_ist" type="datetime-local" required></label>
    <label>Cost (paise)<input name="cost_paise" type="number" min="0" step="1" required></label>
    <label>Sale status<select name="status"><option>saleable</option><option>quarantined</option><option>recalled</option></select></label>
    </div><p id="lot-status" role="status"></p><button>Save lot</button></form>`;
  document.body.append(lotDialog);
  const stamp=value=>new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'});
  const get=id=>document.getElementById(id);
  let roleLoaded='',lotProduct,listRevision=0;
  async function signout(){
    await request('/api/auth/logout',{});
    location.replace('/login');
  }
  async function roleAction(path,body){
    try{await request(path,body);location.reload();}catch(e){notify(e.message,true);}
  }
  get('role-signout').onclick=()=>signout().catch(e=>notify(e.message,true));
  get('demo-switch').onclick=e=>{
    const button=e.target.closest('[data-role]');
    if(button)roleAction('/api/auth/login',{demo_role:button.dataset.role});
  };
  const adminStatus=get('pilot-admin-status');
  async function loadUsers(){
    const data=await request('/api/users');
    get('pilot-user-list').replaceChildren(...data.users.map(user=>{
      const line=document.createElement('form');
      line.className='form-grid';
      const label=document.createElement('p');
      label.textContent=user.display_name+' · '+user.username;
      const roles=document.createElement('select');
      roles.setAttribute('aria-label','Role for '+user.username);
      for(const role of ['operator','manager','executive'])roles.add(new Option(role,role));
      roles.value=user.role;
      const active=document.createElement('label'),check=document.createElement('input');
      check.type='checkbox';
      check.checked=user.active;
      active.append(check,' Active');
      const password=document.createElement('input');
      password.type='password';
      password.setAttribute('aria-label','Replacement password for '+user.username);
      password.placeholder='Optional new password';
      const save=document.createElement('button');
      save.textContent='Update access';
      if(state.user.id===user.id)for(const el of [roles,check,password,save])el.disabled=true;
      line.append(label,roles,active,password,save);
      line.onsubmit=async e=>{
        e.preventDefault();
        try{
          await request('/api/users',{id:user.id,role:roles.value,active:check.checked,...(password.value?{password:password.value}:{})});
          adminStatus.textContent='User access updated.';
          await loadUsers();
        }catch(error){adminStatus.textContent=error.message;}finally{password.value='';}
      };
      return line;
    }));
  }
  async function loadLog(){
    const seq=++listRevision;
    try{
      const data=await request('/api/handoffs');
      if(seq!==listRevision)return;
      const select=get('handoff-form').elements.id;
      select.replaceChildren(...data.filter(r=>!r.confirmed_at).map(r=>new Option(r.sku+' · '+stamp(r.created_at),r.id)));
      const verified=data.filter(r=>r.confirmed_at);
      const match=verified.filter(r=>r.pos_paise===r.shelf_paise&&r.pos_paise===r.price_paise).length;
      get('handoff-kpi').textContent=verified.length?match+' of '+verified.length+' logged checks matched the approved price.':'No manual checks recorded.';
      handoff.querySelector('tbody').replaceChildren(...data.map(r=>{
        const tr=document.createElement('tr');
        for(const value of [r.sku,money(r.price_paise),stamp(r.created_at),r.confirmed_at?stamp(r.confirmed_at)+' · '+r.actor_username:'Awaiting check',
          r.confirmed_at?money(r.pos_paise)+' / '+money(r.shelf_paise):'—'])tr.insertCell().textContent=value;
        return tr;
      }));
    }catch(e){if(seq===listRevision)get('handoff-status').textContent=e.message;}
  }
  document.addEventListener('pricenode:view',e=>{if(e.detail==='activity'&&state.user)loadLog();});
  document.addEventListener('pricenode:refresh',async()=>{
    const user=state.user;
    if(!user)return;
    document.body.dataset.role=user.role;
    identity.hidden=false;
    get('actor-label').textContent=user.display_name+' · '+user.role;
    get('demo-switch').hidden=state.workspace!=='demo';
    admin.hidden=user.role!=='manager';
    get('pilot-users').hidden=state.workspace==='demo';
    handoff.hidden=false;
    if(roleLoaded===user.role)return;
    roleLoaded=user.role;
    if(user.role==='executive'){
      const group=document.createElement('div');
      group.className='actions';
      for(const format of ['csv','html','pdf']){
        const a=document.createElement('a');
        a.href='/api/executive.'+format;a.download='';a.textContent='Summary '+format.toUpperCase();a.className='button';
        group.append(a);
      }
      document.querySelector('#analytics .section-head').append(group);
    }
    if(!admin.hidden)try{
      const [settings,status]=await Promise.all([request('/api/guardrails'),request('/api/auth')]);
      get('pilot-guardrails').querySelector('textarea').value=JSON.stringify(settings,null,2);
      get('pilot-recovery').hidden=!status.recovery;
      if(!get('pilot-users').hidden)await loadUsers();
    }catch(e){adminStatus.textContent=e.message;}
  });
  const auditMore=document.createElement('button');
  auditMore.textContent='Load older audit events';
  auditMore.hidden=true;
  get('audit').after(auditMore);
  let before,older=[];
  document.addEventListener('pricenode:refresh',()=>{
    before=state.audit.at(-1)?.id;
    older=[];
    auditMore.hidden=!state.user||state.audit.length<100;
  });
  auditMore.onclick=async()=>{
    auditMore.disabled=true;
    try{
      const rows=await request('/api/audit?before='+before);
      older.push(...rows);
      get('audit').innerHTML=events([...state.audit,...older]);
      before=rows.at(-1)?.id;
      auditMore.hidden=rows.length<100;
    }catch(e){notify(e.message,true);}finally{auditMore.disabled=false;}
  };
  get('pilot-guardrails').onsubmit=async e=>{
    e.preventDefault();
    try{
      await request('/api/guardrails',{...JSON.parse(e.target.querySelector('textarea').value),note:e.target.elements.note.value});
      adminStatus.textContent='Guardrails saved. Re-evaluate before approval.';
      await refresh();
    }catch(error){adminStatus.textContent=error.message;}
  };
  get('pilot-user-form').onsubmit=async e=>{
    e.preventDefault();
    const body=Object.fromEntries(new FormData(e.target));
    e.target.elements.password.value='';
    try{await request('/api/users',body);e.target.reset();await loadUsers();adminStatus.textContent='User added.';}
    catch(error){adminStatus.textContent=error.message;}
  };
  get('pilot-restore').onsubmit=async e=>{
    e.preventDefault();
    try{
      const file=e.target.querySelector('input').files[0];
      if(file.size>64*1024*1024)throw Error('Snapshot exceeds 64 MB.');
      const x=await request('/api/restore',JSON.parse(await file.text()),120000);
      adminStatus.textContent='Restore staged as '+x.id+' · '+Object.entries(x.counts).map(([k,v])=>k+' '+v).join(' · ');
    }catch(error){adminStatus.textContent=error.message;}
  };
  get('handoff-form').onsubmit=async e=>{
    e.preventDefault();
    const body=Object.fromEntries(new FormData(e.target));
    body.pos_paise=Number(body.pos_paise);body.shelf_paise=Number(body.shelf_paise);
    try{await request('/api/handoffs',body);e.target.reset();await loadLog();get('handoff-status').textContent='Manual check recorded.';}
    catch(error){get('handoff-status').textContent=error.message;}
  };
  const lotForm=get('lot-form');
  get('close-lots').onclick=()=>lotDialog.close();
  document.addEventListener('click',e=>{
    const button=e.target.closest('[data-lots]');
    if(!button)return;
    lotProduct=state.products.find(p=>p.sku===button.dataset.lots);
    if(!lotProduct)return;
    lotForm.reset();
    get('lot-edit').replaceChildren(new Option('New lot',''),...(lotProduct.lots??[]).filter(l=>!l.primary_lot).map(l=>new Option(l.lot_code,l.batch_id)));
    get('lot-list').textContent=(lotProduct.lots??[]).map(l=>l.lot_code+' · '+l.stock_units+' units · '+stamp(l.expires_at_ist)+' · '+l.status).join(' / ');
    get('lot-status').textContent='';
    lotDialog.showModal();
  });
  get('lot-edit').onchange=()=>{
    const id=get('lot-edit').value,lot=lotProduct.lots.find(l=>l.batch_id===id);
    lotForm.reset();get('lot-edit').value=id;
    if(!lot)return;
    for(const key of ['lot_code','stock_units','cost_paise','status'])lotForm.elements[key].value=lot[key];
    lotForm.elements.expires_at_ist.value=new Date(Date.parse(lot.expires_at_ist)+19800000).toISOString().slice(0,16);
  };
  lotForm.onsubmit=async e=>{
    e.preventDefault();
    const body=Object.fromEntries(new FormData(lotForm));
    body.sku_id=lotProduct.sku;
    body.batch_id=get('lot-edit').value||null;
    body.expires_at_ist+='+05:30';
    body.stock_units=Number(body.stock_units);body.cost_paise=Number(body.cost_paise);
    try{await request('/api/lots',body);lotDialog.close();await refresh();}catch(error){get('lot-status').textContent=error.message;}
  };
})();
