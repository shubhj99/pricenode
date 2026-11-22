import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createApp,createStore} from './server.mjs';
import {recommend} from './policies.mjs';
import {defaults09} from './pricing09.mjs';
import {fitCountDemand} from './count-demand.mjs';
import {contributionPrice} from './target-price.mjs';
import {integrateDemand} from './calibration.mjs';

const now=new Date('2026-11-20T12:00:00Z');
const product={sku:'FOOD',name:'Milk',category:'perishable',base_paise:10000,mrp_paise:12000,cost_paise:5000,
 stock:10,velocity:0,target_velocity:10,expires_at:'2026-12-10T01:00:00Z'};
async function serve(store,options,run){
 const app=createApp(store,0,options);
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 const endpoint='http://127.0.0.1:'+app.address().port;
 const req=(path,{cookie,body}={})=>fetch(endpoint+path,{headers:{'X-PriceNode-Token':'local-test',
  ...(cookie?{'Cookie':cookie}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},
  ...(body!==undefined?{method:'POST',body:JSON.stringify(body)}:{})});
 try{await run(req);}finally{await new Promise(r=>app.close(r));}
}
const cookie=response=>response.headers.get('set-cookie').split(';')[0];
const expiry=hours=>new Date(+now+hours*3600000).toISOString();
test('integer perishable pricing uses dead-stock penalty and a continuous floor and decay',()=>{
 const run=(hours,extra={})=>recommend({...product,expires_at:expiry(hours),current_paise:10000,...extra},now,[],{policy09:defaults09});
 assert.equal(run(48).price_paise,7225);
 assert.ok(Math.abs(run(24.0001).price_paise-run(23.9999).price_paise)<=1);
 assert.equal(run(96,{base_paise:5100,current_paise:5100}).corridor_status,'FLOOR_EXCEEDS_CEILING');
 assert.equal(run(96,{base_paise:5100,current_paise:5100}).price_paise,5100);
 assert.equal(run(96,{base_paise:4900,current_paise:4900}).blocked,true);
});
test('yield deadband, cooldown and update budget protect the saved price',()=>{
 const p={...product,category:'general',expires_at:null,current_paise:10000,velocity:10.5,target_velocity:10};
 const quote=(velocity,updates)=>recommend({...p,velocity},now,[],{policy09:defaults09,updates:new Map(updates?[[p.sku,updates]]:[])});
 assert.equal(quote(10.5).price_paise,10000);
 assert.equal(quote(25,{last:now.toISOString(),count:1}).price_paise,10000);
 assert.equal(quote(25,{last:new Date(+now-7*3600000).toISOString(),count:4}).price_paise,10000);
 assert.ok(quote(25).price_paise>10000);
});
test('count model including zeros fits a slope and compares a clean holdout with a weekday baseline',()=>{
 const rows=Array.from({length:126},(_,i)=>{
   const date=new Date(Date.UTC(2026,0,1+i));
   const price=[8000,10000,14000][i%3];
   return {sku:'FOOD',date:date.toISOString().slice(0,10),w:date.getUTCDay(),price_paise:price,
    units:price===8000?5:price===10000?2:0,exposure_hours:10,promotion:false,stockout:false};
 });
 const model=fitCountDemand(rows);
 assert.ok(model.zero_sale_rows>0);
 assert.ok(model.raw_elasticity<0);
 assert.ok(model.beats_baseline);
 assert.ok(model.shrink_weight>0&&model.shrink_weight<1);
 assert.throws(()=>fitCountDemand(rows.map(r=>({...r,price_paise:10000}))),/price variation/);
});
test('integrated horizon and contribution optimum agree with independently enumerated paise',()=>{
 assert.ok(Math.abs(integrateDemand(new Date('2026-11-20T11:59:30Z'),1/60,
   t=>t.getUTCMinutes()===59?10:30)-1/3)<1e-10);
 for(const expiryLoss of [false,true]){
  const args={basePaise:10000,normalUnits:15,elasticity:-2,stock:40,costPaise:4200,minPaise:6000,maxPaise:12000,expiryLoss};
  const scores=Array.from({length:6001},(_,i)=>{
    const price=i+6000,units=Math.min(40,15*(10000/price)**2);
    return [price,units*(price-4200)-(expiryLoss?(40-units)*4200:0)];
  }).sort((a,b)=>b[1]-a[1]||b[0]-a[0]);
  assert.equal(contributionPrice(args).pricePaise,scores[0][0]);
 }
});
test('workspace roles gate edits, support attributed review and export, and reject expired sessions',async()=>{
 const store=createStore(':memory:',{demo:true,pilot:true});
 try{
  store.upsert({...product,expires_at:new Date(Date.now()+30*3600000).toISOString()});
  await serve(store,{token:'local-test',workspace:'demo'},async req=>{
    assert.equal((await req('/api/state')).status,401);
    for(const [username,role] of [['operator@demo','operator'],['manager@demo','manager'],['exec@demo','executive']]){
      const response=await req('/api/auth/login',{body:{username,password:'123456'}});
      assert.equal(response.status,200,username);
      assert.equal((await response.json()).user.role,role);
    }
    assert.equal((await req('/api/auth/login',{body:{username:'operator@demo',password:'wrong'}})).status,401);
    const operator=cookie(await req('/api/auth/login',{body:{demo_role:'operator'}}));
    const executive=cookie(await req('/api/auth/login',{body:{demo_role:'executive'}}));
    const manager=cookie(await req('/api/auth/login',{body:{demo_role:'manager'}}));
    for(const route of ['/api/products','/api/import','/api/evaluate','/api/plans/save','/api/pos','/api/lots','/api/market/scan','/api/users','/api/guardrails','/api/handoffs','/api/restore'])
      assert.equal((await req(route,{cookie:executive,body:{}})).status,403,route);
    assert.equal((await req('/api/export',{cookie:executive})).status,403);
    assert.equal((await req('/api/decide',{cookie:operator,body:{}})).status,403);
    assert.doesNotMatch(await(await req('/api/export',{cookie:operator})).text(),/"FOOD"/);
    assert.equal((await req('/api/evaluate',{cookie:operator,body:{note:'Expiry review'}})).status,200);
    const {id}=store.state().proposals.find(x=>x.sku==='FOOD');
    assert.equal((await req('/api/decide',{cookie:manager,body:{id,note:'Verified floor',action:'counter',price_paise:13000}})).status,409);
    assert.equal((await req('/api/decide',{cookie:manager,body:{id,note:'Verified floor',action:'approve'}})).status,200);
    assert.equal(store.state().proposals.find(x=>x.id===id).actor_username,'manager@demo');
    assert.match(await(await req('/api/export',{cookie:operator})).text(),/"FOOD"/);
    const [exported]=await(await req('/api/handoffs',{cookie:executive})).json();
    assert.equal((await req('/api/handoffs',{cookie:operator,body:{id:exported.id,pos_paise:exported.price_paise,shelf_paise:exported.price_paise,note:'Checked'}})).status,200);
    store.db.exec('UPDATE sessions SET expires_at=0');
    assert.equal((await req('/api/state',{cookie:manager})).status,401);
  });
 }finally{store.close();}
});
test('Live setup, actual sales, multiple lots and checksum staging preserve separation',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'pn-role-restore-'));
 const store=createStore(':memory:',{live:true,pilot:true});
 try{
  store.upsert(product);
  await serve(store,{token:'local-test',workspace:'live',live:true,recoveryRoot:folder},async req=>{
    assert.equal((await req('/api/auth/login',{body:{demo_role:'manager'}})).status,401);
    assert.equal((await req('/api/auth/setup',{body:{username:'manager01',display_name:'Manager',password:'123456'}})).status,400);
    const login=await req('/api/auth/setup',{body:{username:'manager01',display_name:'Manager',password:'SufficientPassword123'}});
    assert.equal(login.status,200);
    const manager=cookie(login);
    const lot={sku_id:'FOOD',lot_code:'SECOND',stock_units:5,cost_paise:5500,status:'saleable',expires_at_ist:new Date(Date.now()+48*3600000).toISOString()};
    assert.equal((await req('/api/lots',{cookie:manager,body:lot})).status,200);
    const details=store.all().find(p=>p.sku==='FOOD');
    assert.equal(details.lots.length,2);
    assert.equal(details.cost_paise,5500);
    const row={date_ist:'2026-10-10',sku:'FOOD',units_sold:2,revenue_paise:19999,avg_price_paise:10000,is_promo:false,is_stockout:false};
    assert.equal((await req('/api/pos',{cookie:manager,body:{rows:[row]}})).status,200);
    assert.equal(store.db.prepare('SELECT COUNT(*) n FROM actual_sales').get().n,1);
    assert.ok(!store.db.prepare("SELECT 1 FROM sqlite_master WHERE name='demo_sales'").get());
    const backup=await(await req('/api/snapshot',{cookie:manager})).json();
    assert.equal((await req('/api/restore',{cookie:manager,body:{...backup,sha256:'0'.repeat(64)}})).status,400);
    const response=await req('/api/restore',{cookie:manager,body:backup});
    assert.equal(response.status,200);
    const staged=await response.json();
    const db=new DatabaseSync(join(folder,'restore-'+staged.id,'store.sqlite'),{readOnly:true});
    try{
      assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions').get().n,0);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM sku_batches').get().n,2);
      assert.equal(db.prepare('SELECT revenue_paise FROM actual_sales').get().revenue_paise,19999);
      assert.ok((await readFile(join(folder,'restore-'+staged.id,'rollback.pnbackup'))).length);
    }finally{db.close();}
  });
 }finally{store.close();await rm(folder,{recursive:true,force:true});}
});

test('small time-only perishable drift allows review while an expired item still blocks approval',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-22T09:00:00+05:30')});
 const store=createStore(':memory:',{demo:true,pilot:true});
 try{
  const p={...product,base_paise:20000,mrp_paise:21000,cost_paise:10000,stock:100,
    expires_at:new Date(Date.now()+23*3600000).toISOString()};
  store.upsert(p);
  await serve(store,{token:'local-test',workspace:'demo'},async req=>{
    const manager=cookie(await req('/api/auth/login',{body:{demo_role:'manager'}}));
    await req('/api/evaluate',{cookie:manager,body:{note:'Review before clearance'}});
    const id=store.state().proposals[0].id;
    t.mock.timers.tick(60000);
    assert.equal((await req('/api/decide',{cookie:manager,body:{id,note:'Price still legal',action:'approve'}})).status,200);
    const second={...p,sku:'EXPIRE',expires_at:new Date(Date.now()+60000).toISOString()};
    store.upsert(second);
    await req('/api/evaluate',{cookie:manager,body:{note:'Expiry check'}});
    const next=store.state().proposals.find(item=>item.sku===second.sku&&item.status==='pending');
    assert.ok(next);
    t.mock.timers.tick(60000);
    assert.equal((await req('/api/decide',{cookie:manager,body:{id:next.id,note:'Should hold',action:'approve'}})).status,409);
  });
 }finally{store.close();}
});
