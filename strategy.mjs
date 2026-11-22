import {categories, recommend, saleBlock} from './policies.mjs';
import {calendarParts, seasonalityAt, validDate} from './calendar.mjs';

const DAY = 86400000;
const HOUR = 3600000;
const IST = 5.5 * HOUR;
const fail = message => { throw Object.assign(new Error(message), {status:400}); };
function addPaise(a,b){
  const total=a+b;
  if(!Number.isSafeInteger(total)) fail('Money total exceeds supported precision. Narrow the scenario scope.');
  return total;
}
const integer = (n,min,max) => Number.isSafeInteger(n) && n>=min && n<=max;
export const ruleInputs = {
  expiry_hours:{label:'Hours to expiry',operator:'Ã¢â€°Â¤',max:8760},
  stock_age_days:{label:'Stock age in days',operator:'Ã¢â€°Â¥',max:3650},
  stock_cover_days:{label:'Stock cover in selling days',operator:'Ã¢â€°Â¥',max:3650},
  velocity_pct:{label:'Sales rate as % of target',operator:'Ã¢â€°Â¤',max:1000},
  stock_units:{label:'Units in stock',operator:'Ã¢â€°Â¥',max:1000000},
  season_end_days:{label:'Days until season end',operator:'Ã¢â€°Â¤',max:3650},
  competitor_gap_pct:{label:'Saved price above competitor by %',operator:'Ã¢â€°Â¥',max:1000}
};
export const scenarioDefaults = {floorPct:8,upliftPct:15,minMovePct:2,maxChanges:3,approvalPct:10,highValuePaise:5000000,stepPaise:1,sellingHours:12,openHour:9,days:7,demandPct:100,elasticity:-1.5,salvage:false};
const bounds = {floorPct:[0,200],upliftPct:[0,15],minMovePct:[0,40],maxChanges:[0,50],approvalPct:[0,100],highValuePaise:[0,1e12],stepPaise:[1,100000],sellingHours:[1,24],openHour:[0,23],days:[1,14],demandPct:[0,300]};
function configOf(input) {
  const config={...scenarioDefaults,...input};
  for(const [key,[min,max]] of Object.entries(bounds)) if(!integer(config[key],min,max)) fail(key+' must be a whole number from '+min+' to '+max);
  if(config.openHour+config.sellingHours>24) fail('Selling hours must end by midnight IST.');
  if(!Number.isFinite(config.elasticity)||config.elasticity< -5||config.elasticity> -0.1||typeof config.salvage!=='boolean') fail('Invalid elasticity or salvage setting.');
  return Object.fromEntries(Object.keys(scenarioDefaults).map(key=>[key,config[key]]));
}
function rulesOf(rules) {
  if(!Array.isArray(rules)||rules.length>12) fail('Use up to 12 rules.');
  return rules.map((r,i)=>{
    if(!r||!Object.hasOwn(ruleInputs,r.variable)||!Number.isFinite(r.threshold)||r.threshold<0||r.threshold>ruleInputs[r.variable].max||
      !integer(r.markdown,1,60)||!(r.category==='all'||Object.hasOwn(categories,r.category)))
      fail('Invalid condition, category or markdown in rule '+(i+1));
    return {variable:r.variable,threshold:r.threshold,markdown:r.markdown,category:r.category};
  });
}
function historyOf(rows, selected, known, today, start, pos) {
  if(!Array.isArray(rows)||rows.length>(pos?15500:5000)) fail('History must contain up to 5,000 daily SKU observations.');
  const seen=new Set(),groups=new Map();
  let unknown=0;
  for(const row of rows) {
    if(!row||typeof row.sku!=='string'||!row.sku||row.sku.length>64||!validDate(row.date)||row.date>today||
      !Number.isFinite(row.units)||row.units<0||row.units>1e6||!integer(row.price_paise,1,1e9)||
      (row.cost_paise!=null&&!integer(row.cost_paise,0,1e9))) fail('History needs SKU, store date, nonnegative units and integer price_paise. Optional cost_paise must be integer paise.');
    const key=row.date+' '+row.sku;
    if(seen.has(key)) fail('Duplicate historical date and SKU: '+key);
    seen.add(key);
    if(!known.has(row.sku)){unknown++;continue;}
    if(!selected.has(row.sku)||row.date<start) continue;
    if(!groups.has(row.date)) groups.set(row.date,{units:0,revenue_paise:0,contribution_paise:0,known_cost:true,observed_skus:0});
    const day=groups.get(row.date),revenue=pos?row.revenue_paise:Math.round(row.units*row.price_paise);
    day.units+=row.units;day.revenue_paise=addPaise(day.revenue_paise,revenue);day.observed_skus++;
    if(pos&&row.cogs_paise!=null)day.contribution_paise=addPaise(day.contribution_paise,revenue-row.cogs_paise);
    else if(row.cost_paise==null&&row.units>0)day.known_cost=false;
    else day.contribution_paise=addPaise(day.contribution_paise,revenue-Math.round(row.units*(row.cost_paise??0)));
  }
  return {groups,unknown};
}
function quote(p, original, config, rules, at, updates) {
  if(original.blocked) return {price:p.current_paise,reason:original.reason,status:'Held'};
  const expiry=p.expires_at?(Date.parse(p.expires_at)-at)/HOUR:null;
  const seasonal=original.seasonality.factor;
  const rate=p.velocity*seasonal*config.demandPct/100;
  const values={
    expiry_hours:expiry,stock_age_days:p.received_at?(at-Date.parse(p.received_at))/DAY:null,
    stock_cover_days:rate>0?p.stock/(rate*config.sellingHours):Infinity,
    velocity_pct:p.target_velocity>0?100*rate/p.target_velocity:null,
    stock_units:p.stock,season_end_days:p.season_end_at?(Date.parse(p.season_end_at)-at)/DAY:null,
    competitor_gap_pct:p.competitor_paise?100*(p.current_paise/p.competitor_paise-1):null
  };
  const matches=rules.filter(r=>{
    const value=values[r.variable];
    return (r.category==='all'||r.category===p.category)&&value!=null&&
      (ruleInputs[r.variable].operator==='Ã¢â€°Â¤'?value<=r.threshold:value>=r.threshold);
  });
  const discount=Math.max(0,...matches.map(r=>r.markdown));
  let price=original.price_paise;
  if(original.plan) return {price:original.price_paise,reason:original.reason,status:'Approved plan'};
  if(discount) price=Math.min(price,Math.floor(p.base_paise*(100-discount)/100));
  const downOnly=['perishable','pharma'].includes(p.category);
  const salvage=p.category==='perishable'&&config.salvage&&expiry!=null&&expiry<=24;
  const scenarioFloor=p.category==='pharma'?p.cost_paise:salvage?Math.ceil(p.cost_paise*40/100):Math.ceil(p.cost_paise*(100+config.floorPct)/100);
  const ceiling=Math.min(original.ceiling_paise??Infinity,p.mrp_paise,downOnly?Math.min(p.current_paise,p.base_paise,p.price_ceiling_paise??Infinity):Math.floor(p.base_paise*(100+config.upliftPct)/100),
    p.category==='electronics'&&p.competitor_paise&&p.competitor_paise>=scenarioFloor?p.competitor_paise:Infinity);
  const floor=original.floor_paise===undefined?scenarioFloor:config.salvage?original.floor_paise:Math.max(original.floor_paise,p.cost_paise);
  const min=Math.ceil(Math.max(1,floor)/config.stepPaise)*config.stepPaise,max=Math.floor(ceiling/config.stepPaise)*config.stepPaise;
  if(min>max || (discount>0 && min>p.current_paise)) return {price:p.current_paise,reason:'No ladder price inside allowed floor and ceiling',status:'Held'};
  price=Math.max(min,Math.min(max,Math.floor(price/config.stepPaise)*config.stepPaise));
  const move=100*Math.abs(price-p.current_paise)/p.current_paise;
  if(price===p.current_paise) return {price,reason:'Saved price meets scenario',status:'No change'};
  if(updates>=config.maxChanges||move<config.minMovePct) return {price:p.current_paise,reason:updates>=config.maxChanges?'Daily change limit reached':'Below minimum price movement',status:'Held'};
  const gates=move>=config.approvalPct||p.stock*p.current_paise>=config.highValuePaise||salvage&&price<p.cost_paise;
  const reason=discount?'Matched '+matches.map(r=>ruleInputs[r.variable].label+' '+ruleInputs[r.variable].operator+' '+r.threshold).join(', ')+' Ã‚Â· '+discount+'% maximum markdown before limits':original.reason;
  return {price,reason,status:gates?'Approval threshold met':'Within thresholds'};
}
export function simulateStrategy(products, input, context={}, approvals=[], now=new Date(), observed=false) {
  const config=configOf(input.config), rules=rulesOf(input.rules??[]);
  const category=input.category??'all',sku=input.sku??'';
  if(!(category==='all'||Object.hasOwn(categories,category))||typeof sku!=='string'||sku.length>64) fail('Invalid scenario scope.');
  const scope=products.filter(p=>(category==='all'||p.category===category)&&(!sku||p.sku===sku));
  if(!scope.length) fail('No inventory matches this scope.');
  const today=calendarParts(now).date;
  const midnight=Date.parse(today+'T00:00Z')-IST;
  const dateAt=offset=>calendarParts(new Date(midnight+offset*DAY)).date;
  const history=historyOf(input.history??[],new Set(scope.map(p=>p.sku)),new Set(products.map(p=>p.sku)),today,dateAt(-30),observed);
  const actual=Array.from({length:31},(_,i)=>{
    const date=dateAt(i-30),point=history.groups.get(date);
    return {date,units:point?.units??null,revenue_paise:point?.revenue_paise??null,contribution_paise:point?.known_cost?point.contribution_paise:null,observed_skus:point?.observed_skus??0};
  });
  const counts=new Map();
  for(const r of approvals)counts.set(r.sku,(counts.get(r.sku)??0)+1);
  const current=scope.map(p=>{
    const baseline=recommend(p,now,products,context);
    const candidate=quote(p,baseline,config,rules,now,counts.get(p.sku)??0);
    return {sku:p.sku,name:p.name,stock:p.stock,saved:p.current_paise,baseline:baseline.price_paise,...candidate};
  });
  function project(useRules) {
    let inventory=products.map(p=>({...p}));
    const ids=new Set(scope.map(p=>p.sku));
    const series=[];
    const simulatedUpdates=new Map();
    for(let day=1;day<=config.days;day++){
      const date=dateAt(day),at=new Date(midnight+day*DAY+config.openHour*HOUR);
      const totals={date,units:0,revenue_paise:0,contribution_paise:0,remaining_units:0,expired_units:0,changes:0};
      const weights=Array.from({length:config.sellingHours},(_,h)=>seasonalityAt(context.profile,new Date(+at+h*HOUR)).factor);
      const prefix=context.policy09&&context.profile?.enabled?[0]:null;
      if(prefix)for(let m=0;m<config.sellingHours*60;m++)
        prefix.push(prefix[m]+seasonalityAt(context.profile,new Date(+at+m*60000)).factor);
      const exactHours=expiry=>{
        const duration=Math.max(0,Math.min(config.sellingHours,expiry));
        if(!prefix)return duration;
        const span=duration*60,i=Math.floor(span),fraction=span-i;
        return (prefix[i]+(fraction?(prefix[i+1]-prefix[i])*fraction:0))/60;
      };
      inventory=inventory.map(p=>{
        if(!ids.has(p.sku)) return p;
        const live=recommend(p,at,inventory,context.policy09?{...context,updates:simulatedUpdates}:context);
        const result=useRules?quote(p,live,config,rules,at,0):{price:live.price_paise??p.current_paise};
        const price=result.price;
        const saleable={...p,current_paise:price};
        let units=0;
        if(p.stock>0&&price>0&&!p.lot_hold&&!saleBlock(saleable,at)){
          const expiry=p.expires_at?(Date.parse(p.expires_at)-at)/HOUR:Infinity;
          const weightedHours=context.policy09?exactHours(expiry):weights.reduce((sum,w,h)=>sum+w*Math.max(0,Math.min(1,expiry-h)),0);
          units=Math.min(p.stock,weightedHours*p.velocity*config.demandPct/100*Math.pow(price/p.base_paise,config.elasticity));
        }
        const stock=p.stock-units,revenue=Math.round(units*price);
        totals.units+=units;totals.revenue_paise=addPaise(totals.revenue_paise,revenue);
        totals.contribution_paise=addPaise(totals.contribution_paise,revenue-Math.round(units*p.cost_paise));
        const expired=p.expires_at&&Date.parse(p.expires_at)<=+at+config.sellingHours*HOUR;
        totals.remaining_units+=expired?0:stock;totals.expired_units+=expired?stock:0;
        if(price!==p.current_paise){totals.changes++;simulatedUpdates.set(p.sku,{count:0,last:at.toISOString()});}
        return {...saleable,stock:expired?0:stock};
      });
      series.push(totals);
    }
    return series;
  }
  return {today,as_of:now.toISOString(),scope_count:scope.length,history_source:observed?'observed_pos':input.history_source==='synthetic'?'synthetic':'uploaded',unknown_history_rows:history.unknown,config,rules,actual,current,baseline:project(false),scenario:project(true)};
}
