const DAY=86400000;
const prior={perishable:-1.8,apparel:-1.3,electronics:-1.1,pharma:-0.6,general:-1.2};
const fail=message=>{throw Object.assign(Error(message),{status:400});};

export function fitCountDemand(data,{category='general',halfLife=60}={}){
  if(!Number.isFinite(halfLife)||halfLife<7||halfLife>365)fail('Recency half-life must be 7 to 365 days.');
  const eligible=data.filter(row=>!row.promotion&&!row.stockout);
  if(eligible.length<70)fail('Need at least 70 non-stockout, non-promotion observations.');
  const train=eligible.slice(0,-14),holdout=eligible.slice(-14);
  const last=Date.parse(train.at(-1).date),ref=Math.log(train[0].price_paise);
  const groups=Array.from({length:7},()=>[]);
  const prices=new Map();
  for(const row of train){
    prices.set(row.price_paise,(prices.get(row.price_paise)||0)+1);
    groups[row.w].push({...row,x:Math.log(row.price_paise)-ref,weight:2**((Date.parse(row.date)-last)/DAY/halfLife)});
  }
  if(groups.some(g=>g.length<5))fail('Need at least five training observations per weekday.');
  const spread=groups.reduce((sum,g)=>{
    const mean=g.reduce((a,r)=>a+r.x,0)/g.length;
    return sum+g.reduce((a,r)=>a+(r.x-mean)**2,0);
  },0)/train.length;
  if([...prices.values()].filter(n=>n>=5).length<3||spread<0.0004)fail('Insufficient price variation. Use three prices with at least five training observations each and variation within weekdays.');
  if(!train.some(r=>r.units>0))fail('All eligible training sales are zero. A positive demand rate cannot be identified.');
  function step(slope){
    let score=0,info=0,deviance=0,pearson=0;
    const rates=groups.map(g=>{
      let weightedSales=0,weightedExposure=0,first=0,second=0;
      for(const r of g){
        const e=r.exposure_hours*Math.exp(slope*r.x);
        weightedSales+=r.weight*r.units;
        weightedExposure+=r.weight*e;
        first+=r.weight*e*r.x;
        second+=r.weight*e*r.x*r.x;
      }
      const rate=weightedSales/weightedExposure;
      info+=Math.max(0,rate*(second-first*first/weightedExposure));
      for(const r of g){
        const mu=rate*r.exposure_hours*Math.exp(slope*r.x);
        score+=r.weight*r.x*(r.units-mu);
        if(mu>0){
          pearson+=r.weight*(r.units-mu)**2/mu;
          deviance+=r.weight*(r.units?2*(r.units*Math.log(r.units/mu)-r.units+mu):2*mu);
        }
      }
      return rate;
    });
    return {rates,score,info,deviance,pearson};
  }
  let slope=0,current=step(slope);
  for(let i=0;i<40;i++){
    if(!Number.isFinite(current.info)||current.info<=1e-12)fail('Demand estimate lacks usable information.');
    const direction=current.score/current.info;
    if(Math.abs(direction)<1e-8)break;
    let advanced=false;
    for(let scale=1;scale>=1/1024;scale/=2){
      const next=Math.max(-12,Math.min(12,slope+scale*direction)),candidate=step(next);
      if(Number.isFinite(candidate.deviance)&&candidate.deviance<=current.deviance+1e-10){
        const moved=slope!==next;slope=next;current=candidate;advanced=moved;break;
      }
    }
    if(!advanced)break;
  }
  const weightTotal=groups.flat().reduce((a,r)=>a+r.weight,0);
  const variance=Math.max(1,current.pearson/Math.max(1,weightTotal-8))/current.info;
  if(!Number.isFinite(variance))fail('Demand estimate is unstable.');
  const shrink=1/(1+variance),epsilon=shrink*slope+(1-shrink)*(prior[category]??prior.general);
  const fitted=step(epsilon),weekdayOnly=step(0);
  const predicted=(row,model,e)=>model.rates[row.w]*row.exposure_hours*Math.exp(e*(Math.log(row.price_paise)-ref));
  const actual=holdout.reduce((a,r)=>a+r.units,0);
  const wape=(model,e)=>actual?holdout.reduce((a,r)=>a+Math.abs(r.units-predicted(r,model,e)),0)/actual:null;
  const candidateWape=wape(fitted,epsilon),baseline=wape(weekdayOnly,0);
  const beats=candidateWape!==null&&candidateWape<baseline;
  const residuals=train.map(r=>r.units-predicted(r,fitted,epsilon));
  const mid=Math.floor(residuals.length/2),mean=g=>g.reduce((a,n)=>a+n,0)/g.length;
  const residualMean=mean(residuals);
  const scale=Math.sqrt(mean(residuals.map(n=>(n-residualMean)**2)));
  const drift=Math.abs(mean(residuals.slice(0,mid))-mean(residuals.slice(mid)));
  const se=Math.sqrt(variance);
  const lower=slope-1.96*se,upper=slope+1.96*se;
  return {sku:train[0].sku,elasticity:epsilon,raw_elasticity:slope,standard_error:se,interval_95_approx:[lower,upper],
    supported:epsilon>=-5&&epsilon<=-0.1&&slope>=-5&&upper<0,beats_baseline:beats,holdout_wape:candidateWape,baseline_wape:baseline,
    shrink_weight:shrink,structural_break_warning:drift>2*scale*Math.sqrt(1/mid+1/(residuals.length-mid)),
    training_rows:train.length,holdout_rows:14,excluded_rows:data.length-eligible.length,zero_sale_rows:eligible.filter(r=>r.units===0).length,
    min_price_paise:Math.min(...train.map(r=>r.price_paise)),max_price_paise:Math.max(...train.map(r=>r.price_paise)),
    weekday_rates:fitted.rates,reference_price_paise:Math.exp(ref),half_life_days:halfLife,prior_elasticity:prior[category]??prior.general,
    method:'Observational quasi-Poisson with weekday effects, exposure offset, recency and category shrinkage',
    warnings:['Price may reflect demand shocks or unrecorded promotions. This observational estimate does not establish a causal price effect.',
      'The approximate raw slope interval does not account for serial dependence. All-zero holdout has no WAPE.']};
}
