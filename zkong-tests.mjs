import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,publicEncrypt,privateDecrypt} from 'node:crypto';
import {ZkongAdapter,buildZkongItems} from './zkong.mjs';

const scope={agencyId:10,merchantId:20,storeId:30},token='FAKE_UNIT_TEST_TOKEN',password='FAKE_UNIT_TEST_PASSWORD';
const ok=(code,data)=>({status:200,body:{success:true,code,data}});
const product={sku:'SKU-ONE',name:'Example Product',category:'electronics',current_paise:12345,mrp_paise:15000};
function adapter(handler,options={}){
  const calls=[];
  const client=new ZkongAdapter({...scope,transport:async request=>{calls.push(request);if(request.path==='/zk/user/getErpPublicKey')return ok(10000,'ROTATING_FAKE_PUBLIC_KEY');if(request.path==='/zk/user/login')return ok(14014,{token,currentUser:scope});return handler(request);},encryptPassword:async()=> Buffer.from('FAKE_ENCRYPTED').toString('base64'),...options});
  return {client,calls};
}
const authenticate=client=>client.authenticate({account:'FAKE_ACCOUNT',password});
test('explicit encryption callback, rotating public key, raw authorization and tenant scope',async()=>{
  // OAEP is selected ONLY by this injected fake-tenant test callback. The adapter
  // does not assert OAEP or any other unconfirmed padding is the vendor contract.
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  let encrypted;
  const {client,calls}=adapter(request=>{assert.equal(request.headers.Authorization,token);assert.equal(request.headers.Language,'en');assert.equal(request.body.storeId,30);assert.equal(request.body.agencyId,10);assert.equal(request.body.merchantId,20);assert.equal(request.body.unitName,0);assert.equal(request.query.emptyNeedDelete,0);return ok(17002,null);},{encryptPassword:async({password:plain,publicKey:key})=>{assert.equal(key,'ROTATING_FAKE_PUBLIC_KEY');encrypted=publicEncrypt(publicKey,Buffer.from(plain)).toString('base64');return encrypted;}});
  const status=await authenticate(client);assert.equal(status.authenticated,true);assert.equal(status.physical_display_verified,false);
  assert.equal(privateDecrypt(privateKey,Buffer.from(encrypted,'base64')).toString(),password);
  assert.notEqual(calls[1].body.password,password);assert.equal(calls[1].body.loginType,3);
  const receipt=await client.importItems({items:buildZkongItems([product],{attrCategory:'TEMPLATE-CATEGORY',attrName:'TEMPLATE-ATTRIBUTES'})});
  assert.equal(receipt.accepted,true);assert.equal(receipt.physical_display_verified,false);
  assert.equal(calls.filter(r=>r.path==='/zk/item/batchImportItem').length,1);
  assert.doesNotMatch(JSON.stringify(status),/FAKE_UNIT_TEST/);
  await authenticate(client);assert.equal(calls.filter(r=>r.path==='/zk/user/getErpPublicKey').length,2);
});
test('mapping uses integer price minor units and explicitly mapped original price/category',()=>{
  const item=buildZkongItems([product],{attrCategory:'TEMPLATE-CATEGORY',attrName:'TEMPLATE-ATTRIBUTES'})[0];assert.equal(item.price,12345);assert.equal(item.attrCategory,'TEMPLATE-CATEGORY');assert.equal(item.barCode,'SKU-ONE');assert.equal('originalPrice' in item,false);assert.equal(item.attrName,'TEMPLATE-ATTRIBUTES');assert.equal(item.itemTitle,product.name);
  assert.equal(buildZkongItems([{...product,original_price_paise:14000}],{attrCategory:'TEMPLATE-CATEGORY',attrName:'TEMPLATE-ATTRIBUTES'})[0].originalPrice,14000);
  assert.throws(()=>buildZkongItems([product]),/explicit vendor attrCategory/);
  assert.throws(()=>buildZkongItems([product],{attrCategory:'T'}),/explicit vendor attrName/);
  assert.throws(()=>buildZkongItems([{...product,current_paise:1.5}],{attrCategory:'T',attrName:'ATTRIBUTES'}),/integer minor/);
  assert.throws(()=>buildZkongItems([{...product,sale_status:'recalled'}],{attrCategory:'T',attrName:'ATTRIBUTES'}),/Restricted/);
  assert.throws(()=>buildZkongItems([product,product],{attrCategory:'T',attrName:'ATTRIBUTES'}),/Duplicate/);
});
test('scope is mandatory, login scope conflicts fail and calls cannot override store',async()=>{
  assert.throws(()=>new ZkongAdapter({transport:async()=>{},agencyId:1,merchantId:2}),/storeId/);
  assert.throws(()=>new ZkongAdapter({...scope}),/transport/);
  const {client}=adapter(()=>ok(10000,null));await authenticate(client);
  await assert.rejects(client.refresh({tagBarCodes:['TAG'],storeId:31}),{code:'SCOPE_MISMATCH'});
  await assert.rejects(client.importItems({items:[],storeId:31}),{code:'SCOPE_MISMATCH'});
  const mismatch=adapter(()=>{}, {transport:async r=>r.path.includes('getErp')?ok(10000,'KEY'):ok(14014,{token,currentUser:{...scope,storeId:999}})}).client;
  await assert.rejects(authenticate(mismatch),{code:'SCOPE_MISMATCH'});assert.equal(mismatch.status.authenticated,false);
});
test('partial and failed imports expose requested failed barcodes, never vendor message text',async()=>{
  for(const code of [17050,17051]){
    const {client,calls}=adapter(()=>({status:200,body:{success:false,code,message:password,data:{some_error:['SKU-ONE'],[password]:['UNREQUESTED-SECRET']}}}));await authenticate(client);
    const receipt=await client.importItems({items:buildZkongItems([product],{attrCategory:'T',attrName:'ATTRIBUTES'})});
    assert.equal(receipt.acceptance,code===17050?'partial':'failed');assert.deepEqual(receipt.failed_barcodes,['SKU-ONE']);assert.equal(receipt.failure_mapping_complete,false);
    assert.doesNotMatch(JSON.stringify(receipt),/FAKE_UNIT_TEST|UNREQUESTED/);assert.equal(receipt.physical_display_verified,false);
    assert.equal(calls.filter(r=>r.path.includes('batchImport')).length,1);
  }
});
test('401 and seven-day expiry clear auth and require explicit reauthentication without write retry',async()=>{
  let now=1000000;
  const {client,calls}=adapter(()=>({status:401,body:{success:false,code:401,message:password}}),{now:()=>now});await authenticate(client);
  await assert.rejects(client.refresh({tagBarCodes:['TAG']}),{code:'AUTH_EXPIRED'});assert.equal(client.status.authenticated,false);
  assert.equal(calls.filter(r=>r.path.includes('updateForce')).length,1);
  await assert.rejects(client.refresh({tagBarCodes:['TAG']}),{code:'AUTH_REQUIRED'});
  await authenticate(client);now+=7*86400000;
  await assert.rejects(client.refresh({tagBarCodes:['TAG']}),{code:'AUTH_REQUIRED'});
});
test('empty refresh is always forbidden; successful transport is not physical tag ACK',async()=>{
  const {client,calls}=adapter(()=>ok(10000,null));await authenticate(client);
  await assert.rejects(client.refresh({tagBarCodes:[]}),/empty vendor list/);assert.equal(calls.length,2);
  const receipt=await client.refresh({tagBarCodes:['TAG-1']});assert.equal(receipt.accepted,true);assert.equal(receipt.physical_display_verified,false);
  const request=calls.at(-1);assert.equal(request.path,'/zk/bind/updateForceByBarCodes');assert.deepEqual(request.body,{storeId:30,barCodeList:['TAG-1']});
});
test('timeouts abort the injected transport, never retry and flag unknown write outcome',async()=>{
  let signal;
  const {client,calls}=adapter(request=>{signal=request.signal;return new Promise(()=>{});},{timeoutMs:10});await authenticate(client);
  await assert.rejects(client.refresh({tagBarCodes:['TAG']}),{code:'TIMEOUT_OUTCOME_UNKNOWN'});assert.equal(signal.aborted,true);assert.equal(calls.length,3);
});
test('logs use explicit date range and strict success statuses; unrelated log is not price reconciliation',async()=>{
  const {client,calls}=adapter(()=>ok(10000,{totalElements:5,list:[2,14,3,'2',12].map(status=>({status,priceTagBarCode:'TAG',itemBarCode:'SKU-ONE',createdTime:'2026-11-13 10:00:00'}))}));await authenticate(client);
  const response=await client.queryRefreshLogs({start:'2026-11-01',end:'2026-11-13',tagBarCode:'TAG',page:0,size:10});
  assert.deepEqual(response.logs.map(x=>x.acknowledged),[true,true,false,false,false]);
  const request=calls.at(-1);assert.deepEqual(request.query,{page:0,size:10});assert.equal(request.body.createdTime,'2026-11-1,2026-11-13');assert.equal(request.body.storeId,30);assert.equal(request.body.priceTagBarCode,'TAG');
  await assert.rejects(client.queryRefreshLogs({start:'2026-02-30',end:'2026-11-13'}),/valid calendar/);
  await assert.rejects(client.queryRefreshLogs({start:'2026-12-01',end:'2026-11-13'}),/after/);
});
test('missing encryption configuration and transport failures fail closed without leaking secrets',async()=>{
  const {client,calls}=adapter(()=>ok(10000,null),{encryptPassword:undefined});await assert.rejects(authenticate(client),{code:'ENCRYPTION_NOT_CONFIGURED'});assert.equal(calls.length,0);
  const bad=adapter(()=>{throw Object.assign(Error(password+token),{code:'TIMEOUT'});}).client;await authenticate(bad);
  await assert.rejects(bad.refresh({tagBarCodes:['TAG']}),error=>{assert.equal(error.code,'TRANSPORT_OUTCOME_UNKNOWN');assert.doesNotMatch(error.message,/FAKE_UNIT_TEST/);return true;});
  const rejected=adapter(()=>({status:200,body:{success:false,code:10000,message:password+token}})).client;await authenticate(rejected);
  await assert.rejects(rejected.refresh({tagBarCodes:['TAG']}),error=>{assert.equal(error.code,'VENDOR_REJECTED');assert.doesNotMatch(error.message,/FAKE_UNIT_TEST/);return true;});
});
test('password whitespace is preserved, malformed auth tokens rejected and bodyless 401 clears auth',async()=>{
  const spaces='  FAKE_PASSWORD_WITH_SPACES  ';
  const {client}=adapter(()=>({status:401,body:null}),{encryptPassword:async({password:plain})=>{assert.equal(plain,spaces);return Buffer.from('FAKE_CIPHER').toString('base64');}});
  await client.authenticate({account:'FAKE_ACCOUNT',password:spaces});await assert.rejects(client.refresh({tagBarCodes:['TAG']}),{code:'AUTH_EXPIRED'});assert.equal(client.status.authenticated,false);
  const invalid=adapter(()=>{}, {transport:async r=>r.path.includes('getErp')?ok(10000,'KEY'):ok(14014,{token:'FAKE\r\nInjected: secret',currentUser:scope})}).client;
  await assert.rejects(authenticate(invalid),{code:'INVALID_RESPONSE'});
});
