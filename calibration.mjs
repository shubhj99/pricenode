import {fitCountDemand} from './count-demand.mjs';
import {seasonalityAt,calendarParts} from './calendar.mjs';
import {corridor} from './pricing09.mjs';
import {contributionPrice,targetPrice} from './target-price.mjs';
import {recommend,categoryOf} from './policies.mjs';
const invalid=m=>{throw Object.assign(new Error(m),{status:400});};
function validatedHistory(rows){
 if(!Array.isArray(rows)||rows.length<70||rows.length>1000)invalid('Supply 70–1000 daily observations for one SKU.');
 const seen=new Set();let sku;
 const data=rows.map(r=>{
  if(!r||typeof r.sku!=='string'||!r.sku||r.sku.length>64||!/^\d{4}-\d\d-\d\d$/.test(r.date)||!Number.isFinite(Date.parse(r.date+'T00:00Z'))||new Date(r.date+'T00:00Z').toISOString().slice(0,10)!==r.date)invalid('Each row needs SKU and a valid YYYY-MM-DD store date.');
  sku??=r.sku;if(sku!==r.sku||seen.has(r.date))invalid('Use one SKU and one observation per date.');seen.add(r.date);
  if(!Number.isSafeInteger(r.price_paise)||r.price_paise<1||r.price_paise>1e9||!Number.isFinite(r.units)||r.units<0||r.units>1e6||!Number.isFinite(r.exposure_hours)||r.exposure_hours<=0||r.exposure_hours>24||typeof r.stockout!=='boolean'||typeof r.promotion!=='boolean')invalid('Rows need integer price_paise, nonnegative units, exposure_hours (0–24], stockout and promotion booleans.');
  return {...r,w:new Date(r.date+'T00:00Z').getUTCDay()};
 }).sort((a,b)=>a.date.localeCompare(b.date));
 return data;
}
export function calibrate(rows){
 const data=validatedHistory(rows),sku=data[0].sku;
 const clean=data.filter(r=>!r.stockout&&!r.promotion);
 if(clean.some(r=>r.units===0))invalid('This log-demand estimator cannot fit zero-sale days. Use a count-demand model; do not delete those days to force a fit.');
 if(clean.length<70)invalid('Need at least 70 non-stockout, non-promotion observations.');
 const train=clean.slice(0,-14),test=clean.slice(-14),groups=Array.from({length:7},(_,w)=>train.filter(r=>r.w===w));
 if(groups.some(g=>g.length<5))invalid('Need at least five training observations per weekday.');
 const mean=(g,fn)=>g.reduce((s,r)=>s+fn(r),0)/g.length;
 const x=r=>Math.log(r.price_paise),y=r=>Math.log(r.units/r.exposure_hours);
 const mx=groups.map(g=>mean(g,x)),my=groups.map(g=>mean(g,y));
 const sxx=train.reduce((s,r)=>s+(x(r)-mx[r.w])**2,0);
 if(sxx/train.length<0.0004)invalid('Insufficient within-weekday price variation to estimate elasticity.');
 const epsilon=train.reduce((s,r)=>s+(x(r)-mx[r.w])*(y(r)-my[r.w]),0)/sxx;
 const residual=r=>y(r)-my[r.w]-epsilon*(x(r)-mx[r.w]);
 const se=Math.sqrt(train.length/(train.length-8)*train.reduce((s,r)=>s+(x(r)-mx[r.w])**2*residual(r)**2,0)/sxx**2);
 const smear=mean(train,r=>Math.exp(residual(r)));
 const predict=(price,w)=>Math.exp(my[w]+epsilon*(Math.log(price)-mx[w]))*smear;
 const absolute=test.reduce((s,r)=>s+Math.abs(r.units-predict(r.price_paise,r.w)*r.exposure_hours),0);
 const total=test.reduce((s,r)=>s+r.units,0);
 const supported=epsilon>=-5&&epsilon<=-0.1&&epsilon+1.96*se<0;
 return {sku,elasticity:epsilon,standard_error:se,interval_95_approx:[epsilon-1.96*se,epsilon+1.96*se],supported,training_rows:train.length,holdout_rows:14,excluded_rows:data.length-clean.length,holdout_wape:absolute/total,training_end:train.at(-1).date,min_price_paise:Math.min(...train.map(r=>r.price_paise)),max_price_paise:Math.max(...train.map(r=>r.price_paise)),weekday_log_rate:my.map((v,w)=>v-epsilon*mx[w]),smearing:smear,method:'weekday fixed-effects log-demand OLS; observational association, not causal elasticity',warnings:['Positive-sale, non-promotional, in-stock days only; excluded stockouts may bias estimates.','Approximate HC1 interval does not account for serial correlation, trends or omitted demand shocks.','Holdout is chronological; accuracy does not establish a causal price response.']};
}
export function calibratedQuote(rows,product,input,context={},now=new Date()){
 if(context.policy09)return pilotQuote(rows,product,input,context,now);
 const model=calibrate(rows);if(model.sku!==product.sku)invalid('History SKU must match inventory SKU.');
 if(!model.supported)invalid('Elasticity is unsupported or uncertain; no price solution generated.');
 const policy=recommend(product,now,[product],context);if(policy.blocked)invalid(policy.reason);
 if(context.plans?.length)invalid('Remove approved plans from this scenario before solving a calibrated price.');
 const {target_units:target,horizon_hours:hours}=input;
 if(!Number.isFinite(target)||target<=0||target>product.stock||!Number.isFinite(hours)||hours<=0||hours>24)invalid('Target must be within available stock; horizon must be >0 and at most 24 hours.');
 if(product.expires_at&&Date.parse(product.expires_at)<now.getTime()+hours*3600000)invalid('Target horizon extends past expiry.');
 const category=categoryOf(product),lower=category==='pharma'?product.cost_paise:Math.ceil(product.cost_paise*108/100);
 const upper=Math.min(product.mrp_paise,category==='pharma'?Math.min(product.base_paise,product.current_paise,product.price_ceiling_paise):category==='perishable'?Math.min(product.base_paise,product.current_paise):Math.floor(product.base_paise*115/100),category==='electronics'&&product.competitor_paise||Infinity);
 const min=Math.max(1,lower,model.min_price_paise),max=Math.min(upper,model.max_price_paise);
 if(min>max)invalid('No permitted corridor inside historically observed prices.');
 const weekday=new Date(now.getTime()+330*60000).getUTCDay();
 const baseline=Math.exp(model.weekday_log_rate[weekday]+model.elasticity*Math.log(product.base_paise))*model.smearing;
 return {model,solution:targetPrice({basePaise:product.base_paise,baselinePerHour:baseline,seasonality:1,elasticity:model.elasticity,targetUnits:target,horizonHours:hours,minPaise:min,maxPaise:max}),assumptions:'Constant current-weekday hourly rate over the horizon; no added calendar multipliers, stock replenishment or causal identification.',execution:'Preview only. Review and enter a calendar plan separately; no saved price or device changes.'};
}

export function integrateDemand(now,hours,rateAt){
 const end=+now+hours*3600000;
 let units=0;
 for(let start=+now;start<end;){
  const next=Math.min(end,(Math.floor(start/60000)+1)*60000);
  units+=rateAt(new Date(start))*(next-start)/3600000;
  start=next;
 }
 return units;
}
function pilotQuote(rows,product,input,context,now){
 const model=fitCountDemand(validatedHistory(rows),{category:product.category,halfLife:input.half_life_days??60});
 if(model.sku!==product.sku)invalid('History SKU must match inventory SKU.');
 const {target_units:target,horizon_hours:hours,mode='sell_through'}=input;
 if(!['sell_through','contribution'].includes(mode)||!Number.isFinite(hours)||hours<=0||hours>24||
   mode==='sell_through'&&(!Number.isFinite(target)||target<=0||target>product.stock))invalid('Choose a valid target and a horizon up to 24 hours.');
 const policy=recommend(product,now,[product],context);
 if(policy.blocked||policy.plan)invalid(policy.reason);
 if(product.expires_at&&Date.parse(product.expires_at)<+now+hours*3600000)invalid('Horizon extends past expiry.');
 const bounds=corridor(product,now,context.policy09);
 const min=Math.max(1,bounds.floor_paise,model.min_price_paise),max=Math.min(bounds.ceiling_paise,model.max_price_paise);
 const options={basePaise:product.base_paise,elasticity:model.elasticity,minPaise:min,maxPaise:max};
 let solution=null;
 if(model.supported&&model.beats_baseline&&min<=max){
   const normalUnits=integrateDemand(now,hours,at=>model.weekday_rates[calendarParts(at).weekday]*
     seasonalityAt(context.profile,at).factor*Math.pow(product.base_paise/model.reference_price_paise,model.elasticity));
   if(normalUnits>0){
     if(mode==='sell_through')solution=targetPrice({...options,baselinePerHour:normalUnits/hours,seasonality:1,targetUnits:target,horizonHours:hours});
     else solution=contributionPrice({...options,normalUnits,stock:product.stock,costPaise:product.cost_paise,
       expiryLoss:!!product.expires_at&&Date.parse(product.expires_at)<=+now+hours*3600000});
   }
 }
 return {model,solution,corridor:bounds,assumptions:'Exact minute-boundary IST integration of the forecast and configured calendar factors. No replenishment.',
  execution:'Observational preview. Automatic adoption is disabled.'};
}
