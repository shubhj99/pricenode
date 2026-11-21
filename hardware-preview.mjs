import {buildZkongItems} from './zkong.mjs';
import {saleBlock} from './policies.mjs';
import {fail} from './calendar.mjs';

// A payload constructor, deliberately not a network client or execution queue.
export function hardwarePreview(products,input,now=new Date()){
  const scope={};for(const field of ['agencyId','merchantId','storeId']){if(!Number.isSafeInteger(input[field])||input[field]<=0)throw fail(`${field} must be an explicit positive integer`);scope[field]=input[field];}
  if(input.skus!=null&&(!Array.isArray(input.skus)||input.skus.length>200||input.skus.some(x=>typeof x!=='string')))throw fail('Select at most 200 SKU strings');
  const selected=input.skus?.length?[...new Set(input.skus)]:products.map(p=>p.sku);
  if(selected.some(sku=>!products.some(p=>p.sku===sku)))throw fail('Selected SKU not found in this workspace');
  const excluded=[],eligible=[];
  for(const p of products.filter(p=>selected.includes(p.sku))){const reason=saleBlock(p,now)||(!p.stock?'No stock':p.current_paise<=0||p.current_paise>p.mrp_paise?'Invalid saved price corridor':null);if(reason)excluded.push({sku:p.sku,reason});else eligible.push(p);}
  if(!eligible.length)throw fail('No saleable products with valid saved prices in the selection');
  if(eligible.length>200)throw fail('Choose an explicit subset of at most 200 saleable SKUs');
  let itemList;try{itemList=buildZkongItems(eligible,{attrCategory:input.attrCategory,attrName:input.attrName});}catch(e){throw fail(e.message);}
  return {mode:'dry_run',request:{method:'POST',path:'/zk/item/batchImportItem',query:{emptyNeedDelete:0},body:{...scope,unitName:0,timezone:'GMT+05:30',itemList}},excluded,
    warnings:['No credentials supplied, no vendor endpoint contacted, no label refresh requested.','Template names and tenant/store IDs are entered references, not vendor-verified.','Payload uses saved prices only; importing data does not establish a physical label ACK.','Validate currency/templates and store mappings in the Zkong sandbox before any execution.']};
}
