import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {recommend} from './policies.mjs';
import {defaults09} from './pricing09.mjs';
import {contributionPrice,targetPrice} from './target-price.mjs';

const seed=Number(process.argv[2]??'900');
assert.ok(Number.isSafeInteger(seed)&&seed>=0&&seed<=0xffffffff);
let state=seed;
function pick(lo,hi){
  state=(Math.imul(1664525,state)+1013904223)>>>0;
  return lo+Math.floor(state/2**32*(hi-lo+1));
}
const begun=performance.now(),now=new Date('2026-11-22T09:15:00+05:30');
const categories=['perishable','general','apparel','electronics','pharma'];
let prices=0,holds=0;
for(let i=0;i<12000;i++){
  const category=categories[i%categories.length],mrp=pick(100,150000),base=pick(1,mrp),cost=pick(0,mrp),saved=pick(1,mrp);
  const hours=[0,0.001,5.999,6,12,18,23.999,24,24.001,36,48,72,1500][i%13];
  const p={sku:'TEST',category,base_paise:base,cost_paise:cost,mrp_paise:mrp,current_paise:saved,stock:pick(0,50),
    expires_at:['perishable','pharma'].includes(category)?new Date(+now+hours*3600000).toISOString():null,
    batch:'LOT',price_ceiling_paise:pick(1,mrp),sale_status:'saleable',pricing_mode:'dynamic',velocity:pick(0,40),target_velocity:pick(1,40)};
  if(category==='electronics')p.competitor_paise=pick(1,mrp);
  const q=recommend(p,now,[p],{policy09:defaults09});
  if(q.blocked){holds++;continue;}
  prices++;
  assert.ok(Number.isSafeInteger(q.price_paise)&&q.price_paise>=q.hard_floor_paise&&q.price_paise<=mrp,JSON.stringify({i,p,q}));
  if(category==='perishable'||category==='pharma')assert.ok(q.price_paise<=saved);
  else assert.ok(q.price_paise<=Math.floor(base*1.15+1e-10));
  if(category==='pharma')assert.ok(q.price_paise<=p.price_ceiling_paise);
  if(category==='electronics')assert.ok(q.price_paise<=p.competitor_paise);
}
for(let i=0;i<200;i++){
  const args={basePaise:pick(200,500),elasticity:-pick(1,40)/10,normalUnits:pick(1,65),stock:pick(1,100),
    costPaise:pick(1,500),minPaise:100,maxPaise:900,expiryLoss:i%2===0};
  const demand=p=>args.normalUnits*(p/args.basePaise)**args.elasticity;
  const score=p=>{
    const u=Math.min(args.stock,demand(p));
    return u*(p-args.costPaise)-(args.expiryLoss?(args.stock-u)*args.costPaise:0);
  };
  const target=pick(1,100);
  let best=-Infinity,highest=null;
  for(let p=args.minPaise;p<=args.maxPaise;p++){
    best=Math.max(best,score(p));
    if(demand(p)>=target)highest=p;
  }
  const margin=contributionPrice(args);
  const sell=targetPrice({...args,baselinePerHour:args.normalUnits,horizonHours:1,seasonality:1,targetUnits:target});
  assert.ok(Math.abs(margin.contributionPaise-best)<1e-8,JSON.stringify({i,args,margin,best}));
  assert.equal(sell.pricePaise,highest);
}
console.log(JSON.stringify({seed,quotes:12000,prices,holds,solver_comparisons:400,runtime_ms:Math.round(performance.now()-begun),
  rss_bytes:process.memoryUsage().rss,evidence:'synthetic property and enumeration checks'}));
