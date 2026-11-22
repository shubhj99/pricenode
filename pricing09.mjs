export const pilotVersion='sector-pilot-090';
export const defaults09=Object.freeze({
  revision:0,margin_bps:{perishable:600,apparel:2000,electronics:800,pharma:0,general:800},
  uplift_bps:1500,cooldown_hours:4,daily_updates:4,
  decay:[[0,6500],[6,6500],[12,5500],[24,4000],[36,2500],[48,1500],[72,0]]
});
const ceilRatio=(value,bps)=>Math.ceil(value*bps/10000);
const floorRatio=(value,bps)=>Math.floor(value*bps/10000);
const integer=(n,lo,hi)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi;
export function policySettings(input,revision){
  const {margin_bps,uplift_bps,cooldown_hours,daily_updates,decay=defaults09.decay}=input;
  const categories=Object.keys(defaults09.margin_bps);
  if(!margin_bps||categories.some(c=>!integer(margin_bps[c],0,5000))||margin_bps.pharma!==0||
      !integer(uplift_bps,0,1500)||!integer(cooldown_hours,0,48)||!integer(daily_updates,1,24)||
      !Array.isArray(decay)||decay.length<2||decay.length>16||decay[0]?.[0]!==0||
      decay.at(-1)?.[1]!==0||decay.some((step,i)=>!Array.isArray(step)||step.length!==2||
        !integer(step[0],0,720)||!integer(step[1],0,9000)||(i>0&&(step[0]<=decay[i-1][0]||step[1]>decay[i-1][1]))))
    throw Object.assign(Error('Use valid category margin, uplift, timing and ordered decay settings.'),{status:400});
  return {revision,margin_bps:Object.fromEntries(categories.map(c=>[c,margin_bps[c]])),uplift_bps,cooldown_hours,daily_updates,decay};
}
function interpolate(points,h){
  for(let i=1;i<points.length;i++){
    const [a,x]=points[i-1],[b,y]=points[i];
    if(h<=b)return Math.round(x+(y-x)*Math.max(0,h-a)/(b-a));
  }
  return points.at(-1)[1];
}
export function corridor(p,now,settings=defaults09){
  const hours=p.expires_at?(Date.parse(p.expires_at)-now)/3600000:Infinity;
  const normal=10000+settings.margin_bps[p.category];
  const ratio=p.category==='perishable'?interpolate([[0,4000],[12,4000],[18,7500],[24,normal]],hours):10000;
  const hard=Math.max(1,ceilRatio(p.cost_paise,Math.min(10000,ratio)));
  const target=p.category==='perishable'?Math.max(hard,ceilRatio(p.cost_paise,ratio)):
    Math.max(hard,ceilRatio(p.cost_paise,normal));
  let ceiling=Math.min(p.mrp_paise,floorRatio(p.base_paise,10000+settings.uplift_bps));
  if(['perishable','pharma'].includes(p.category))ceiling=Math.min(ceiling,p.base_paise,p.current_paise);
  if(p.category==='pharma')ceiling=Math.min(ceiling,p.price_ceiling_paise??0);
  if(p.category==='electronics'&&p.competitor_paise)ceiling=Math.min(ceiling,p.competitor_paise);
  return {floor_paise:Math.min(target,ceiling),hard_floor_paise:hard,target_floor_paise:target,
    ceiling_paise:ceiling,hours,corridor_status:hard>ceiling?'HARD_FLOOR_EXCEEDS_CEILING':target>ceiling?'FLOOR_EXCEEDS_CEILING':'OK'};
}
export function applyGuardrails(candidate,bounds,{strict=false}={}){
  const {hard_floor_paise:hard,floor_paise:floor,ceiling_paise:ceiling}=bounds;
  if(!Number.isSafeInteger(candidate)||hard>ceiling||strict&&(candidate<floor||candidate>ceiling))return null;
  return Math.min(ceiling,Math.max(floor,candidate));
}
export function rule09(p,now,peers,{settings=defaults09,factor=1,plan,updates},bounds){
  const h=bounds.hours,theta=p.target_velocity>0?p.velocity*factor/p.target_velocity:1;
  const expiredUrgency=p.category==='perishable'&&h<=48||p.category==='pharma'&&h<=1080;
  const base=p.base_paise,mrp=p.mrp_paise;
  let raw=base,reason=[];
  if(p.category==='perishable'){
    const cover=p.stock>0?(p.velocity<=0?Infinity:p.stock/(p.velocity*factor*h)):0;
    const penalty=cover>2?1500:cover>1.5?1000:cover>1?500:0;
    const decay=interpolate(settings.decay,h);
    raw=floorRatio(floorRatio(Math.min(base,mrp),10000-decay),10000-penalty);
    reason.push('Expiry markdown '+decay/100+'%, cover markdown '+penalty/100+'%');
  }else if(p.category==='pharma'){
    raw=floorRatio(base,h<=504?6000:h<=1080?8000:10000);
    reason.push('Pharma expiry and retailer-entered ceiling');
  }else{
    const gap=mrp-base;
    if(theta>1.15)raw=Math.round(mrp-gap*Math.max(0,1-0.6*(theta-1)));
    else if(theta<0.75)raw=Math.round(mrp-gap*(1+0.75*(1-theta)));
    else raw=p.current_paise;
    reason.push('Velocity ratio '+theta.toFixed(2));
    const age=p.received_at?(now-Date.parse(p.received_at))/86400000:0;
    let markdown=0;
    if(p.category==='apparel'){
      const end=p.season_end_at?(Date.parse(p.season_end_at)-now)/86400000:Infinity;
      markdown=Math.max(end<=7?3500:end<=30?1500:0,age>=180?2500:age>=90?1500:0);
      if(p.style_id&&['XS','XXL','XXXL'].includes(p.size)&&['M','L'].every(size=>{
        const items=peers.filter(item=>item.category==='apparel'&&item.style_id===p.style_id&&item.size===size);
        return items.length&&items.every(item=>!item.stock);
      })){raw=Math.floor(mrp-(mrp-raw)*1.25);reason.push('Broken size run');}
    }
    if(p.category==='electronics')markdown=Math.max(age>=90?1000:0,p.lifecycle==='discontinued'?2000:p.lifecycle==='previous'?1000:0);
    if(markdown){raw=Math.min(raw,floorRatio(base,10000-markdown),p.current_paise);reason.push('Clearance '+markdown/100+'%');}
  }
  if(plan){
    raw=Math.round(base*(100+plan.adjustment_pct)/100);
    reason.push('Approved plan '+plan.name);
  }
  const price=applyGuardrails(raw,bounds,{strict:!!plan});
  if(price===null)return {price,reason:'No feasible price within the hard cost and category caps.'};
  if(bounds.corridor_status!=='OK')reason.push('Target margin exceeds the ceiling');
  const delta=Math.abs(price-p.current_paise);
  const currentSafe=p.current_paise>=bounds.hard_floor_paise&&p.current_paise<=bounds.ceiling_paise;
  if(!expiredUrgency&&currentSafe&&delta){
    const status=updates?.get(p.sku);
    if(status&&status.count>=settings.daily_updates)return {price:p.current_paise,reason:'Daily update budget reached'};
    if(status?.last&&now-Date.parse(status.last)<settings.cooldown_hours*3600000)return {price:p.current_paise,reason:'Price cooldown active'};
    if(!plan&&delta<200&&delta*10000<p.current_paise*150)return {price:p.current_paise,reason:'Change below materiality thresholds'};
  }
  return {price,reason:reason.join(' · ')};
}
