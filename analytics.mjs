import {categories,recommend,saleBlock} from './policies.mjs';
const DAY=86400000;
export function buildAnalytics(products,decisions,now=new Date(),context={}){
  const scopes={};
  for(const category of ['all',...Object.keys(categories)]){
    const rows=products.filter(p=>category==='all'||p.category===category),events=decisions.filter(p=>category==='all'||p.category===category);
    const details=rows.map(p=>{
      const expiry=p.expires_at?(Date.parse(p.expires_at)-now)/DAY:null;
      const age=p.received_at?Math.max(0,(now-Date.parse(p.received_at))/DAY):null;
      const quote=recommend(p,now,products,context),hold=saleBlock(p,now)||(quote.blocked&&p.stock>0?quote.reason:null);
      const cover=p.velocity>0?p.stock/(p.velocity*24):null;
      const risk=expiry!==null&&expiry>=0&&expiry<=(p.category==='pharma'?45:2);
      return {sku:p.sku,name:p.name,category:p.category,stock:p.stock,cost_paise:Math.round(p.stock*p.cost_paise),
        current_paise:p.current_paise,price_margin_pct:p.current_paise?(p.current_paise-p.cost_paise)/p.current_paise*100:null,
        velocity:p.velocity,target_velocity:p.target_velocity,velocity_ratio:p.target_velocity>0?p.velocity/p.target_velocity:null,
        cover_days:cover,age_days:age,expiry_days:expiry,expiry_risk:risk,hold,
        discount_pct:(p.mrp_paise-p.current_paise)/p.mrp_paise*100,reason:quote.reason,recommended_paise:quote.price_paise,
        broken_size_run:!!quote.broken_size_run,seasonality_factor:quote.seasonality?.factor??1,plan_name:quote.plan?.name??null};
    });
    const sum=filter=>details.filter(filter).reduce((s,p)=>s+p.cost_paise,0);
    const periods={};
    for(const days of [7,30,90]){
      const start=now.getTime()-days*DAY,decided=events.filter(p=>['approved','rejected'].includes(p.status)&&p.decided_at&&Date.parse(p.decided_at)>=start&&Date.parse(p.decided_at)<=now.getTime());
      const approved=decided.filter(p=>p.status==='approved'),rejected=decided.filter(p=>p.status==='rejected');
      periods[days]={approved:approved.length,rejected:rejected.length,acceptance_pct:approved.length+rejected.length?approved.length/(approved.length+rejected.length)*100:null,
        median_decision_hours:median(decided.map(p=>(Date.parse(p.decided_at)-Date.parse(p.created_at))/3600000).filter(x=>x>=0))};
    }
    const trend=[];for(let i=13;i>=0;i--){const date=new Date(now.getTime()-i*DAY).toISOString().slice(0,10);trend.push({date,approved:events.filter(p=>p.status==='approved'&&p.decided_at?.slice(0,10)===date).length,rejected:events.filter(p=>p.status==='rejected'&&p.decided_at?.slice(0,10)===date).length});}
    scopes[category]={sku_count:rows.length,inventory_cost_paise:sum(()=>true),expiry_risk_cost_paise:sum(p=>p.expiry_risk&&p.stock>0),
      expired_cost_paise:sum(p=>p.expiry_days!==null&&p.expiry_days<=0),aged_cost_paise:sum(p=>p.age_days!==null&&p.age_days>=90),
      holds:details.filter(p=>p.hold&&p.stock>0).length,slow_skus:details.filter(p=>p.stock>0&&p.velocity_ratio!==null&&p.velocity_ratio<0.7).length,
      low_cover_skus:details.filter(p=>p.stock>0&&p.cover_days!==null&&p.cover_days<2).length,
      pending:events.filter(p=>p.status==='pending').length,periods,trend,details};
  }
  return {as_of:now.toISOString(),scopes,definitions:{cover:'Stock / (entered hourly velocity × 24). Calendar-day approximation; not the footfall-weighted pricing horizon.',expiry:'Current cost exposure within 48 hours for non-pharma expiry-bearing stock; 45 days for pharma. Not predicted waste.',age:'Days since entered received date; missing dates are unknown.',sales:'Observed sales are unavailable in this stock and decision snapshot. Live Store reports POS revenue, contribution and write-off coverage separately.',decisions:'Acceptance uses approved / (approved + rejected), by decision timestamp. Superseded proposals excluded. Trend dates use UTC.'}};
}
function median(values){if(!values.length)return null;const a=values.sort((x,y)=>x-y),i=Math.floor(a.length/2);return a.length%2?a[i]:(a[i-1]+a[i])/2;}
