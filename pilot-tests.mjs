import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,createStore} from './server.mjs';
import {copyWorkspace} from './backup-workspace.mjs';
import {recommend} from './policies.mjs';
import {planActive} from './calendar.mjs';
import {targetPrice} from './target-price.mjs';

const now=new Date('2026-11-21T12:00:00Z');
const product={sku:'ITEM',name:'Item',category:'general',stock:20,velocity:1,target_velocity:1,base_paise:10000,mrp_paise:12000,cost_paise:6061};
const day=(d)=>'2026-11-'+String(d).padStart(2,'0');

test('expire at 24 hours, preserve paise floor, and hold a preexisting unsafe downward-only price',()=>{
  const p={...product,category:'perishable',current_paise:10000};
  const quote=(hours,fields={})=>recommend({...p,...fields,expires_at:new Date(+now+hours*3600000).toISOString()},now);
  assert.equal(quote(24).price_paise,4000);
  assert.equal(quote(24.1).price_paise,7000);
  assert.match(quote(24, {current_paise:2400}).reason,/floor/i);
  assert.equal(quote(24, {current_paise:2400}).blocked,true);
  for(const [cover,price] of [[1,10000],[1.001,9500],[1.5,9500],[1.501,9000],[2,9000],[2.001,8500]]){
    assert.equal(quote(50,{stock:cover*50}).price_paise,price);
  }
});

test('overnight uses the start date with an exclusive IST endpoint',()=>{
  const p={start_date:day(20),end_date:day(20),weekdays:[5],start_time:'22:00',end_time:'06:00'};
  assert.equal(planActive(p,new Date('2026-11-21T05:59:59+05:30')),true);
  assert.equal(planActive(p,new Date('2026-11-21T06:00:00+05:30')),false);
});

test('integer-paise target solver matches independent enumeration',()=>{
  for(const target of [15,25,40]){
    const result=targetPrice({basePaise:10000,baselinePerHour:10,horizonHours:2,seasonality:1,elasticity:-1,minPaise:6000,maxPaise:12000,targetUnits:target});
    const last=Array.from({length:6001},(_,i)=>6000+i).filter(p=>200000>=target*p).at(-1)??null;
    assert.equal(result.pricePaise,last);
  }
});

test('POS accepts a complete comparison, retries safely, rolls back invalid rows and survives recovery',async()=>{
  const root=await mkdtemp(join(tmpdir(),'pricenode-pilot-'));
  const src=join(root,'source','store.sqlite');
  const store=createStore(src,{live:true});
  let restored;
  try{
    store.upsert({...product,velocity:0.1});
    const rows=Array.from({length:14},(_,i)=>({sku:product.sku,date:day(i+1),units:i<7?1:2,revenue_paise:i<7?8000:17000,closing_stock:20-i}));
    assert.equal(store.pos.import(rows,now).changed,14);
    assert.equal(store.pos.import(rows,now).changed,0);
    assert.throws(()=>store.pos.import([{...rows[0],units:4},{...rows[1],sku:'UNKNOWN'}],now),{code:'IMPORT_ROWS_REJECTED'});
    const report=store.pos.report(day(14),7,'all',now);
    assert.deepEqual(report.delta,{units:7,revenue_paise:63000});
    assert.equal(report.actual.closing_stock_at_end,7);
    assert.equal(store.pos.report(day(15),7,'all',now).delta,null);
    assert.equal(store.evaluate(),1);
    const proposal=store.state().proposals[0];
    store.decide(proposal.id,'approve','Recovery regression fixture');
    assert.equal(store.state().proposals[0].status,'approved');
    createApp(store,0,{live:true,workspace:'live'});
    store.db.prepare('INSERT INTO market_observations(sku,url,retailer,channel,title,price_paise,observed_at) VALUES(?,?,?,?,?,?,?)')
      .run('ITEM','https://example.invalid','Test','Test','Item',10000,now.toISOString());
    const snapshot=await copyWorkspace(src,join(root,'backup'));
    await assert.rejects(copyWorkspace(src,join(root,'backup')),{code:'EEXIST'});
    restored=createStore(await copyWorkspace(snapshot,join(root,'restore')),{live:true});
    assert.deepEqual(restored.pos.report(day(14),7,'all',now),report);
    for(const table of ['products','audit','proposals','market_observations'])assert.deepEqual(restored.db.prepare('SELECT * FROM '+table).all(),store.db.prepare('SELECT * FROM '+table).all());
  }finally{restored?.close();store.close();await rm(root,{recursive:true,force:true});}
});

test('POS route is isolated from Demo',async()=>{
  const store=createStore(':memory:',{demo:true});
  const app=createApp(store,0,{workspace:'demo'});
  try{
    await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
    assert.equal(store.pos,null);
    const response=await fetch('http://127.0.0.1:'+app.address().port+'/api/pos');
    assert.equal(response.status,403);
  }finally{await new Promise(resolve=>app.close(resolve));store.close();}
});


test('CSV excludes legacy below-cost prices and preserves valid critical salvage',async()=>{
  const store=createStore(':memory:');
  const app=createApp(store,0);
  try{
    const expiry=new Date(Date.now()+8*3600000).toISOString();
    store.upsert(product);
    store.upsert({...product,sku:'SALVAGE',category:'perishable',expires_at:expiry});
    store.db.prepare('UPDATE products SET current_paise=? WHERE sku=?').run(5000,'ITEM');
    store.db.prepare('UPDATE products SET current_paise=? WHERE sku=?').run(4000,'SALVAGE');
    await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
    const csv=await (await fetch('http://127.0.0.1:'+app.address().port+'/api/export')).text();
    assert.doesNotMatch(csv,/"ITEM"/);
    assert.match(csv,/"SALVAGE"/);
  }finally{await new Promise(resolve=>app.close(resolve));store.close();}
});
