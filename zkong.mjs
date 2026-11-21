// Contract adapter only. No network implementation, credentials or endpoint origin
// is supplied by this module. Confirm vendor encryption settings before live use.
const CODE={publicKey:10000,login:14014,import:17002,partial:17050,importFailed:17051,refresh:10000,logs:10000};
const LOCAL_ERROR=Symbol('adapter-generated-error');
const fail=(code,message)=>Object.assign(new Error(message),{code,[LOCAL_ERROR]:true});
const identifier=(value,name)=>{if(!Number.isSafeInteger(value)||value<=0)throw fail('INVALID_SCOPE',`${name} must be an explicit positive safe integer`);return value;};
const text=(value,name,max=100)=>{if(typeof value!=='string'||!value.trim()||value.length>max)throw fail('INVALID_INPUT',`${name} must be nonblank text of at most ${max} characters`);return value.trim();};
const money=(value,name)=>{if(!Number.isSafeInteger(value)||value<0||value>1000000000)throw fail('INVALID_INPUT',`${name} must be integer minor units between 0 and 1 billion`);return value;};
function scopeMatch(body,scope){
  for(const key of ['agencyId','merchantId','storeId'])if(body[key]!=null&&body[key]!==scope[key])throw fail('SCOPE_MISMATCH','The authenticated account scope does not match the explicitly configured store scope');
}
function envelope(response){
  if(!response||!Number.isInteger(response.status)||!response.body||typeof response.body!=='object'||Array.isArray(response.body))throw fail('INVALID_RESPONSE','The vendor transport returned an invalid response envelope');
  return response;
}
function dateInput(value,name){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw fail('INVALID_INPUT',`${name} must be YYYY-MM-DD`);
  const instant=Date.parse(value+'T00:00:00Z');
  if(!Number.isFinite(instant)||new Date(instant).toISOString().slice(0,10)!==value)throw fail('INVALID_INPUT',`${name} is not a valid calendar date`);
  return value;
}

/** Map only documented item fields. Batch import uses unitName=0, so price is paise. */
export function buildZkongItems(products,{attrCategory,attrName}={}){
  if(!Array.isArray(products)||!products.length||products.length>200)throw fail('INVALID_INPUT','Supply 1–200 products for the pilot batch');
  const items=products.map(p=>{
    if(!p||typeof p!=='object')throw fail('INVALID_INPUT','Each product must be an object');
    const sku=text(p.sku,'sku'),barcode=text(p.gtin||sku,'barCode'),name=text(p.name,'itemTitle',500);
    const current=money(p.current_paise,'current_paise'),mrp=money(p.mrp_paise,'mrp_paise');
    if(current<=0||mrp<=0||current>mrp)throw fail('INVALID_INPUT','Saved price must be positive and at or below MRP');
    if(p.sale_status&&p.sale_status!=='saleable')throw fail('INVALID_INPUT','Restricted stock cannot be mapped for a label price update');
    if(p.expires_at!=null&&(!Number.isFinite(Date.parse(p.expires_at))||Date.parse(p.expires_at)<=Date.now()))throw fail('INVALID_INPUT','Expired or invalid-expiry stock cannot be mapped for a label price update');
    const item={barCode:barcode,attrCategory:text(attrCategory??p.zkong_attr_category,'explicit vendor attrCategory'),attrName:text(attrName??p.zkong_attr_name,'explicit vendor attrName'),itemTitle:name,productSku:sku,price:current};
    // The vendor calls this "Original price"; it does not define it as MRP.
    if(p.original_price_paise!=null)item.originalPrice=money(p.original_price_paise,'original_price_paise');
    return item;
  });
  if(new Set(items.map(p=>p.barCode)).size!==items.length)throw fail('INVALID_INPUT','Duplicate barcodes in the label item batch');
  return items;
}

export class ZkongAdapter {
  #transport;#encrypt;#scope;#timeout;#now;#token=null;#expires=0;
  constructor({transport,encryptPassword,agencyId,merchantId,storeId,timeoutMs=10000,now=()=>Date.now()}={}){
    if(typeof transport!=='function')throw fail('TRANSPORT_REQUIRED','An explicitly configured transport is required; this adapter never creates a network client');
    if(encryptPassword!=null&&typeof encryptPassword!=='function')throw fail('INVALID_INPUT','encryptPassword must be a function');
    if(!Number.isInteger(timeoutMs)||timeoutMs<10||timeoutMs>10000)throw fail('INVALID_INPUT','timeoutMs must be an integer from 10 to 10000');
    if(typeof now!=='function')throw fail('INVALID_INPUT','now must be a clock function');
    this.#scope=Object.freeze({agencyId:identifier(agencyId,'agencyId'),merchantId:identifier(merchantId,'merchantId'),storeId:identifier(storeId,'storeId')});
    this.#transport=transport;this.#encrypt=encryptPassword;this.#timeout=timeoutMs;this.#now=now;
  }
  get status(){return {authenticated:!!this.#token&&this.#now()<this.#expires,scope:{...this.#scope},expires_at:this.#token?new Date(this.#expires).toISOString():null,encryption_configured:!!this.#encrypt,physical_display_verified:false};}
  async #bounded(task,write=false){
    const controller=new AbortController();let timer;
    try{return await Promise.race([Promise.resolve().then(()=>task(controller.signal)),new Promise((_resolve,reject)=>{timer=setTimeout(()=>{controller.abort();reject(fail(write?'TIMEOUT_OUTCOME_UNKNOWN':'TIMEOUT',write?'Vendor request timed out; write outcome is unknown. Do not automatically retry.':'Vendor request timed out'));},this.#timeout);})]);}
    catch(error){if(error?.[LOCAL_ERROR]&&(error.code==='TIMEOUT'||error.code==='TIMEOUT_OUTCOME_UNKNOWN'))throw error;throw fail(write?'TRANSPORT_OUTCOME_UNKNOWN':'TRANSPORT_FAILED',write?'Vendor transport failed; write outcome may be unknown. No retry was performed.':'Vendor transport failed');}
    finally{clearTimeout(timer);}
  }
  async #request(method,path,{body,query,auth=true,write=false}={}){
    if(auth&&(!this.#token||this.#now()>=this.#expires)){this.#token=null;this.#expires=0;throw fail('AUTH_REQUIRED','Authenticate explicitly before using the adapter');}
    const headers={Accept:'application/json',Language:'en'};
    if(body)headers['Content-Type']='application/json';
    if(auth)headers.Authorization=this.#token;
    const raw=await this.#bounded(signal=>this.#transport({method,path,headers,body:body?structuredClone(body):undefined,query:query?{...query}:undefined,signal}),write);
    if(raw?.status===401||Number(raw?.body?.code)===401){this.#token=null;this.#expires=0;throw fail('AUTH_EXPIRED','Vendor authorization expired. Authenticate explicitly; this request was not retried.');}
    const response=envelope(raw);
    if(response.status<200||response.status>=300)throw fail('HTTP_ERROR','Vendor returned an unsuccessful HTTP status');
    return response.body;
  }
  #success(body,code){if(body.success!==true||Number(body.code)!==code)throw fail('VENDOR_REJECTED','Vendor did not confirm the expected successful response');return body.data;}
  async authenticate({account,password}={}){
    account=text(account,'account',100);
    if(typeof password!=='string'||!password.length||password.length>1024)throw fail('INVALID_INPUT','password must contain 1–1024 characters');
    this.#token=null;this.#expires=0;
    if(!this.#encrypt)throw fail('ENCRYPTION_NOT_CONFIGURED','Configure vendor-confirmed RSA encryption before authenticating; the supplied documentation does not explicitly specify padding or character encoding');
    const key=this.#success(await this.#request('GET','/zk/user/getErpPublicKey',{auth:false}),CODE.publicKey);
    if(typeof key!=='string'||!key.trim()||key.length>100000)throw fail('INVALID_RESPONSE','Vendor public key response is invalid');
    const encrypted=await this.#bounded(()=>this.#encrypt({password,publicKey:key}));
    if(typeof encrypted!=='string'||encrypted.length<4||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encrypted)||encrypted===password)throw fail('ENCRYPTION_FAILED','Password encryption did not return a Base64 encrypted value');
    const data=this.#success(await this.#request('POST','/zk/user/login',{auth:false,write:true,body:{account,password:encrypted,loginType:3}}),CODE.login);
    if(!data||typeof data.token!=='string'||!data.token.trim()||data.token.length>20000||/[\x00-\x20\x7f]/.test(data.token))throw fail('INVALID_RESPONSE','Vendor login did not provide a valid authorization token');
    if(data.currentUser&&typeof data.currentUser==='object')scopeMatch(data.currentUser,this.#scope);
    this.#token=data.token;this.#expires=this.#now()+7*86400000;
    return this.status;
  }
  async importItems({items,requestId,storeId=this.#scope.storeId}={}){
    if(storeId!==this.#scope.storeId)throw fail('SCOPE_MISMATCH','Batch store scope differs from the explicitly configured store');
    if(!Array.isArray(items)||!items.length||items.length>200)throw fail('INVALID_INPUT','Supply 1–200 explicitly mapped item records');
    const seen=new Set();
    const normalized=items.map(item=>{
      const barCode=text(item?.barCode,'barCode');if(seen.has(barCode))throw fail('INVALID_INPUT','Duplicate item barcode');seen.add(barCode);
      const record={barCode,attrCategory:text(item.attrCategory,'attrCategory'),attrName:text(item.attrName,'attrName'),price:money(item.price,'price')};
      if(item.originalPrice!=null)record.originalPrice=money(item.originalPrice,'originalPrice');
      if(item.itemTitle!=null)record.itemTitle=text(item.itemTitle,'itemTitle',500);
      if(item.productSku!=null)record.productSku=text(item.productSku,'productSku');
      return record;
    });
    const body={...this.#scope,unitName:0,timezone:'GMT+05:30',itemList:normalized};
    if(requestId!=null)body.requestId=text(requestId,'requestId',255);
    const response=await this.#request('POST','/zk/item/batchImportItem',{body,query:{emptyNeedDelete:0},write:true});
    if([CODE.partial,CODE.importFailed].includes(Number(response.code))){
      const data=response.data,mapping=data&&typeof data==='object'&&!Array.isArray(data)?Object.values(data):[];
      const values=mapping.flatMap(value=>Array.isArray(value)?value:[]),failures=[...new Set(values.filter(value=>typeof value==='string'&&seen.has(value)))];
      return {accepted:false,acceptance:Number(response.code)===CODE.partial?'partial':'failed',code:Number(response.code),failed_barcodes:failures,
        failure_mapping_complete:values.length>0&&mapping.every(Array.isArray)&&values.every(value=>typeof value==='string'&&seen.has(value)),physical_display_verified:false};
    }
    this.#success(response,CODE.import);
    return {accepted:true,acceptance:'accepted',item_count:items.length,physical_display_verified:false};
  }
  async refresh({tagBarCodes,storeId=this.#scope.storeId}={}){
    if(storeId!==this.#scope.storeId)throw fail('SCOPE_MISMATCH','Refresh store scope differs from the explicitly configured store');
    if(!Array.isArray(tagBarCodes)||!tagBarCodes.length||tagBarCodes.length>200)throw fail('INVALID_INPUT','Refresh requires 1–200 explicit tag barcodes; an empty vendor list would refresh every tag');
    const barCodeList=tagBarCodes.map(x=>text(x,'tag barcode',60));
    if(new Set(barCodeList).size!==barCodeList.length)throw fail('INVALID_INPUT','Duplicate tag barcode');
    this.#success(await this.#request('POST','/zk/bind/updateForceByBarCodes',{body:{storeId:this.#scope.storeId,barCodeList},write:true}),CODE.refresh);
    return {accepted:true,tag_count:barCodeList.length,physical_display_verified:false};
  }
  async queryRefreshLogs({start,end,page=0,size=10,tagBarCode,itemBarCode,storeId=this.#scope.storeId}={}){
    if(storeId!==this.#scope.storeId)throw fail('SCOPE_MISMATCH','Log store scope differs from the explicitly configured store');
    start=dateInput(start,'start');end=dateInput(end,'end');if(start>end)throw fail('INVALID_INPUT','Log start must not be after end');
    if(!Number.isInteger(page)||page<0||page>100000||!Number.isInteger(size)||size<1||size>200)throw fail('INVALID_INPUT','Use page 0–100000 and size 1–200');
    const unpad=date=>date.split('-').map(Number).join('-');
    const body={storeId:this.#scope.storeId,createdTime:`${unpad(start)},${unpad(end)}`};
    if(tagBarCode!=null)body.priceTagBarCode=text(tagBarCode,'tagBarCode',60);
    if(itemBarCode!=null)body.itemBarCode=text(itemBarCode,'itemBarCode');
    const data=this.#success(await this.#request('POST','/zk/erp/log/listLog',{body,query:{page,size}}),CODE.logs);
    if(!data||!Array.isArray(data.list)||data.list.some(row=>!row||typeof row!=='object'||Array.isArray(row))||!Number.isSafeInteger(data.totalElements)||data.totalElements<0)throw fail('INVALID_RESPONSE','Vendor refresh-log response is invalid');
    return {page,size,total:data.totalElements,logs:data.list.map(row=>({
      tag_barcode:typeof row.priceTagBarCode==='string'?row.priceTagBarCode:null,item_barcode:typeof row.itemBarCode==='string'?row.itemBarCode:null,
      status:Number.isInteger(row.status)?row.status:null,acknowledged:row.status===2||row.status===14,
      outcome:row.status===2?'successful':row.status===14?'unchanged_successfully':'not_confirmed',
      created_at:typeof row.createdTime==='string'?row.createdTime:null,feedback_at:typeof row.feedbackTime==='string'?row.feedbackTime:null
    })),physical_verification_note:'Only returned status 2 or 14 is treated as a successful tag refresh. Check tag/item identity, request time and intended price before reconciling a particular price change.'};
  }
}
export {ZkongAdapter as ZkongClient};
