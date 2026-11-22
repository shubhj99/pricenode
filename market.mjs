import https from 'node:https';
import dns from 'node:dns';
import {BlockList} from 'node:net';
import {createBrotliDecompress,createGunzip,createInflate} from 'node:zlib';
import {recommend,saleBlock} from './policies.mjs';

const sources=[
  {host:'bbnow.bigbasket.com',name:'BB Now',channel:'Quick commerce',path:/^\/pd\/\d+\/[\w-]+\/?$/},
  {host:'www.bigbasket.com',name:'bigbasket',channel:'Ecommerce',path:/^\/pd\/\d+\/[\w-]+\/?$/},
  {host:'www.ikea.com',name:'IKEA India',channel:'Ecommerce',path:/^\/in\/en\/p\/[\w-]+-\d{8}\/?$/}
];
const issue=(message,status=422,code)=>Object.assign(new Error(message),{status,code});
export const adviceLifetimeMs=15*60*1000;

function retailerStatus(status,description){
  if(status===403)return issue('Retailer denied access (HTTP 403). No offer was collected.',502,'MARKET_BLOCKED');
  return issue(description+' (HTTP '+status+'). No offer was collected.',502,'MARKET_HTTP');
}
export function marketUrl(input){
  if(typeof input!=='string'||input.length>500)throw issue('Enter a supported retailer product URL.',400);
  let url;
  try{url=new URL(input);}catch{throw issue('Enter a complete HTTPS product URL.',400);}
  const source=sources.find(s=>s.host===url.hostname);
  if(!source||url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||!source.path.test(url.pathname))
    throw issue('Use a supported retailer product link with no query string, login or fragment.',400);
  if(!url.pathname.endsWith('/'))url.pathname+='/';
  return url;
}

const restricted=new BlockList();
for(const [address,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])
  restricted.addSubnet(address,bits,'ipv4');
function publicLookup(host,opts,callback){
  dns.lookup(host,{family:4,all:true},(error,addresses)=>{
    if(error)return callback(error);
    const address=addresses.find(a=>!restricted.check(a.address,'ipv4'));
    if(!address)return callback(issue('Retailer has no public network address.',502));
    if(opts.all)callback(null,[address]);else callback(null,address.address,address.family);
  });
}
async function readPage(url,limit){
  return new Promise((resolve,reject)=>{
    const req=https.get(url,{agent:false,family:4,lookup:publicLookup,signal:AbortSignal.timeout(12000),
      headers:{'User-Agent':'PriceNode/0.8 (retail price comparison)','Accept-Encoding':'gzip, br, deflate','Accept':'text/html,text/plain','Cache-Control':'no-cache'}},async res=>{
      if(res.statusCode!==200){res.destroy();resolve({status:res.statusCode});return;}
      const encoding=res.headers['content-encoding'];
      const decoder=encoding==='br'?createBrotliDecompress():encoding==='gzip'?createGunzip():encoding==='deflate'?createInflate():null;
      const stream=decoder?res.pipe(decoder):res;
      if(decoder)res.on('error',e=>decoder.destroy(e));
      try{
        const chunks=[];let size=0;
        for await(const chunk of stream){
          size+=chunk.length;
          if(size>limit)throw issue('Retailer response exceeds the scan size limit.',422,'MARKET_PARSE');
          chunks.push(chunk);
        }
        resolve({status:200,text:Buffer.concat(chunks).toString('utf8'),age:Number(res.headers.age||0)});
      }catch(e){reject(e.status?e:issue('Retailer connection was interrupted.',502,'MARKET_NETWORK'));}finally{res.destroy();}
    });
    req.on('error',()=>reject(issue('Retailer connection failed or timed out. Try again later.',502,'MARKET_NETWORK')));
  });
}

export function robotsAllowed(text,url){
  const groups=[];let group,hasRules=false;
  for(const line of text.split(/\r?\n/)){
    const pair=line.split('#')[0].match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if(!pair)continue;
    const [,key,value]=pair;
    if(key.toLowerCase()==='user-agent'){
      if(!group||hasRules){group={agents:[],rules:[]};groups.push(group);hasRules=false;}
      group.agents.push(value.toLowerCase());
    }else if(group&&['allow','disallow'].includes(key.toLowerCase())){
      hasRules=true;if(value)group.rules.push({path:value,allow:key.toLowerCase()==='allow'});
    }
  }
  const specific=groups.filter(g=>g.agents.includes('pricenode'));
  const relevant=specific.length?specific:groups.filter(g=>g.agents.includes('*'));
  let best=-1,allow=true;
  for(const rule of relevant.flatMap(g=>g.rules)){
    const end=rule.path.endsWith('$'),parts=(end?rule.path.slice(0,-1):rule.path).split('*');
    const pattern=parts.map(p=>p.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&')).join('.*');
    const length=parts.join('').length;
    if(new RegExp('^'+pattern+(end?'$':'')).test(url.pathname)&&(length>best||length===best&&rule.allow)){
      best=length;allow=rule.allow;
    }
  }
  return allow;
}
const robotsCache=new Map();
export async function retailerPage(url,read=readPage,rulesCache=robotsCache){
  let rules=rulesCache.get(url.host);
  if(!rules||rules.expires<=Date.now()){
    const response=await read(new URL('/robots.txt',url),512000);
    if(![200,404,410].includes(response.status))throw retailerStatus(response.status,'Retailer crawl instructions unavailable');
    rules={text:response.text||'',expires:Date.now()+3600000};rulesCache.set(url.host,rules);
  }
  if(!robotsAllowed(rules.text,url))throw issue('Retailer crawl rules exclude this product URL.',422,'MARKET_CRAWL');
  const response=await read(url,3*1024*1024);
  if(response.status!==200)throw retailerStatus(response.status,'Retailer product page unavailable');
  if(response.age>900)throw issue('Retailer returned a cached page older than 15 minutes.',422,'MARKET_STALE');
  return response.text;
}
function money(value){
  const parts=String(value).match(/^(\d{1,8})(?:\.(\d{1,2}))?$/);
  const n=parts?Number(parts[1])*100+Number((parts[2]||'').padEnd(2,'0')):0;
  if(n<=0||n>1000000000)throw issue('Retailer did not publish a valid INR selling price.');
  return n;
}
export function parseOffer(input,text){
  const url=marketUrl(input);
  if(url.hostname.endsWith('.bigbasket.com')){
    const payload=text.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    let data;try{data=JSON.parse(payload?.[1]);}catch{throw issue('Retailer returned no public product data.');}
    const rows=data?.props?.pageProps?.productDetails?.children;
    const matches=Array.isArray(rows)?rows.filter(p=>String(p.id)===url.pathname.split('/')[2]&&p.absolute_url===url.pathname):[];
    if(matches.length!==1)throw issue('Product identifier or pack could not be verified.');
    const p=matches[0],a=p.availability;
    if(a?.button!=='Add'||a.not_for_sale!==false||a.display_sp!==true)throw issue('This pack has no verified available selling price.');
    const title=[p.brand?.name,p.desc,p.w,p.pack_desc].filter(Boolean).join(' ');
    if(!p.desc||!p.w||!p.brand?.name)throw issue('Retailer did not identify this pack.');
    return {title,price_paise:money(p.pricing?.discount?.prim_price?.sp)};
  }
  const matches=[];
  for(const script of text.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
    let data;try{data=JSON.parse(script[1]);}catch{continue;}
    const rows=Array.isArray(data)?data:data?.['@graph']||[data];
    if(Array.isArray(rows))for(const p of rows){
      if(p?.['@type']==='Product'&&String(p.sku).replaceAll('.','')===url.pathname.match(/(\d{8})\/$/)[1])matches.push(p);
    }
  }
  if(matches.length!==1)throw issue('Retailer did not identify one exact product variant.');
  const p=matches[0],offers=Array.isArray(p.offers)?p.offers:[p.offers],o=offers[0];
  if(offers.length!==1||o?.['@type']!=='Offer'||o.priceCurrency!=='INR'||!/^https?:\/\/schema\.org\/InStock$/.test(o.availability)||o.url!==url.href
    ||(o.priceValidUntil&&Date.parse(o.priceValidUntil)<Date.now())||typeof p.name!=='string')
    throw issue('A single, current, in-stock INR offer for this exact variant is required.');
  return {title:[p.brand?.name,p.name].filter(Boolean).join(' '),price_paise:money(o.price)};
}

function identity(name){
  return name.toLowerCase().normalize('NFKC').replace(/\(\d+(?:\.\d+)?\s*(?:oz|")\)/g,'')
    .replace(/(\d)\s+(g|kg|ml|cl|l)\b/g,'$1$2').match(/[\p{L}\p{N}]+/gu)?.sort().join(' ');
}
function advice(p,observed,products,context){
  const q=recommend(p,new Date(),products,context);
  const hold=saleBlock(p)|| (q.blocked?q.reason:null);
  if(hold)return {recommended_paise:null,reason:hold};
  if(q.plan)return {recommended_paise:q.price_paise,reason:'Approved calendar plan takes priority over the market price.'};
  if(context.policy09){
    if(observed<q.floor_paise)return {recommended_paise:q.price_paise,reason:'Offer is below the active guardrail floor.'};
    if(q.price_paise===p.current_paise&&/cooldown|budget/.test(q.reason))return {recommended_paise:q.price_paise,reason:q.reason};
    return {recommended_paise:Math.min(q.price_paise,observed),reason:'Observed offer compared within current guardrails.'};
  }
  if(q.price_paise<=observed)return {recommended_paise:q.price_paise,reason:'The store policy price is already at or below the public offer.'};
  const floor=p.category==='pharma'?p.cost_paise:Math.ceil(p.cost_paise*108/10000)*100;
  if(observed<floor)return {recommended_paise:q.price_paise,reason:'Competitor price is below the margin floor. Retain the policy recommendation.'};
  return {recommended_paise:observed,reason:'Matched the lower public offer within store policy.'};
}
export function createMarket(db,all,planningContext,fetchPage=retailerPage){
  db.exec('CREATE TABLE IF NOT EXISTS market_observations (id INTEGER PRIMARY KEY, sku TEXT NOT NULL REFERENCES products(sku), url TEXT NOT NULL, retailer TEXT NOT NULL, channel TEXT NOT NULL, title TEXT NOT NULL, price_paise INTEGER NOT NULL, observed_at TEXT NOT NULL, invalidated INTEGER NOT NULL DEFAULT 0); CREATE INDEX IF NOT EXISTS market_sku_url ON market_observations(sku,url,id DESC)');
  const inFlight=new Set(),lastRequest=new Map();
  function view(row,products,context){
    const p=products.find(p=>p.sku===row.sku);
    const expiry=Date.parse(row.observed_at)+adviceLifetimeMs;
    const unavailable=(advice_state,reason)=>({advice_state,reason,recommended_paise:null});
    let result;
    if(row.invalidated)result=unavailable('invalidated','Superseded or unavailable. Scan again for current advice.');
    else if(!Number.isFinite(expiry)||Date.now()>=expiry)result=unavailable('expired','Observation expired. Scan again for current advice.');
    else if(!p||identity(p.name)!==identity(row.title))result=unavailable('changed','Store product details changed. Scan again to match the current item.');
    else{
      const quote=advice(p,row.price_paise,products,context);
      result={...quote,advice_state:quote.recommended_paise===null?'held':'current'};
    }
    return {...row,...result,expires_at:Number.isFinite(expiry)?new Date(expiry).toISOString():null};
  }
  return {
    state(){
      const products=all(),context=planningContext();
      return {sources:sources.map(({host,name,channel})=>({host,name,channel})),observations:db.prepare('SELECT * FROM market_observations ORDER BY id DESC LIMIT 50').all().map(row=>view(row,products,context))};
    },
    async scan(input){
      if(typeof input.sku!=='string'||input.confirmed!==true)throw issue('Choose a store SKU and confirm the exact product, pack and variant.',400);
      const url=marketUrl(input.url),source=sources.find(s=>s.host===url.host);
      const p=all().find(p=>p.sku===input.sku);
      if(!p)throw issue('Store SKU not found.',404);
      const previous=db.prepare('SELECT * FROM market_observations WHERE sku=? AND url=? ORDER BY id DESC LIMIT 1').get(p.sku,url.href);
      if(previous&&!previous.invalidated&&Date.now()-Date.parse(previous.observed_at)<60000&&identity(p.name)===identity(previous.title))
        return {observation:view(previous,all(),planningContext())};
      if(inFlight.has(url.host)||Date.now()-(lastRequest.get(url.host)||0)<3000)throw issue('Wait a few seconds before another scan on this retailer.',429);
      inFlight.add(url.host);lastRequest.set(url.host,Date.now());
      try{
        const text=await fetchPage(url);
        let offer;
        try{offer=parseOffer(url.href,text);}catch(error){throw issue(error.message,422,'MARKET_PARSE');}
        if(identity(p.name)!==identity(offer.title))throw issue('Retailer item does not exactly match the SKU name, variant and pack. Retailer listed '+offer.title.slice(0,180)+'.',422,'MARKET_MATCH');
        const observed=new Date().toISOString();
        db.exec('BEGIN IMMEDIATE');
        try{
          db.prepare('UPDATE market_observations SET invalidated=1 WHERE sku=? AND url=? AND invalidated=0').run(p.sku,url.href);
          const id=db.prepare('INSERT INTO market_observations (sku,url,retailer,channel,title,price_paise,observed_at) VALUES (?,?,?,?,?,?,?)').run(p.sku,url.href,source.name,source.channel,offer.title,offer.price_paise,observed).lastInsertRowid;
          const observation=view(db.prepare('SELECT * FROM market_observations WHERE id=?').get(id),all(),planningContext());
          db.exec('COMMIT');return {observation};
        }catch(e){db.exec('ROLLBACK');throw e;}
      }catch(e){
        if(previous)db.prepare('UPDATE market_observations SET invalidated=1 WHERE id=?').run(previous.id);
        throw e;
      }finally{inFlight.delete(url.host);}
    }
  };
}
