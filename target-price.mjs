/** Solve a constant-elasticity, fixed-price sell-through scenario in integer paise. */
export function targetPrice({basePaise, baselinePerHour, seasonality, elasticity, targetUnits, horizonHours, minPaise, maxPaise}) {
  const validNumber = n => typeof n === 'number' && Number.isFinite(n);
  if (![basePaise,minPaise,maxPaise].every(Number.isSafeInteger) || basePaise < 1 || minPaise < 1 || maxPaise < minPaise) throw new RangeError('Invalid price corridor');
  if (![baselinePerHour,seasonality,elasticity,targetUnits,horizonHours].every(validNumber) || baselinePerHour <= 0 || seasonality <= 0 || elasticity >= 0 || targetUnits <= 0 || horizonHours <= 0) throw new RangeError('Positive demand, seasonality, target and horizon, and negative elasticity required');
  const normalUnits = baselinePerHour * seasonality * horizonHours;
  if (!Number.isFinite(normalUnits) || normalUnits <= 0) throw new RangeError('Demand scenario exceeds numeric range');
  const demand = p => normalUnits * Math.pow(p/basePaise, elasticity);
  const atFloor = demand(minPaise), atCeiling = demand(maxPaise);
  if (!Number.isFinite(atFloor) || !Number.isFinite(atCeiling)) throw new RangeError('Demand scenario exceeds numeric range');
  const meets = n => n >= targetUnits || Math.abs(n-targetUnits) <= 64*Number.EPSILON*Math.max(n,targetUnits);
  if (!meets(atFloor)) return {status:'unreachable_below_floor',pricePaise:null,bestPermittedPricePaise:minPaise,expectedUnits:atFloor,targetUnits};
  if (meets(atCeiling)) return {status:'target_exceeded_at_ceiling',pricePaise:maxPaise,expectedUnits:atCeiling,targetUnits};
  // Monotone demand allows an exact search over the permitted integer-paise corridor.
  let low=minPaise,high=maxPaise;
  while(low<high){const mid=low+Math.ceil((high-low)/2);if(meets(demand(mid)))low=mid;else high=mid-1;}
  return {status:'target_reachable',pricePaise:low,expectedUnits:demand(low),targetUnits};
}
export function contributionPrice({basePaise,normalUnits,elasticity,stock,costPaise,minPaise,maxPaise,expiryLoss=false}){
  if(![basePaise,costPaise,minPaise,maxPaise].every(Number.isSafeInteger)||basePaise<=0||costPaise<0||minPaise<=0||minPaise>maxPaise||
      !Number.isFinite(normalUnits)||normalUnits<=0||!Number.isFinite(elasticity)||elasticity>=0||!Number.isFinite(stock)||stock<=0)
    throw new RangeError('Invalid bounded contribution scenario');
  const saturation=basePaise*Math.pow(stock/normalUnits,1/elasticity);
  const optimum=elasticity<-1&&!expiryLoss?costPaise*elasticity/(elasticity+1):null;
  const candidates=new Set([minPaise,maxPaise]);
  for(const point of [saturation,optimum])if(Number.isFinite(point)){
    for(const value of [Math.floor(point),Math.ceil(point)])
      if(value>=minPaise&&value<=maxPaise)candidates.add(value);
  }
  let best;
  for(const pricePaise of candidates){
    const expectedUnits=Math.min(stock,normalUnits*Math.pow(pricePaise/basePaise,elasticity));
    const contributionPaise=expectedUnits*(pricePaise-costPaise)-(expiryLoss?(stock-expectedUnits)*costPaise:0);
    if(!best||contributionPaise>best.contributionPaise||contributionPaise===best.contributionPaise&&pricePaise>best.pricePaise)
      best={status:'contribution_optimum',pricePaise,expectedUnits,contributionPaise};
  }
  return best;
}
