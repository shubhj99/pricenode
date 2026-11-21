import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore} from './server.mjs';

test('Demo upgrade is additive, covers every category and publishes its ledger once',()=>{
  const store=createStore(':memory:',{demo:true});
  try{
    store.sample('pharma');
    const original=store.all();
    const anchor=new Date('2026-01-15T12:00:00Z');
    assert.equal(store.seedDemo(anchor),true);
    assert.equal(store.all().length,500+original.length);
    for(const p of original)assert.deepEqual(store.all().find(product=>product.sku===p.sku),p);
    const snapshot=store.demoHistory('all');
    assert.equal(snapshot.sku_count,500);
    assert.equal(snapshot.days.length,180);
    assert.equal(snapshot.days.at(-1).date,'2026-01-14');
    assert.equal(store.seedDemo(new Date('2026-02-01T00:00:00Z')),false);
    assert.deepEqual(store.demoHistory(),snapshot);
    const categories=['perishable','apparel','electronics','pharma','general'];
    const scopes=categories.map(c=>store.demoHistory(c));
    assert.ok(scopes.every(s=>s.sku_count===100&&s.days.length===180));
    const last=snapshot.days.at(-1);
    for(const key of ['units','revenue_paise','contribution_paise','stockout_skus']){
      assert.equal(last[key],scopes.reduce((sum,s)=>sum+s.days.at(-1)[key],0));
    }
    assert.throws(()=>store.demoHistory('unknown'),/Unknown category/);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM demo_sales').get().n,90_000);
  }finally{store.close();}
});

test('Live store refuses demo data even if both modes are specified',()=>{
  const store=createStore(':memory:',{demo:true,live:true});
  try{
    assert.throws(()=>store.seedDemo(),/Demo workspace required/);
    assert.throws(()=>store.demoHistory(),/Demo workspace required/);
    assert.equal(store.all().length,0);
  }finally{store.close();}
});
