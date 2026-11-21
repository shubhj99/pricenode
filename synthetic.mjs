import {demoProducts} from './policies.mjs';

const DAY=86400000;
const CATEGORIES=['perishable','apparel','electronics','pharma','general'];
const WEEK=[0.85,0.9,0.95,1,1.05,1.2,1.05]; // Monday first; average factor = 1.
const EPS={perishable:-1.8,apparel:-1.6,electronics:-1.2,pharma:-0.8,general:-1.3};
const iso=t=>new Date(t).toISOString().slice(0,10);
const weekday=t=>(new Date(t).getUTCDay()+6)%7;
const add=(a,key,value)=>{const total=(a[key]||0)+value;if(!Number.isSafeInteger(total))throw new RangeError(`Synthetic ${key} total exceeds safe integer precision; reduce scenario size`);a[key]=total;};

function generator(seed){
  let state=seed>>>0;
  return ()=>{state=(state+0x6D2B79F5)>>>0;let x=state;x=Math.imul(x^(x>>>15),x|1);x^=x+Math.imul(x^(x>>>7),x|61);return ((x^(x>>>14))>>>0)/4294967296;};
}
function gaussian(random){return Math.sqrt(-2*Math.log(Math.max(Number.EPSILON,random())))*Math.cos(2*Math.PI*random());}
function poisson(mean,random){
  if(mean===0)return 0;
  // Summed independent Poisson draws retain the exact Poisson distribution.
  // Chunking avoids underflow for high daily means.
  let total=0;
  while(mean>0){const chunk=Math.min(mean,25),threshold=Math.exp(-chunk);let product=1,k=0;do{k++;product*=random();}while(product>threshold);total+=k-1;mean-=chunk;}
  return total;
}
function validateProduct(p){
  if(!p||typeof p!=='object'||typeof p.sku!=='string'||!p.sku.trim()||p.sku.length>64)throw new TypeError('Each product needs a nonblank SKU of up to 64 characters');
  if(!CATEGORIES.includes(p.category))throw new TypeError(`Unsupported category for ${p.sku}`);
  for(const key of ['base_paise','cost_paise','mrp_paise'])if(!Number.isSafeInteger(p[key])||p[key]<0||p[key]>1000000000)throw new TypeError(`${p.sku}: ${key} must be nonnegative integer paise (maximum 1 billion)`);
  if(p.base_paise<=0||p.mrp_paise<=0||p.base_paise>p.mrp_paise||p.cost_paise>p.mrp_paise)throw new RangeError(`${p.sku}: invalid base/cost/MRP corridor`);
  if(!Number.isFinite(p.velocity)||p.velocity<0||p.velocity>100)throw new RangeError(`${p.sku}: hourly velocity must be 0–100 for this bounded simulator`);
  if(!Number.isFinite(p.stock)||p.stock<0||p.stock>1000000)throw new RangeError(`${p.sku}: stock must be 0–1,000,000`);
  if(p.price_ceiling_paise!=null&&(!Number.isSafeInteger(p.price_ceiling_paise)||p.price_ceiling_paise<=0))throw new RangeError(`${p.sku}: price ceiling must be positive integer paise`);
  if(p.category==='pharma'&&p.price_ceiling_paise!=null&&p.price_ceiling_paise<p.cost_paise)throw new RangeError(`${p.sku}: pharma ceiling is below unit cost`);
}
function metric(pairs){
  let absolute=0,actual=0;for(const [a,f]of pairs){absolute+=Math.abs(a-f);actual+=a;}
  return {n:pairs.length,mae:pairs.length?absolute/pairs.length:null,wape:actual?absolute/actual:null,actual_units:actual};
}

/** Pure scenario generation. No database, clock, filesystem or network access. */
export function generateSynthetic({seed=42,days=90,startDate='2026-08-01',products=[]}={}){
  if(!Number.isInteger(seed)||seed<0||seed>0xFFFFFFFF)throw new RangeError('seed must be a uint32 integer');
  if(!Number.isInteger(days)||days<28||days>180)throw new RangeError('days must be an integer from 28 to 180');
  if(typeof startDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(startDate))throw new TypeError('startDate must be YYYY-MM-DD');
  const start=Date.parse(startDate+'T00:00:00Z');
  if(!Number.isFinite(start)||iso(start)!==startDate||startDate<'2000-01-01'||startDate>'2099-12-31')throw new RangeError('startDate must be a valid calendar date in 2000–2099');
  if(!Array.isArray(products)||products.length>500)throw new RangeError('products must be an array with at most 500 rows');
  const supplied=products.length>0;
  const catalog=supplied?structuredClone(products):['perishable','apparel','electronics','pharma'].flatMap(category=>demoProducts(category,new Date(start)));
  catalog.forEach(validateProduct);
  if(new Set(catalog.map(p=>p.sku)).size!==catalog.length)throw new RangeError('Duplicate product SKUs');
  const random=generator(seed),observations=[],inventory=new Map(catalog.map(p=>[p.sku,Math.floor(p.stock)]));
  const firstObserved=new Map();
  const annualPhases={perishable:0,apparel:0.2,electronics:0.1,pharma:0.8,general:0};
  for(let d=0;d<days;d++){
    const timestamp=start+d*DAY,date=iso(timestamp),dow=weekday(timestamp);
    const yearStart=Date.UTC(new Date(timestamp).getUTCFullYear(),0,1),dayOfYear=(timestamp-yearStart)/DAY;
    for(const p of catalog){
      const opening=inventory.get(p.sku),baseDaily=p.sale_status&&p.sale_status!=='saleable'?0:p.velocity*24;
      const annual=1+0.15*Math.cos(2*Math.PI*(dayOfYear/365.25-annualPhases[p.category]));
      const seasonality=WEEK[dow]*annual;
      // The synthetic ledger is a replenished product-line scenario. A fresh lot
      // is assumed at replenishment; it does not replay the catalog's single lot expiry.
      const targetStock=Math.max(Math.floor(p.stock),Math.ceil(baseDaily*3));
      const replenishment=p.stock>0&&baseDaily>0&&d%3===0&&random()>0.15?Math.max(0,targetStock-opening):0;
      const available=opening+replenishment;
      const priceMultiplier=[0.9,0.95,1,1.05][Math.floor(random()*4)];
      const priceCap=p.category==='pharma'?Math.min(p.base_paise,p.price_ceiling_paise??p.mrp_paise):p.mrp_paise;
      const price=Math.min(priceCap,Math.max(p.cost_paise,Math.round(p.base_paise*priceMultiplier)));
      const shock=Math.exp(gaussian(random)*0.25-0.25**2/2)*(random()<0.05?1.7:1);
      const expected=baseDaily*seasonality*Math.pow(price/p.base_paise,EPS[p.category])*shock;
      const latent=poisson(expected,random),units=Math.min(available,latent),closing=available-units;
      inventory.set(p.sku,closing);
      const row={date,sku:p.sku,category:p.category,units,price_paise:price,cost_paise:p.cost_paise,revenue_paise:units*price,
        contribution_paise:units*(price-p.cost_paise),seasonality_factor:seasonality,stockout:latent>available,
        opening_stock:opening,replenishment_units:replenishment,closing_stock:closing,latent_demand_units:latent,synthetic:true};
      if(!firstObserved.has(p.sku))firstObserved.set(p.sku,[]);firstObserved.get(p.sku).push(row);observations.push(row);
    }
  }
  const byCategory={};
  for(const p of catalog)byCategory[p.category]??={sku_count:0,units:0,revenue_paise:0,contribution_paise:0,stockout_days:0};
  for(const p of catalog)byCategory[p.category].sku_count++;
  for(const row of observations){const c=byCategory[row.category];add(c,'units',row.units);add(c,'revenue_paise',row.revenue_paise);add(c,'contribution_paise',row.contribution_paise);add(c,'stockout_days',Number(row.stockout));}
  const cutoff=days-14,trainingEnd=iso(start+(cutoff-1)*DAY),testStart=iso(start+cutoff*DAY),predictions=[],naivePairs=[],dowPairs=[];
  for(const p of catalog){
    const history=firstObserved.get(p.sku),train=history.slice(0,cutoff);
    const mean=train.reduce((s,r)=>s+r.units,0)/train.length;
    const sums=Array(7).fill(0),counts=Array(7).fill(0);
    for(const r of train){const w=weekday(Date.parse(r.date+'T00:00:00Z'));sums[w]+=r.units;counts[w]++;}
    // Three pseudo-observations at the training mean shrink sparse day estimates.
    // No generating coefficients, heldout outcomes or latent demand enter forecasts.
    const weekdayMeans=sums.map((total,w)=>(total+3*mean)/(counts[w]+3));
    const frozenLastWeek=train.slice(-7);
    for(let t=cutoff;t<days;t++){
      const actual=history[t],w=weekday(Date.parse(actual.date+'T00:00:00Z'));
      const reference=frozenLastWeek.find(r=>weekday(Date.parse(r.date+'T00:00:00Z'))===w);
      const naive=reference.units,dowEstimate=weekdayMeans[w];
      naivePairs.push([actual.units,naive]);dowPairs.push([actual.units,dowEstimate]);
      predictions.push({date:actual.date,sku:p.sku,actual_units:actual.units,seasonal_naive_units:naive,estimated_dow_units:dowEstimate});
    }
  }
  const totals={units:0,revenue_paise:0,contribution_paise:0,stockout_days:0};
  for(const c of Object.values(byCategory))for(const key of Object.keys(totals))add(totals,key,c[key]);
  return {
    provenance:{synthetic:true,seed,days,start_date:startDate,end_date:iso(start+(days-1)*DAY),generator_version:'synthetic-retail-1',
      product_source:supplied?'caller-supplied product inputs':'fixed-anchor category demo catalog',
      grain:'one synthetic product-line observation per SKU per UTC date',
      assumptions:['No real transactions or measured business gains.','Poisson demand with lognormal noise, occasional demand shocks, assumed price elasticity and annual/weekday factors.',
        'Stock availability censors sales; replenishment assumes fresh lots, not a single-batch expiry replay.','Taxes, returns, wastage and operating expenses are not modeled.','Initial stock is floored to discrete selling units. Zero-opening-stock catalog lines remain unavailable.','Quarantined and recalled catalog lines generate no sales.']},
    products:catalog,observations,
    summary:{sku_count:catalog.length,observation_count:observations.length,...totals,by_category:byCategory},
    validation:{synthetic:true,method:'fixed-origin chronological 14-day holdout',training_days:cutoff,training_end:trainingEnd,test_start:testStart,
      test_end:iso(start+(days-1)*DAY),leakage_guard:'Both models are frozen at training end; no heldout sales, latent demand or generating seasonal coefficients enter predictions.',
      metrics:{seasonal_naive:metric(naivePairs),estimated_dow:metric(dowPairs)},predictions,
      limitations:['Forecasts target observed, stock-censored units; not unconstrained demand.','This single holdout is not rolling-origin cross-validation.','Synthetic accuracy does not validate real-store demand or pricing uplift.']}
  };
}
