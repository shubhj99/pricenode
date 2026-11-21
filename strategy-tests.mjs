import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateStrategy} from './strategy.mjs';
import {createApp,createStore} from './server.mjs';

const now=new Date('2026-11-20T20:00:00Z'); // Nov 21 in IST.
const item={sku:'TEST',name:'Test item',category:'general',stock:30,base_paise:10000,current_paise:10000,mrp_paise:11000,cost_paise:5000,velocity:1,target_velocity:1,sale_status:'saleable'};
const markdown={variable:'stock_units',threshold:10,markdown:15,category:'all'};
const input={rules:[markdown],config:{days:3},history:[{date:'2026-11-20',sku:'TEST',units:8,price_paise:10000}]};

test('places observed and simulated results on IST timeline and preserves missing days',()=>{
 const result=simulateStrategy([item],input,{},[],now);
 assert.equal(result.today,'2026-11-21');
 assert.equal(result.actual.at(-2).revenue_paise,80000);
 assert.equal(result.actual.at(-2).contribution_paise,null);
 assert.equal(result.actual.at(-3).units,null);
 assert.equal(result.scenario[0].date,'2026-11-22');
 assert.equal(result.current[0].price,8500);
 assert.ok(result.scenario[0].units>result.baseline[0].units);
 assert.ok(Math.abs(result.scenario.reduce((sum,day)=>sum+day.units,0)-30)<1e-9);
 assert.equal(item.stock,30);
});

test('applies cost floors, daily limits, manual holds and expiry without extending sale',()=>{
 const noDemand={...item,velocity:0};
 const cover={...markdown,variable:'stock_cover_days',threshold:30,markdown:40};
 assert.equal(simulateStrategy([noDemand],{...input,rules:[cover]}, {},[],now).current[0].price,6000);
 const expensive={...item,cost_paise:8000};
 const configured={...input,config:{floorPct:20}};
 assert.equal(simulateStrategy([expensive],configured,{},[],now).current[0].price,9600);
 assert.equal(simulateStrategy([expensive],configured,{},Array.from({length:3},()=>({sku:item.sku})),now).current[0].price,10000);
 assert.equal(simulateStrategy([{...item,pricing_mode:'manual'}],input,{},[],now).current[0].price,10000);
 const expires={...item,category:'perishable',expires_at:'2026-11-22T04:00:00Z'};
 const result=simulateStrategy([expires],input,{},[],now);
 assert.ok(result.scenario[0].units>0 && result.scenario[0].units<10);
 assert.ok(Math.abs(result.scenario[0].units+result.scenario[0].expired_units-30)<1e-9);
 assert.equal(result.scenario[1].units,0);
});

test('read-only simulation API validates invalid rules and returns scoped calculations',async()=>{
 const store=createStore(':memory:'),server=createApp(store);
 store.upsert(item);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const run=body=>fetch(origin+'/api/strategy/simulate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 try {
   const response=await run({rules:[markdown],config:{days:1}});
   assert.equal(response.status,200);
   assert.equal((await response.json()).current[0].price,8500);
   assert.equal((await run({rules:[{...markdown,variable:'__proto__'}]})).status,400);
   assert.equal(store.all()[0].current_paise,10000);
   assert.equal(store.state().proposals.length,0);
 } finally {await new Promise(resolve=>server.close(resolve));store.close();}
});
