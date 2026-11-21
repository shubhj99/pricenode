import test from 'node:test';
import assert from 'node:assert/strict';
import {generateSynthetic} from './synthetic.mjs';

const product={sku:'TEST-ONE',name:'Test',category:'electronics',stock:50,velocity:1,base_paise:10000,cost_paise:6000,mrp_paise:13000};
test('seeded history is repeatable, bounded and spans the four demo categories',()=>{
  const a=generateSynthetic({seed:7,days:28}),b=generateSynthetic({seed:7,days:28});
  assert.deepEqual(a,b);assert.equal(a.provenance.synthetic,true);assert.equal(a.summary.sku_count,34);
  assert.equal(a.observations.length,34*28);assert.equal(Object.keys(a.summary.by_category).length,4);
  assert.notDeepEqual(a.observations,generateSynthetic({seed:8,days:28}).observations);
});
test('money and quantities conserve exactly and no input catalog is mutated',()=>{
  const input=structuredClone(product),a=generateSynthetic({products:[input],days:28});assert.deepEqual(input,product);
  for(const row of a.observations){for(const key of ['units','price_paise','cost_paise','revenue_paise','contribution_paise','opening_stock','replenishment_units','closing_stock'])assert.ok(Number.isSafeInteger(row[key]),key);
    assert.equal(row.revenue_paise,row.units*row.price_paise);assert.equal(row.contribution_paise,row.units*(row.price_paise-row.cost_paise));
    assert.equal(row.closing_stock,row.opening_stock+row.replenishment_units-row.units);assert.ok(row.closing_stock>=0);
  }
});
test('forecast holdout is chronological and frozen models ignore later test outcomes',()=>{
  const a=generateSynthetic({products:[product],seed:9,days:28});
  assert.ok(a.validation.training_end<a.validation.test_start);assert.equal(a.validation.training_days,14);
  const train=a.observations.slice(0,14),lastWeek=train.slice(-7),mean=train.reduce((s,r)=>s+r.units,0)/14;
  for(const row of a.validation.predictions){const weekday=new Date(row.date+'T00:00:00Z').getUTCDay();
    const matching=train.filter(r=>new Date(r.date+'T00:00:00Z').getUTCDay()===weekday);
    const expected=(matching.reduce((s,r)=>s+r.units,0)+3*mean)/(matching.length+3);
    assert.equal(row.estimated_dow_units,expected);
    assert.equal(row.seasonal_naive_units,lastWeek.find(r=>new Date(r.date+'T00:00:00Z').getUTCDay()===weekday).units);
  }
  assert.equal(a.validation.predictions.length,14);
});
test('zero demand and unavailable products retain zero sales and null WAPE',()=>{
  for(const p of [{...product,velocity:0},{...product,stock:0},{...product,sale_status:'quarantined'},{...product,sale_status:'recalled'}]){
    const a=generateSynthetic({products:[p],days:28});assert.ok(a.observations.every(x=>x.units===0));assert.equal(a.summary.revenue_paise,0);
    for(const m of Object.values(a.validation.metrics)){assert.equal(m.mae,0);assert.equal(m.wape,null);}
  }
});
test('invalid configuration and malformed product inputs fail visibly',()=>{
  for(const days of [0,27,181,28.5,'30'])assert.throws(()=>generateSynthetic({days}));
  for(const seed of [-1,1.5,2**32,NaN])assert.throws(()=>generateSynthetic({seed}));
  for(const startDate of ['2026-02-30','bad','2026-13-01','1999-01-01'])assert.throws(()=>generateSynthetic({startDate}));
  assert.throws(()=>generateSynthetic({products:[product,{...product}]}),/Duplicate/);
  assert.throws(()=>generateSynthetic({products:[{...product,base_paise:10.5}]}),/integer/);
  assert.throws(()=>generateSynthetic({products:[{...product,velocity:101}]}),/velocity/);
  assert.throws(()=>generateSynthetic({products:[{...product,category:'bad'}]}),/category/);
});
