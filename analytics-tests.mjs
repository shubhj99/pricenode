import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAnalytics} from './analytics.mjs';
import {createStore,createApp} from './server.mjs';
const now=new Date('2026-11-11T12:00:00Z'),day=86400000;
const at=d=>new Date(now.getTime()+d*day).toISOString();
const base={sku:'A',name:'Milk',category:'perishable',stock:10,velocity:1,target_velocity:2,base_paise:10000,current_paise:8000,mrp_paise:12000,cost_paise:6000,expires_at:at(1),received_at:at(-100),sale_status:'saleable'};
test('analytics snapshots calculate cost exposure, coverage and margins without inventing sales',()=>{
  const a=buildAnalytics([base,{...base,sku:'B',category:'electronics',expires_at:null,stock:2,velocity:0,target_velocity:0,received_at:null}],[],now);
  const all=a.scopes.all;assert.equal(all.inventory_cost_paise,72000);assert.equal(all.expiry_risk_cost_paise,60000);assert.equal(all.aged_cost_paise,60000);
  assert.equal(all.slow_skus,1);assert.equal(all.low_cover_skus,1);assert.equal(all.details.find(p=>p.sku==='B').cover_days,null);
  assert.equal(all.details[0].price_margin_pct,25);assert.equal(a.scopes.electronics.inventory_cost_paise,12000);
  assert.equal(all.periods[30].acceptance_pct,null);assert.equal(all.periods[30].median_decision_hours,null);assert.equal(all.trend.length,14);
  assert.match(a.definitions.sales,/unavailable/);assert.equal(a.scopes.pharma.sku_count,0);
});
test('decision periods use decision time, exclude superseded, and calculate median latency',()=>{
  const events=[{category:'perishable',status:'approved',created_at:at(-2),decided_at:at(-1)},
    {category:'perishable',status:'rejected',created_at:at(-3),decided_at:at(-1)},
    {category:'perishable',status:'superseded',created_at:at(-1),decided_at:null},
    {category:'electronics',status:'approved',created_at:at(-40),decided_at:at(-35)},
    {category:'perishable',status:'pending',created_at:at(-40),decided_at:null}];
  const a=buildAnalytics([base],events,now).scopes.all;
  assert.equal(a.periods[30].acceptance_pct,50);assert.equal(a.periods[30].median_decision_hours,36);assert.equal(a.periods[90].approved,2);assert.equal(a.pending,1);
  const yesterday=a.trend.find(x=>x.date===at(-1).slice(0,10));assert.equal(yesterday.approved,1);assert.equal(yesterday.rejected,1);
});
test('desktop token protects APIs and live workspace rejects demo imports',async()=>{
  const s=createStore(':memory:',{live:true}),server=createApp(s,0,{token:'test-secret',live:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`;
  try{
    assert.equal((await fetch(url+'/api/analytics')).status,403);
    assert.equal((await fetch(url+'/api/analytics',{headers:{'X-PriceNode-Token':'test-secret'}})).status,200);
    assert.equal((await fetch(url+'/api/sample',{method:'POST',headers:{'X-PriceNode-Token':'test-secret','Content-Type':'application/json'},body:'{}'})).status,403);
    assert.throws(()=>s.upsert({...base,sku:'DEMO-FOOD'}),/Live Store/);
    assert.throws(()=>s.upsert({...base,sku:'EXAMPLE-FOOD'}),/Live Store/);
  }finally{await new Promise(r=>server.close(r));s.close();}
});
