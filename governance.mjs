import {randomUUID} from 'node:crypto';
import {calendarParts} from './calendar.mjs';
import {defaults09,policySettings} from './pricing09.mjs';
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
export function createGovernance(db,{transaction,audit,currentActor}){
  db.exec(`CREATE TABLE IF NOT EXISTS pricing_guardrails(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS handoffs(id TEXT PRIMARY KEY,created_at TEXT NOT NULL,actor_user_id TEXT NOT NULL,
      sku TEXT NOT NULL REFERENCES products(sku),proposal_id TEXT NOT NULL REFERENCES proposals(id),price_paise INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS handoffs_created ON handoffs(created_at);
    CREATE TABLE IF NOT EXISTS handoff_confirmations(id TEXT PRIMARY KEY REFERENCES handoffs(id),created_at TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,actor_username TEXT NOT NULL,pos_paise INTEGER NOT NULL,shelf_paise INTEGER NOT NULL,note TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS proposals_approval_date ON proposals(status,decided_at);`);
  const policy=()=>JSON.parse(db.prepare('SELECT payload FROM pricing_guardrails WHERE id=1').get()?.payload??JSON.stringify(defaults09));
  const approvals=db.prepare(`SELECT p.* FROM proposals p WHERE p.status='approved' AND p.actor_role='manager'
    AND p.new_paise=(SELECT current_paise FROM products WHERE sku=p.sku)
    AND p.product_version+1=(SELECT version FROM products WHERE sku=p.sku)`);
  return {
    policy,
    savePolicy(input){return transaction(()=>{
      const settings=policySettings(input,policy().revision+1);
      if(typeof input.note!=='string'||!input.note.trim()||input.note.length>500)fail('A policy rationale is required.');
      db.prepare('INSERT OR REPLACE INTO pricing_guardrails VALUES(1,?)').run(JSON.stringify(settings));
      db.prepare("UPDATE proposals SET status='superseded' WHERE status='pending'").run();
      audit('Policy guardrails saved',input.note.trim());
    });},
    updates(now){
      const date=calendarParts(now).date;
      const midnight=new Date(date+'T00:00:00+05:30').toISOString(),until=now.toISOString();
      const since=new Date(+now-48*3600000).toISOString();
      return new Map(db.prepare(`SELECT sku,COUNT(CASE WHEN decided_at>=? THEN 1 END) count,MAX(decided_at) last
        FROM proposals WHERE status='approved' AND decided_at>=? AND decided_at<=? GROUP BY sku`).all(midnight,since,until)
        .map(x=>[x.sku,x]));
    },
    approved(){return new Map(approvals.all().map(p=>[p.sku,p]));},
    export(rows){return transaction(()=>{
      const actor=currentActor();
      const at=new Date().toISOString();
      const save=db.prepare('INSERT INTO handoffs VALUES(?,?,?,?,?,?)');
      const output=rows.map(({product,proposal})=>{
        const id=randomUUID();
        save.run(id,at,actor.id,product.sku,proposal.id,product.current_paise);
        return {product,id};
      });
      audit('Approved CSV generated',output.length+' price handoffs');
      return output;
    });},
    confirm(input){return transaction(()=>{
      const row=db.prepare('SELECT * FROM handoffs WHERE id=?').get(input.id);
      if(!row)fail('Export record not found.',404);
      if(db.prepare('SELECT 1 FROM handoff_confirmations WHERE id=?').get(row.id))fail('This handoff has already been confirmed.',409);
      if(![input.pos_paise,input.shelf_paise].every(n=>Number.isSafeInteger(n)&&n>0&&n<=1e9)||
        typeof input.note!=='string'||!input.note.trim()||input.note.length>500)fail('Enter checked POS and shelf prices in paise and a note.');
      const actor=currentActor();
      db.prepare('INSERT INTO handoff_confirmations VALUES(?,?,?,?,?,?,?)').run(row.id,new Date().toISOString(),
        actor.id,actor.username,input.pos_paise,input.shelf_paise,input.note.trim());
      audit('Manual price check recorded',row.sku+' · '+row.id);
    });},
    log(){return db.prepare(`SELECT h.*,c.created_at AS confirmed_at,c.actor_username,c.pos_paise,c.shelf_paise,c.note,
      CASE WHEN c.id IS NULL THEN 'EXPORTED_CSV' ELSE 'MANUALLY_CONFIRMED' END AS execution_state
      FROM handoffs h LEFT JOIN handoff_confirmations c ON h.id=c.id ORDER BY h.created_at DESC,h.id LIMIT 200`).all();}
  };
}
