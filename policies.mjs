import {pilotVersion,corridor,rule09} from './pricing09.mjs';
import {recommend as coreRecommend, sectorSamples} from './engine.mjs';
import {seasonalityAt,selectPlan} from './calendar.mjs';

export const policyVersion = 'sector-calendar-2';
export const categories = {
  perishable:{label:'Perishables',description:'Expiry and stock-cover markdowns; prices only move down.'},
  apparel:{label:'Apparel',description:'Demand recovery, broken size runs, stock age and season-end clearance.'},
  electronics:{label:'Electronics',description:'Demand recovery, ageing stock, model lifecycle and entered competitor caps.'},
  pharma:{label:'Pharma',description:'Batch expiry markdowns, entered ceilings and sale restrictions. No demand-driven price increases.'},
  general:{label:'General retail',description:'Demand velocity within the margin floor, MRP and uplift cap.'}
};
const day=86400000;
export function categoryOf(p){return p.category || (p.expires_at?'perishable':'general');}
export function saleBlock(p,now=new Date()){
  if(p.sale_status&&p.sale_status!=='saleable')return `Stock ${p.sale_status}: exclude from sale`;
  if(p.expires_at&&Date.parse(p.expires_at)<=now.getTime())return 'Expired stock: remove from sale';
  if(categoryOf(p)==='pharma'){
    if(!p.batch||!p.expires_at||!p.price_ceiling_paise)return 'Pharma requires batch, expiry and an entered verified price ceiling';
    if(p.current_paise>Math.min(p.mrp_paise,p.price_ceiling_paise))return 'Saved price exceeds entered pharma ceiling: hold sale and correct price';
  }
  return null;
}
export function hardCostFloor(p,now){
  const critical=categoryOf(p)==='perishable'&&p.expires_at&&Date.parse(p.expires_at)>+now&&Date.parse(p.expires_at)-now<=86400000;
  return critical?Math.min(p.mrp_paise,Math.ceil(p.cost_paise*40/10000)*100):p.cost_paise;
}
export function recommend(p,now=new Date(),products=[],context={}){
  if(context.policy09)return pilotRecommend(p,now,products,context);
  const seasonal=seasonalityAt(context.profile,now),selected=selectPlan(context.plans||[],p,now),original=p;
  const plan=selected.plan;
  const planning_context={seasonality_version:context.profile?.version??0,factor:seasonal.factor,plan_id:plan?.id??null,plan_version:plan?.version??null};
  p={...p,velocity:p.velocity*seasonal.factor};
  const category=categoryOf(p), policy=categories[category];
  const blocked=reason=>({price_paise:null,reason,blocked:true,category,policy_version:policyVersion,seasonality:seasonal,plan,planning_context});
  if(selected.conflict.length)return blocked('Conflicting equal-priority plans: '+selected.conflict.join(', '));
  // A ceiling breach needs a downward correction, while a restricted/expired batch stays blocked.
  const saleReason=saleBlock(p,now);
  const ceilingBreach=category==='pharma'&&p.sale_status==='saleable'&&p.batch&&p.expires_at&&Date.parse(p.expires_at)>now.getTime()&&p.price_ceiling_paise&&p.current_paise>p.price_ceiling_paise;
  if(saleReason&&!ceilingBreach)return blocked(saleReason);
  if(p.pricing_mode==='manual')return blocked('Manual pricing hold: no automated recommendation');
  if(!p.stock)return blocked('No stock available');
  if(category==='perishable'&&!p.expires_at)return blocked('Perishable pricing requires an expiry timestamp');
  const floor=category==='pharma'?p.cost_paise:Math.ceil(p.cost_paise*108/100);
  const upliftCeiling=Math.min(p.mrp_paise,Math.floor(p.base_paise*115/100));
  const modelFloor=Math.ceil(p.cost_paise*108/10000)*100;
  if(['apparel','electronics','general'].includes(category)&&modelFloor>upliftCeiling)return blocked('Margin floor exceeds MRP/uplift cap: manual review required');
  if(category==='pharma'&&p.price_ceiling_paise<p.cost_paise)return blocked('Entered pharma ceiling is below unit cost: manual review required');
  if(category==='pharma'&&(p.base_paise<p.cost_paise||p.current_paise<p.cost_paise))return blocked('Saved/base pharma price is below unit cost: manual review required');
  const broken=category==='apparel'&&!!p.style_id&&['XS','XXL','XXXL'].includes(p.size)&&['M','L'].every(size=>{
    const peers=products.filter(x=>categoryOf(x)==='apparel'&&x.style_id===p.style_id&&x.size===size);
    return peers.length>0&&peers.every(x=>x.stock===0);
  });
  const opts={mode:category==='perishable'?'A':'B',broken,noPeak:category==='pharma'||!!context.profile?.enabled,unit:category==='pharma'?'d':'h',rules:category==='pharma'?{critT:21,warnT:45,critPct:40,warnPct:20,floorPct:0,salvagePct:100,upCap:0}:undefined};
  const q=coreRecommend(p,now,opts);
  if(q.blocked)return blocked(q.reason);
  let price=q.price_paise;
  const reasons=[`${policy.label} policy`,q.reason],signals=[];
  function clearance(percent,reason){const candidate=Math.max(floor,Math.floor(p.base_paise*(100-percent)/100));price=Math.min(price,candidate,p.current_paise);reasons.push(reason);signals.push(reason);}
  const age=p.received_at?Math.max(0,(now-Date.parse(p.received_at))/day):0;
  if(category==='apparel'){
    if(broken)signals.push('Broken size run');
    if(p.season_end_at){const remaining=(Date.parse(p.season_end_at)-now)/day;if(remaining<=7)clearance(35,'Season end within 7 days: 35% base markdown');else if(remaining<=30)clearance(15,'Season end within 30 days: 15% base markdown');}
    if(age>=180)clearance(25,'Stock age ≥180 days: 25% base markdown');else if(age>=90)clearance(15,'Stock age ≥90 days: 15% base markdown');
  }
  if(category==='electronics'){
    if(p.lifecycle==='previous')clearance(10,'Previous-generation model: 10% base markdown');
    if(p.lifecycle==='discontinued')clearance(20,'Discontinued model: 20% base markdown');
    if(age>=90)clearance(10,'Stock age ≥90 days: 10% base markdown');
    if(p.competitor_paise){if(p.competitor_paise<Math.min(floor,p.mrp_paise))reasons.push('Entered competitor price is below margin floor: match not applied');else {price=Math.min(price,p.competitor_paise);reasons.push('Capped at entered competitor price');signals.push('Competitor cap');}}
  }
  if(category==='pharma'){
    price=Math.min(price,p.current_paise,p.base_paise,p.price_ceiling_paise);
    reasons.push('No surge uplift; capped at saved/base price and entered ceiling; cost floor applies');
    if(ceilingBreach)signals.push('Ceiling correction');
  }
  price=Math.max(0,Math.min(price,category==='perishable'||category==='pharma'?p.mrp_paise:upliftCeiling));
  if(context.profile?.enabled)reasons.push(`Assumed calendar demand factor ${seasonal.factor.toFixed(3)}× (weekday × month × time × events); legacy peak uplift disabled`);
  if(plan){
    const candidate=Math.round(p.base_paise*(100+plan.adjustment_pct)/100);
    const critical=p.expires_at&&(Date.parse(p.expires_at)-now.getTime())/3600000<=24;
    const lower=category==='pharma'?p.cost_paise:category==='perishable'&&critical?Math.ceil(p.cost_paise*40/10000)*100:Math.ceil(p.cost_paise*108/10000)*100;
    const upper=category==='perishable'?Math.min(p.base_paise,p.current_paise,p.mrp_paise):category==='pharma'?Math.min(p.current_paise,p.base_paise,p.mrp_paise,p.price_ceiling_paise):upliftCeiling;
    if(candidate<lower||candidate>upper)return blocked(`Plan "${plan.name}" price violates category floor/cap or only-down restriction; manual correction required`);
    price=candidate;reasons.push(`Approved calendar plan "${plan.name}": ${plan.adjustment_pct}% of base, priority ${plan.priority}`);
  }
  const minimum=category==='perishable'?Math.min(p.mrp_paise,
    Date.parse(p.expires_at)-now<=86400000?hardCostFloor(p,now):modelFloor):p.cost_paise;
  if(price<minimum)return blocked('Price below the applicable floor: correct the saved or base price before evaluation');
  const scenarioUnits=Math.min(p.stock,original.velocity*seasonal.factor*Math.pow(price/p.base_paise,context.profile?.elasticity??-1.5));
  return {...q,price_paise:price,reason:reasons.join('; '),category,policy_version:policyVersion,signals,broken_size_run:broken,
    seasonality:seasonal,plan,planning_context,scenario:{expected_units_next_hour:scenarioUnits,assumed_elasticity:context.profile?.elasticity??-1.5,calibrated:false}};
}
function pilotRecommend(p,now,products,context){
  const seasonal=seasonalityAt(context.profile,now),selected=selectPlan(context.plans||[],p,now);
  const plan=selected.plan;
  const {hours,...bounds}=corridor(p,now,context.policy09);
  const planning_context={guardrail_revision:context.policy09.revision,seasonality_version:context.profile?.version??0,
    factor:seasonal.factor,plan_id:plan?.id??null,plan_version:plan?.version??null};
  const shared={category:p.category,policy_version:pilotVersion,seasonality:seasonal,plan,planning_context,...bounds};
  const hold=reason=>({...shared,blocked:true,price_paise:null,reason});
  if(selected.conflict.length)return hold('Conflicting equal-priority plans');
  if(p.lot_hold)return hold('Separate expired or restricted lots from sale and reconcile stock.');
  const restricted=saleBlock(p,now);
  if(restricted&&!restricted.startsWith('Saved price exceeds entered pharma ceiling'))return hold(restricted);
  if(p.pricing_mode==='manual'||!p.stock||p.category==='perishable'&&!p.expires_at)return hold('Price held by inventory policy');
  const q=rule09(p,now,products,{settings:context.policy09,factor:seasonal.factor,plan,updates:context.updates},{hours,...bounds});
  if(q.price===null)return hold(q.reason);
  return {...shared,price_paise:q.price,reason:q.reason,blocked:false,scenario:{expected_units_next_hour:Math.min(p.stock,
    p.velocity*seasonal.factor*Math.pow(q.price/p.base_paise,context.profile?.elasticity??-1.5)),calibrated:false}};
}
export function demoProducts(category,now=new Date()){
  const key={perishable:'fresh',apparel:'apparel',electronics:'elec',pharma:'pharm'}[category];
  if(!key)throw Error('Unsupported sample category');
  const preset=sectorSamples[key];
  const result=preset.items.slice(0,8).map((p,i)=>({
    sku:`DEMO-${category.toUpperCase()}-${i+1}`,name:p.name,category,stock:p.stock,
    velocity:p.v/(preset.vper==='d'?24:1),target_velocity:(p.tgt||p.v)/(preset.vper==='d'?24:1),
    base_paise:Math.round(p.base*100),mrp_paise:Math.round(p.mrp*100),cost_paise:Math.round(p.cost*100),
    expires_at:p.exp?new Date(now.getTime()+p.exp*(preset.unit==='d'?24:1)*3600000).toISOString():null,
    style_id:category==='apparel'?(p.broken?'POLO-BLACK':`STYLE-${i+1}`):'',size:p.size||'',
    season_end_at:category==='apparel'&&i===2?new Date(now.getTime()+5*day).toISOString():null,
    received_at:new Date(now.getTime()-(category==='electronics'?120:40)*day).toISOString(),
    lifecycle:category==='electronics'?'previous':'current',batch:category==='pharma'?`SAMPLE-B${i+1}`:'',
    price_ceiling_paise:category==='pharma'?Math.round(p.mrp*100):null,sale_status:'saleable'
  }));
  if(category==='apparel')for(const size of ['M','L'])result.push({...result[6],sku:`DEMO-APPAREL-POLO-${size}`,size,stock:0});
  return result;
}
