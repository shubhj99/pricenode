import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createStore,createApp} from './server.mjs';
import {recommend,saleBlock,demoProducts,policyVersion} from './policies.mjs';
const now=new Date('2026-11-10T06:30:00Z'),day=86400000;
const p={sku:'ITEM',name:'Example',stock:20,velocity:1,target_velocity:1,base_paise:100000,mrp_paise:150000,cost_paise:40000,current_paise:100000,sale_status:'saleable',pricing_mode:'dynamic'};
const time=d=>new Date(now.getTime()+d*day).toISOString();
test('apparel: broken size runs require recorded M and L stockouts for the same style',()=>{
  const item={...p,category:'apparel',style_id:'POLO',size:'XXL'};
  const peers=[{...item,sku:'M',size:'M',stock:0},{...item,sku:'L',size:'L',stock:0}];
  const normal=recommend(item,now,[]),broken=recommend(item,now,peers);
  assert.equal(normal.broken_size_run,false);assert.equal(broken.broken_size_run,true);assert.ok(broken.price_paise<normal.price_paise);
  assert.equal(recommend(item,now,[peers[0]]).broken_size_run,false);
  assert.equal(recommend(item,now,[peers[0],{...peers[1],stock:2}]).broken_size_run,false);
  assert.equal(recommend(item,now,peers.map(x=>({...x,style_id:'OTHER'}))).broken_size_run,false);
});
test('apparel: season and age clearances use strongest discount without compounding',()=>{
  const q=recommend({...p,category:'apparel',season_end_at:time(5),received_at:time(-190)},now);
  assert.equal(q.price_paise,65000);assert.match(q.reason,/Season end/);assert.match(q.reason,/180 days/);
  assert.equal(recommend({...p,category:'apparel',received_at:time(-100)},now).price_paise,85000);
});
test('electronics: lifecycle, ageing, competitor caps and demand recovery',()=>{
  const item={...p,category:'electronics'};
  assert.equal(recommend({...item,lifecycle:'discontinued'},now).price_paise,80000);
  assert.equal(recommend({...item,lifecycle:'previous'},now).price_paise,90000);
  assert.equal(recommend({...item,received_at:time(-100)},now).price_paise,90000);
  assert.equal(recommend({...item,competitor_paise:85000},now).price_paise,85000);
  const unmatched=recommend({...item,competitor_paise:1000},now);assert.match(unmatched.reason,/match not applied/);assert.ok(unmatched.price_paise>=43200);
  const surge=recommend({...item,velocity:3},now);assert.ok(surge.price_paise>p.base_paise);assert.ok(surge.price_paise<=115000);
});
test('conflicting margin floors and uplift caps require manual review',()=>{
  for(const category of ['electronics','apparel','general']){
    const q=recommend({...p,category,base_paise:10000,current_paise:10000,cost_paise:12000,mrp_paise:15000},now);
    assert.equal(q.blocked,true);assert.match(q.reason,/floor.*uplift cap/);
  }
});
test('pharma: day-based expiry, no surge, cost floor and verified ceiling',()=>{
  const item={...p,category:'pharma',batch:'B001',price_ceiling_paise:120000,expires_at:time(90)};
  assert.equal(recommend({...item,velocity:10},new Date('2026-11-13T14:30:00Z')).price_paise,100000);
  assert.equal(recommend({...item,expires_at:time(30)},now).price_paise,80000);
  assert.equal(recommend({...item,expires_at:time(20)},now).price_paise,60000);
  assert.equal(recommend({...item,expires_at:time(20),cost_paise:80000},now).price_paise,80000);
  assert.equal(recommend({...item,price_ceiling_paise:70000},now).price_paise,70000);
  assert.equal(recommend({...item,price_ceiling_paise:30000},now).blocked,true);
  assert.equal(recommend({...item,batch:''},now).blocked,true);
  for(const sale_status of ['recalled','quarantined']){assert.equal(recommend({...item,sale_status,price_ceiling_paise:70000},now).blocked,true);assert.ok(saleBlock({...item,sale_status},now));}
  assert.ok(saleBlock({...item,price_ceiling_paise:70000},now));
});
test('manual holds, expired stock and zero stock never generate recommendations',()=>{
  for(const category of ['apparel','electronics','perishable','pharma']){
    const item={...p,category,batch:'B001',price_ceiling_paise:120000,expires_at:time(3)};
    assert.equal(recommend({...item,pricing_mode:'manual'},now).blocked,true);
    assert.equal(recommend({...item,stock:0},now).blocked,true);
    assert.equal(recommend({...item,expires_at:time(-1)},now).blocked,true);
  }
});
test('all category samples import, recommendations persist category and policy, imports preserve omitted metadata',()=>{
  const s=createStore(':memory:');try{
    for(const category of ['perishable','apparel','electronics','pharma'])s.sample(category);
    assert.equal(new Set(s.all().map(p=>p.category)).size,4);assert.equal(s.all().length,34);
    s.evaluate();assert.ok(s.state().proposals.length>10);
    for(const q of s.state().proposals){assert.equal(q.policy_version,policyVersion);assert.ok(q.category);}
    const item=s.all().find(p=>p.category==='apparel');s.upsert({sku:item.sku,stock:2});assert.equal(s.all().find(p=>p.sku===item.sku).size,item.size);
    assert.throws(()=>s.upsert({...p,category:'pharma'}),/Pharma requires/);
    assert.throws(()=>s.upsert({...p,category:'apparel',competitor_paise:1.5}),/integer/);
    assert.throws(()=>s.upsert({...p,category:'unknown'}),/Choose/);
  }finally{s.close();}
});
test('changing sibling stock invalidates a broken-run approval through recomputation',()=>{
  const s=createStore(':memory:');try{
    const item={...p,category:'apparel',style_id:'P',size:'XXL'};
    s.import([item,{...item,sku:'M',size:'M',stock:0},{...item,sku:'L',size:'L',stock:0}]);s.evaluate();
    const q=s.state().proposals.find(q=>q.sku==='ITEM');assert.ok(q);
    s.upsert({sku:'M',stock:3});assert.throws(()=>s.decide(q.id,'approve','Review broken run'),/no longer current/);
  }finally{s.close();}
});
test('legacy database migration retains products and decisions and supersedes pending proposals',()=>{
  const dir=mkdtempSync(join(tmpdir(),'pricenode-migration-')),path=join(dir,'legacy.sqlite');
  try{
    const old=new DatabaseSync(path);old.exec(`CREATE TABLE products(sku TEXT PRIMARY KEY,name TEXT,stock REAL,velocity REAL,target_velocity REAL,base_paise INTEGER,mrp_paise INTEGER,cost_paise INTEGER,current_paise INTEGER,expires_at TEXT,version INTEGER DEFAULT 1);
    CREATE TABLE proposals(id TEXT PRIMARY KEY,sku TEXT,product_version INTEGER,old_paise INTEGER,new_paise INTEGER,reason TEXT,status TEXT,created_at TEXT,decided_at TEXT,note TEXT);
    INSERT INTO products VALUES('LEGACY','Milk',2,1,1,6000,6500,4000,6000,'2030-01-01T00:00:00Z',1);
    INSERT INTO proposals VALUES('Q','LEGACY',1,6000,5000,'old','pending','2026-01-01T00:00:00Z',NULL,NULL);`);old.close();
    let s=createStore(path);assert.equal(s.all()[0].category,'perishable');assert.equal(s.all()[0].current_paise,6000);assert.equal(s.state().proposals[0].status,'superseded');s.close();
    s=createStore(path);assert.equal(s.all().length,1);s.close();
  }finally{rmSync(dir,{recursive:true});}
});
test('category exports exclude restricted pharma and include category metadata',async()=>{
  const s=createStore(':memory:'),server=createApp(s);await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
  try{
    s.import([{...p,category:'electronics'},{...p,sku:'RX',category:'pharma',batch:'B1',expires_at:new Date(Date.now()+90*day).toISOString(),price_ceiling_paise:120000,sale_status:'recalled'}]);
    const text=await(await fetch(base+'/api/export?category=electronics')).text();assert.match(text,/electronics/);assert.doesNotMatch(text,/"RX"/);
    const pharma=await(await fetch(base+'/api/export?category=pharma')).text();assert.doesNotMatch(pharma,/"RX"/);
    assert.equal((await fetch(base+'/api/export?category=bad')).status,400);
    assert.equal((await fetch(base+'/workspace.js')).status,200);assert.equal((await fetch(base+'/api/template')).status,200);
  }finally{await new Promise(r=>server.close(r));s.close();}
});
