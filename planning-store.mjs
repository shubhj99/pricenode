import {randomUUID} from 'node:crypto';
import {neutralProfile,validateProfile,validatePlan,fail,TIMEZONE} from './calendar.mjs';
import {recommend} from './policies.mjs';

export function createPlanning(db,{all,audit,transaction}){
  db.exec(`CREATE TABLE IF NOT EXISTS price_plans(id TEXT PRIMARY KEY,payload TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL,created_at TEXT NOT NULL,approved_at TEXT,note TEXT);
    CREATE TABLE IF NOT EXISTS planning_settings(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL);`);
  if(!db.prepare('SELECT id FROM planning_settings WHERE id=1').get())db.prepare('INSERT INTO planning_settings(id,payload) VALUES(1,?)').run(JSON.stringify(neutralProfile()));
  const columns=new Set(db.prepare('PRAGMA table_info(proposals)').all().map(x=>x.name));
  if(!columns.has('planning_context'))db.exec("ALTER TABLE proposals ADD COLUMN planning_context TEXT NOT NULL DEFAULT '{}'; UPDATE proposals SET status='superseded' WHERE status='pending';");
  const profile=()=>JSON.parse(db.prepare('SELECT payload FROM planning_settings WHERE id=1').get().payload);
  const plans=()=>db.prepare('SELECT * FROM price_plans ORDER BY created_at DESC LIMIT 200').all().map(({payload,...p})=>({...JSON.parse(payload),...p}));
  const invalidate=()=>db.prepare("UPDATE proposals SET status='superseded' WHERE status='pending'").run();
  const note=n=>{if(typeof n!=='string'||!n.trim()||n.length>500)throw fail('A manager note is required (maximum 500 characters)');return n.trim();};
  return {
    planningState(){return {plans:plans(),seasonality:profile(),timezone:TIMEZONE,integration:{vendor:'zkong',status:'mock_tested_documented_adapter',live_execution:false,sandbox_verified:false,physical_ack_verified:false}};},
    planningContext(includeDrafts=false){return {profile:profile(),plans:plans().filter(x=>x.status==='approved'||includeDrafts&&x.status==='draft').map(p=>includeDrafts&&p.status==='draft'?{...p,status:'approved',scenario_draft:true}:p)};},
    plannedQuote(p,now=new Date(),products=all(),includeDrafts=false){return recommend(p,now,products,this.planningContext(includeDrafts));},
    savePlan(input){const plan=validatePlan(input);if(plan.sku&&!all().some(p=>p.sku===plan.sku&&(plan.category==='all'||plan.category===p.category)))throw fail('Plan SKU must exist in the selected category');return transaction(()=>{const old=input.id?db.prepare('SELECT * FROM price_plans WHERE id=?').get(input.id):null;if(input.id&&!old)throw fail('Plan not found',404);if(old?.status==='cancelled')throw fail('Cancelled plans cannot be edited; create a new plan');if(!old&&plans().length>=200)throw fail('Maximum 200 saved plans for this pilot');const id=old?.id||randomUUID();db.prepare(`INSERT INTO price_plans(id,payload,status,version,created_at) VALUES(?,?,'draft',1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,status='draft',version=price_plans.version+1,approved_at=NULL,note=NULL`).run(id,JSON.stringify(plan),new Date().toISOString());invalidate();audit('Price plan saved',JSON.stringify({id,...plan}));return id;});},
    approvePlan(id,managerNote){const n=note(managerNote);return transaction(()=>{const plan=db.prepare('SELECT * FROM price_plans WHERE id=?').get(id);if(!plan)throw fail('Plan not found',404);if(plan.status!=='draft')throw fail('Only draft plans can be approved',409);db.prepare("UPDATE price_plans SET status='approved',approved_at=?,note=? WHERE id=?").run(new Date().toISOString(),n,id);invalidate();audit('Price plan approved',JSON.stringify({id,note:n}));});},
    cancelPlan(id,managerNote){const n=note(managerNote);return transaction(()=>{const p=db.prepare('SELECT status FROM price_plans WHERE id=?').get(id);if(!p)throw fail('Plan not found',404);if(p.status==='cancelled')throw fail('Plan already cancelled',409);db.prepare("UPDATE price_plans SET status='cancelled',note=? WHERE id=?").run(n,id);invalidate();audit('Price plan cancelled',JSON.stringify({id,note:n}));});},
    saveSeasonality(input,managerNote){const n=note(managerNote),next=validateProfile(input);return transaction(()=>{next.version=profile().version+1;db.prepare('UPDATE planning_settings SET payload=? WHERE id=1').run(JSON.stringify(next));invalidate();audit('Seasonality profile changed',JSON.stringify({version:next.version,note:n,profile:next}));return next;});},
    previewPlans(at=new Date(),includeDrafts=false){const products=all(),context=this.planningContext(includeDrafts);return {at:at.toISOString(),rows:products.map(p=>({sku:p.sku,name:p.name,category:p.category,base_paise:p.base_paise,current_paise:p.current_paise,...recommend(p,at,products,context)})),disclaimer:includeDrafts?'Scenario only: draft plans included. No prices applied, no stock depletion simulated.':'Preview only. Approved plans influence the next manual evaluation inside their active window; no prices or hardware are changed. Inventory is held at its current snapshot.'};}
  };
}
