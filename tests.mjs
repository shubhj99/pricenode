import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore,createApp} from './server.mjs';
import {recommend} from './engine.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
const product={sku:'MILK',name:'Milk',stock:50,velocity:1,target_velocity:1,base_paise:6000,mrp_paise:6500,cost_paise:4000,expires_at:new Date(Date.now()+12*3600000).toISOString()};
test('expired stock is blocked and markdowns never rise or exceed MRP',()=>{
  const p={...product,current_paise:6000};
  assert.equal(recommend({...p,expires_at:'2020-01-01T00:00:00Z'}).blocked,true);
  assert.equal(recommend(p).price_paise,2000);
  assert.ok(recommend({...p,current_paise:1800}).price_paise<=1800);
  for(let stock=1;stock<100;stock++)assert.ok(recommend({...p,stock}).price_paise<=p.mrp_paise);
});
test('import is atomic, integer money validated, decisions cannot repeat',()=>{
  const s=createStore(':memory:');try{
    assert.throws(()=>s.import([product,{...product,sku:'BAD',base_paise:9000}]));assert.equal(s.all().length,0);
    assert.throws(()=>s.upsert({...product,base_paise:6000.5}));
    s.upsert(product);s.evaluate();const q=s.state().proposals[0];assert.equal(q.status,'pending');
    assert.throws(()=>s.decide(q.id,'approve',''));s.decide(q.id,'approve','Manager reviewed expiry');
    assert.equal(s.all()[0].current_paise,2000);assert.throws(()=>s.decide(q.id,'approve','Again'));
    assert.equal(s.state().audit.filter(a=>a.action==='Price approved').length,1);
  }finally{s.close();}
});
test('stock edits supersede recommendations and rejection leaves price unchanged',()=>{
  const s=createStore(':memory:');try{s.upsert(product);s.evaluate();const old=s.state().proposals[0];s.upsert({...product,stock:30});assert.throws(()=>s.decide(old.id,'approve','Stale'));
    s.evaluate();const q=s.state().proposals.find(q=>q.status==='pending');s.decide(q.id,'reject','Keep existing offer');assert.equal(s.all()[0].current_paise,6000);
  }finally{s.close();}
});
test('database survives closing and reopening',()=>{
  const dir=mkdtempSync(join(tmpdir(),'pricenode-test-')),path=join(dir,'test.sqlite');
  try{let s=createStore(path);s.upsert(product);s.evaluate();s.close();s=createStore(path);assert.equal(s.all()[0].sku,'MILK');assert.equal(s.state().proposals.length,1);s.close();}finally{rmSync(dir,{recursive:true});}
});
test('HTTP workflow, security boundaries, export and backup',async()=>{
  const s=createStore(':memory:'),server=createApp(s);await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
  const post=(path,data,origin)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify(data)});
  try{
    assert.equal((await fetch(base+'/')).status,200);
    assert.equal((await post('/api/products',product,'https://evil.example')).status,403);
    const hostStatus=await new Promise((resolve,reject)=>{http.get(base+'/api/state',{headers:{Host:'evil.example'}},r=>{r.resume();resolve(r.statusCode);}).on('error',reject);});
    assert.equal(hostStatus,403);
    assert.equal((await post('/api/products',{...product,stock:-1})).status,400);
    assert.equal((await post('/api/products',product)).status,200);
    assert.equal((await post('/api/evaluate',{})).status,200);
    let state=await(await fetch(base+'/api/state')).json();
    assert.equal((await post('/api/decide',{id:state.proposals[0].id,action:'approve',note:'Pilot approval'})).status,200);
    const csv=await(await fetch(base+'/api/export')).text();assert.match(csv,/20\.00/);assert.match(csv,/manual_execution_required/);
    const backup=await(await fetch(base+'/api/backup')).json();assert.equal(backup.products.length,1);assert.equal(backup.proposals[0].status,'approved');
    assert.equal((await fetch(base+'/api/backup')).headers.get('content-disposition').includes('attachment'),true);
  }finally{await new Promise(r=>server.close(r));s.close();}
});
