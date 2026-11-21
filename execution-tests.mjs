import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp,createStore} from './server.mjs';

const item=sku=>({sku,name:'Milk '+sku,category:'perishable',stock:25,velocity:1,target_velocity:1,
  base_paise:6000,mrp_paise:6500,cost_paise:4000,expires_at:new Date(Date.now()+12*3600000).toISOString()});

async function withApp(run){
  const store=createStore(':memory:');
  const server=createApp(store);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  const post=(route,body)=>fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  try{await run({store,url,post});}
  finally{await new Promise(resolve=>server.close(resolve));store.close();}
}

test('import reports bad row positions in request order and keeps the batch atomic',async()=>{
  await withApp(async({store,post})=>{
    const res=await post('/api/import',{products:[item('VALID'),{...item('BAD-STOCK'),stock:-1},{...item('BAD-PRICE'),base_paise:6600}]});
    assert.equal(res.status,400);
    const body=await res.json();
    assert.equal(body.code,'IMPORT_ROWS_REJECTED');
    assert.deepEqual(body.issues.map(issue=>issue.row),[2,3]);
    assert.match(body.issues[0].message,/stock/);
    assert.match(body.issues[1].message,/MRP/);
    assert.equal(store.state().products.length,0);
    assert.equal(store.state().audit.length,0);
    const duplicate=await post('/api/import',{products:[item('A'),item(' A ')]});
    assert.equal(duplicate.status,400);
    assert.deepEqual((await duplicate.json()).issues.map(issue=>issue.row),[1,2]);
  });
});

test('import failure during save reports the affected row and rolls back earlier writes',async()=>{
  await withApp(async({store,post})=>{
    store.upsert(item('EXISTING'));
    const before=store.state();
    const res=await post('/api/import',{products:[item('NEW'),{...item('EXISTING'),base_paise:4500,mrp_paise:5000}]});
    assert.equal(res.status,400);
    assert.deepEqual((await res.json()).issues,[{row:2,message:'MRP is below the saved current price. Resolve the store price before changing the price master.'}]);
    assert.deepEqual(store.state(),before);
    assert.equal((await post('/api/import',{products:[item('NEW'),item('EXISTING')]})).status,200);
    assert.equal(store.state().products.length,2);
  });
});

test('export scope and CSV agree on exclusions and preserve the saved price while a proposal is pending',async()=>{
  await withApp(async({store,url})=>{
    store.import([item('PENDING'),{...item('EXPIRED'),expires_at:'2020-01-01T00:00:00Z'},
      {...item('QUARANTINED'),sale_status:'quarantined'},{...item('SOLD-OUT'),stock:0},
      {...item('INVALID')},{...item('OTHER'),category:'general'}]);
    store.db.exec("UPDATE products SET current_paise=7000 WHERE sku='INVALID'");
    store.evaluate();
    const state=await (await fetch(url+'/api/state')).json();
    const scopes=Object.fromEntries(state.export_scope.map(row=>[row.sku,row.exclusion]));
    assert.deepEqual(scopes,{EXPIRED:'expired',INVALID:'invalid',OTHER:null,PENDING:null,QUARANTINED:'restricted','SOLD-OUT':'zero_stock'});
    assert.equal(state.proposals.find(row=>row.sku==='PENDING').status,'pending');
    const csv=await (await fetch(url+'/api/export?category=perishable')).text();
    assert.match(csv,/"PENDING","Milk PENDING","perishable","60.00"/);
    assert.match(csv,/manual_execution_required/);
    assert.doesNotMatch(csv,/EXPIRED|QUARANTINED|SOLD-OUT|INVALID|OTHER/);
  });
});
