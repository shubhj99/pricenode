import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {seedDemoCatalog,demoHistory} from './demo-data.mjs';
import {simulateStrategy, ruleInputs, scenarioDefaults} from './strategy.mjs';
import {createMarket} from './market.mjs';
import {calendarParts} from './calendar.mjs';
import {calibratedQuote} from './calibration.mjs';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {buildAnalytics} from './analytics.mjs';
import {dirname} from 'node:path';
import {createPlanning} from './planning-store.mjs';
import {generateSynthetic} from './synthetic.mjs';
import {hardwarePreview} from './hardware-preview.mjs';
import {recommend, demoProducts, categories, saleBlock, policyVersion} from './policies.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
export function createStore(path = root+'data/pilot.sqlite',options={}) {
  if(path!==':memory:')mkdirSync(dirname(path),{recursive:true});
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS products (sku TEXT PRIMARY KEY, name TEXT NOT NULL, stock REAL NOT NULL,
    velocity REAL NOT NULL, target_velocity REAL NOT NULL, base_paise INTEGER NOT NULL, mrp_paise INTEGER NOT NULL,
    cost_paise INTEGER NOT NULL, current_paise INTEGER NOT NULL, expires_at TEXT, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, sku TEXT NOT NULL REFERENCES products(sku),
    product_version INTEGER NOT NULL, old_paise INTEGER NOT NULL, new_paise INTEGER NOT NULL, reason TEXT NOT NULL,
    status TEXT NOT NULL, created_at TEXT NOT NULL, decided_at TEXT, note TEXT);
    CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);`);
  // Additive migration preserves legacy inventory and the decision trail.
  const productColumns=new Set(db.prepare('PRAGMA table_info(products)').all().map(c=>c.name));
  const proposalColumns=new Set(db.prepare('PRAGMA table_info(proposals)').all().map(c=>c.name));
  db.exec('BEGIN IMMEDIATE');
  try {
    if(!productColumns.has('category')){
      db.exec("ALTER TABLE products ADD COLUMN category TEXT NOT NULL DEFAULT 'general'; ALTER TABLE products ADD COLUMN metadata TEXT NOT NULL DEFAULT '{}'; UPDATE products SET category='perishable' WHERE expires_at IS NOT NULL;");
    }
    if(!proposalColumns.has('policy_version'))db.exec("ALTER TABLE proposals ADD COLUMN category TEXT NOT NULL DEFAULT 'general'; ALTER TABLE proposals ADD COLUMN policy_version TEXT NOT NULL DEFAULT 'legacy'; UPDATE proposals SET category=(SELECT category FROM products WHERE products.sku=proposals.sku); UPDATE proposals SET status='superseded' WHERE status='pending';");
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');db.close();throw e;}
  const audit = (action, detail) => db.prepare('INSERT INTO audit(at,action,detail) VALUES(?,?,?)').run(new Date().toISOString(),action,detail);
  function transaction(fn) { db.exec('BEGIN IMMEDIATE'); try {const r=fn();db.exec('COMMIT');return r;} catch(e){db.exec('ROLLBACK');throw e;} }
  const hydrate=p=>{if(!p)return p;const {metadata,...rest}=p;return {...JSON.parse(metadata||'{}'),...rest};};
  const productLimit=options.demo&&!options.live?1000:500;
  const all = () => db.prepare('SELECT * FROM products ORDER BY sku LIMIT ?').all(productLimit).map(hydrate);
  const planning=createPlanning(db,{all,audit,transaction});
  function validate(x) {
    if(!x || typeof x !== 'object') throw bad('A product object is required');
    const existing=typeof x.sku==='string'?hydrate(db.prepare('SELECT * FROM products WHERE sku=?').get(x.sku.trim())):null;
    x={...existing,...x};
    const text=(key,max)=>{if(typeof x[key]!=='string'||!x[key].trim()||x[key].length>max)throw bad(`${key} is required (maximum ${max} characters)`);return x[key].trim();};
    const number=(key,max=10000000)=>{if(typeof x[key]!=='number'||!Number.isFinite(x[key])||x[key]<0||x[key]>max)throw bad(`${key} must be a number between 0 and ${max}`);return x[key];};
    const money=key=>{const n=number(key,1000000000); if(!Number.isSafeInteger(n))throw bad(`${key} must be integer paise`);return n;};
    const p={sku:text('sku',64),name:text('name',180),stock:number('stock',1000000),velocity:number('velocity',1000000),target_velocity:number('target_velocity',1000000),base_paise:money('base_paise'),mrp_paise:money('mrp_paise'),cost_paise:money('cost_paise')};
    if(options.live&&/^(DEMO|EXAMPLE)[-_.]/i.test(p.sku))throw bad('Demo/example SKUs cannot be imported into a Live Store workspace');
    if(!/^[A-Za-z0-9._-]+$/.test(p.sku))throw bad('SKU may contain letters, numbers, dots, underscores and hyphens');
    if(!p.base_paise||p.base_paise>p.mrp_paise||p.cost_paise>p.mrp_paise)throw bad('Base must be positive; base and cost must be at or below MRP');
    p.expires_at=null;
    if(x.expires_at){if(typeof x.expires_at!=='string'||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(x.expires_at)||!Number.isFinite(Date.parse(x.expires_at)))throw bad('Expiry must be an ISO timestamp with timezone');p.expires_at=new Date(x.expires_at).toISOString();}
    p.category=x.category??(p.expires_at?'perishable':'general');
    if(!Object.hasOwn(categories,p.category))throw bad('Choose perishable, apparel, electronics, pharma or general');
    for(const key of ['style_id','size','batch']){if(x[key]!=null&&typeof x[key]!=='string')throw bad(`${key} must be text`);p[key]=(x[key]||'').trim();if(p[key].length>80)throw bad(`${key} must be at most 80 characters`);}
    p.size=p.size.toUpperCase();
    for(const key of ['received_at','season_end_at']){p[key]=null;if(x[key]){if(typeof x[key]!=='string'||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(x[key])||!Number.isFinite(Date.parse(x[key])))throw bad(`${key} must be an ISO timestamp with timezone`);p[key]=new Date(x[key]).toISOString();}}
    if(p.received_at&&Date.parse(p.received_at)>Date.now())throw bad('Received date cannot be in the future');
    for(const key of ['competitor_paise','price_ceiling_paise']){p[key]=x[key]==null?null:money(key);if(p[key]===0)throw bad(`${key} must be positive or blank`);}
    p.lifecycle=x.lifecycle??'current';if(!['current','previous','discontinued'].includes(p.lifecycle))throw bad('Invalid model lifecycle');
    p.sale_status=x.sale_status??'saleable';if(!['saleable','quarantined','recalled'].includes(p.sale_status))throw bad('Invalid sale status');
    p.pricing_mode=x.pricing_mode??'dynamic';if(!['dynamic','manual'].includes(p.pricing_mode))throw bad('Invalid pricing mode');
    if(p.category==='perishable'&&!p.expires_at)throw bad('Perishables require expiry');
    if(p.category==='pharma'&&(!p.batch||!p.expires_at||!p.price_ceiling_paise))throw bad('Pharma requires batch, expiry and a retailer-entered price ceiling');
    return p;
  }
  function save(p) {
    const old=hydrate(db.prepare('SELECT * FROM products WHERE sku=?').get(p.sku));
    if(!old&&db.prepare('SELECT COUNT(*) AS total FROM products').get().total>=productLimit)throw bad(`This workspace supports up to ${productLimit} products`);
    if(old&&old.current_paise>p.mrp_paise)throw bad('MRP is below the saved current price. Resolve the store price before changing the price master.');
    const current=old?old.current_paise:p.base_paise;
    db.prepare(`INSERT INTO products(sku,name,stock,velocity,target_velocity,base_paise,mrp_paise,cost_paise,current_paise,expires_at)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(sku) DO UPDATE SET name=excluded.name,stock=excluded.stock,velocity=excluded.velocity,
      target_velocity=excluded.target_velocity,base_paise=excluded.base_paise,mrp_paise=excluded.mrp_paise,cost_paise=excluded.cost_paise,
      current_paise=excluded.current_paise,expires_at=excluded.expires_at,version=products.version+1`).run(p.sku,p.name,p.stock,p.velocity,p.target_velocity,p.base_paise,p.mrp_paise,p.cost_paise,current,p.expires_at);
    const metadata=Object.fromEntries(['style_id','size','batch','received_at','season_end_at','competitor_paise','price_ceiling_paise','lifecycle','sale_status','pricing_mode'].map(k=>[k,p[k]]));
    db.prepare('UPDATE products SET category=?,metadata=? WHERE sku=?').run(p.category,JSON.stringify(metadata),p.sku);
    db.prepare("UPDATE proposals SET status='superseded' WHERE sku=? AND status='pending'").run(p.sku);
    audit(old?'Product updated':'Product added',`${p.sku} · ${p.name} · ${categories[p.category].label}`);
  }
  return {db,all,...planning,
    seedDemo(anchor){
      if(!options.demo||options.live)throw bad('Demo workspace required',403);
      return transaction(()=>seedDemoCatalog(db,p=>save(validate(p)),audit,anchor));
    },
    demoHistory(category='all'){
      if(!options.demo||options.live)throw bad('Demo workspace required',403);
      if(category!=='all'&&!Object.hasOwn(categories,category))throw bad('Unknown category');
      return demoHistory(db,category);
    },
    simulate(input){
      const now=new Date();
      const midnight=new Date(calendarParts(now).date+'T00:00:00+05:30').toISOString();
      const approvals=db.prepare("SELECT sku FROM proposals WHERE status='approved' AND decided_at>=? AND decided_at<=?").all(midnight,now.toISOString());
      return simulateStrategy(all(),input,planning.planningContext(),approvals,now);
    },
    analytics(){return buildAnalytics(all(),db.prepare("SELECT category,status,created_at,decided_at FROM proposals WHERE status='pending' OR decided_at>=?").all(new Date(Date.now()-90*86400000).toISOString()),new Date(),planning.planningContext());},
    state(){const products=all(),now=new Date(),context=planning.planningContext();return {products,categories,policy_version:policyVersion,export_scope:products.map(p=>({sku:p.sku,exclusion:exportExclusion(p,now)})),proposals:db.prepare('SELECT p.*,i.name FROM proposals p JOIN products i ON p.sku=i.sku ORDER BY p.created_at DESC LIMIT 500').all(),audit:db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 100').all(),checks:products.flatMap(p=>{const sale=saleBlock(p,now),q=recommend(p,now,products);return sale||q.blocked&&p.stock?[{sku:p.sku,category:p.category,reason:sale||q.reason}]:[];})};},
    upsert(x){const p=validate(x);return transaction(()=>save(p));},
    import(rows){
      if(!Array.isArray(rows)||!rows.length||rows.length>500)throw bad('Supply 1–500 products');
      return transaction(()=>{
        const issues=[], products=[], skuRows=new Map();
        rows.forEach((input,index)=>{
          const row=index+1;
          try{
            const product=validate(input);
            products.push({product,row});
            const positions=skuRows.get(product.sku)??[];
            positions.push(row);
            skuRows.set(product.sku,positions);
          }catch(error){
            if(error.status!==400)throw error;
            issues.push({row,message:error.message});
          }
        });
        for(const positions of skuRows.values()){
          if(positions.length<2)continue;
          for(const row of positions)issues.push({row,message:'Duplicate SKUs in import'});
        }
        if(issues.length)throw importRejected(issues.sort((a,b)=>a.row-b.row));
        for(const {product,row} of products){
          try{save(product);}
          catch(error){
            if(error.status!==400)throw error;
            throw importRejected([{row,message:error.message}]);
          }
        }
      });
    },
    sample(category='perishable'){if(!['perishable','apparel','electronics','pharma'].includes(category))throw bad('Unsupported sample category');const rows=demoProducts(category),existing=all();if(rows.some(p=>existing.some(x=>x.sku===p.sku)))throw bad('These category samples are already loaded',409);this.import(rows);},
    evaluate(){return transaction(()=>{let count=0;const products=all(),now=new Date(),context=planning.planningContext();db.prepare("UPDATE proposals SET status='superseded' WHERE status='pending'").run();for(const p of products){const q=recommend(p,now,products,context);if(q.blocked||!p.stock||q.price_paise===p.current_paise)continue;db.prepare('INSERT INTO proposals(id,sku,product_version,old_paise,new_paise,reason,status,created_at,category,policy_version,planning_context) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),p.sku,p.version,p.current_paise,q.price_paise,q.reason,'pending',now.toISOString(),p.category,q.policy_version,JSON.stringify(q.planning_context));count++;}audit('Pricing evaluated',`${count} recommendations created · ${policyVersion} · manager approval required`);return count;});},
    decide(id,action,note){if(!['approve','reject'].includes(action))throw bad('Choose approve or reject');if(typeof note!=='string'||!note.trim()||note.length>500)throw bad('A decision note is required (maximum 500 characters)');return transaction(()=>{const q=db.prepare('SELECT * FROM proposals WHERE id=?').get(id);if(!q)throw bad('Recommendation not found',404);if(q.status!=='pending')throw bad('This recommendation has already been decided or superseded',409);const products=all(),p=products.find(p=>p.sku===q.sku);if(p.version!==q.product_version)throw bad('Inventory changed. Re-evaluate pricing first.',409);if(action==='approve'){const fresh=planning.plannedQuote(p,new Date(),products);if(q.policy_version!==policyVersion||fresh.blocked||fresh.price_paise!==q.new_paise||JSON.stringify(fresh.planning_context)!==q.planning_context)throw bad('Recommendation is no longer current. Re-evaluate pricing.',409);db.prepare('UPDATE products SET current_paise=?,version=version+1 WHERE sku=?').run(q.new_paise,p.sku);}db.prepare('UPDATE proposals SET status=?,decided_at=?,note=? WHERE id=?').run(action==='approve'?'approved':'rejected',new Date().toISOString(),note.trim(),id);audit(action==='approve'?'Price approved':'Price rejected',`${p.sku} · ${categories[p.category].label} · ${q.old_paise/100} → ${q.new_paise/100} INR · ${note.trim()}`);});},
    backup(){return {format:'pricenode-pilot-v2',policy_version:policyVersion,exported_at:new Date().toISOString(),products:all(),planning:planning.planningState(),proposals:db.prepare('SELECT * FROM proposals').all(),audit:db.prepare('SELECT * FROM audit').all()};},
    close(){db.close();}
  };
}
function bad(message,status=400){return Object.assign(new Error(message),{status});}
function importRejected(issues){
  return Object.assign(bad('Import rejected. No rows were saved.'),{code:'IMPORT_ROWS_REJECTED',issues});
}
function exportExclusion(product,now){
  if(product.sale_status&&product.sale_status!=='saleable')return 'restricted';
  if(product.expires_at&&Date.parse(product.expires_at)<=now.getTime())return 'expired';
  if(saleBlock(product,now)
    ||(product.category==='perishable'&&!product.expires_at)
    ||(product.expires_at&&!Number.isFinite(Date.parse(product.expires_at)))
    ||!Number.isSafeInteger(product.current_paise)||product.current_paise<=0||product.current_paise>product.mrp_paise)return 'invalid';
  return product.stock>0?null:'zero_stock';
}
const csvCell=x=>'"'+String(x??'').replace(/^[=+@\-\t\r]/,"'$&").replaceAll('"','""')+'"';
export function createApp(store=createStore(),port=4173,options={}){
  const market=createMarket(store.db,store.all,store.planningContext);
  const server=http.createServer(async(req,res)=>{
    const requestId=randomUUID();
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store');res.setHeader('X-Frame-Options','DENY');
    const host=`127.0.0.1:${server.address().port}`;
    try{
      if(req.headers.host!==host&&req.headers.host!==`localhost:${server.address().port}`)throw bad('Invalid host',403);
      if(options.token&&req.headers['x-pricenode-token']!==options.token)throw bad('Desktop session required',403);
      const url=new URL(req.url,`http://${host}`), path=url.pathname;
      if(req.method==='POST'){
        if(req.headers.origin&&!['http://'+host,`http://localhost:${server.address().port}`].includes(req.headers.origin))throw bad('Cross-origin request blocked',403);
        if(req.headers['sec-fetch-site']==='cross-site')throw bad('Cross-site request blocked',403);
        if(!req.headers['content-type']?.startsWith('application/json'))throw bad('Use application/json',415);
        let data='';for await(const chunk of req){data+=chunk;if(Buffer.byteLength(data)>1000000)throw bad('Request too large',413);}
        let body;try{body=JSON.parse(data);}catch{throw bad('Invalid JSON');}
        if(!body||typeof body!=='object'||Array.isArray(body))throw bad('A JSON object is required');
        if(path==='/api/market/scan')return json(res,200,await market.scan(body));
        if(path==='/api/products')store.upsert(body);
        else if(path==='/api/import')store.import(body.products);
        else if(path==='/api/sample'){if(options.live)throw bad('Category samples are disabled in Live Store',403);store.sample(body.category);}
        else if(path==='/api/strategy/simulate')return json(res,200,store.simulate(body));
        else if(path==='/api/evaluate')store.evaluate();
        else if(path==='/api/decide')store.decide(body.id,body.action,body.note);
        else if(path==='/api/plans/save')store.savePlan(body);
        else if(path==='/api/plans/approve')store.approvePlan(body.id,body.note);
        else if(path==='/api/plans/cancel')store.cancelPlan(body.id,body.note);
        else if(path==='/api/seasonality')store.saveSeasonality(body.profile,body.note);
        else if(path==='/api/calibration/quote'){const product=store.all().find(p=>p.sku===body.sku);if(!product)throw bad('SKU not found',404);return json(res,200,calibratedQuote(body.rows,product,body,store.planningContext()));}
        else if(path==='/api/zkong/preview')return json(res,200,hardwarePreview(store.all(),body));
        else throw bad('Not found',404);
        json(res,200,{ok:true});
      }else if(req.method==='GET'){
        if(path==='/api/market')return json(res,200,market.state());
        if(path==='/api/state')return json(res,200,{...store.state(),workspace:options.workspace||'browser'});
        if(path==='/api/strategy')return json(res,200,{ruleInputs,scenarioDefaults,categories,products:store.all().map(({sku,name,category})=>({sku,name,category}))});
        if(path==='/api/demo-history')return json(res,200,store.demoHistory(url.searchParams.get('category')??'all'));
        if(path==='/api/demo-history.csv'){
          if(options.workspace!=='demo'||options.live)throw bad('Sales history is available in Demo',403);
          const category=url.searchParams.get('category')||'all';
          if(category!=='all'&&!Object.hasOwn(categories,category))throw bad('Unknown category');
          const fields=['date','sku','category','units','price_paise','revenue_paise','contribution_paise','stockout'];
          const filter=category==='all'?'':' WHERE category=?';
          const query=store.db.prepare('SELECT '+fields.join(',')+' FROM demo_sales'+filter+' ORDER BY date,sku');
          const records=query.iterate(...(category==='all'?[]:[category]));
          function* lines(){
            yield fields.join(',')+'\r\n';
            let chunk='';
            for(const record of records){
              chunk+=fields.map(key=>csvCell(record[key])).join(',')+'\r\n';
              if(chunk.length>=65536){yield chunk;chunk='';}
            }
            if(chunk)yield chunk;
          }
          res.setHeader('Content-Type','text/csv; charset=utf-8');
          res.setHeader('Content-Disposition','attachment; filename="pricenode-synthetic-'+category+'-history.csv"');
          try{await pipeline(Readable.from(lines()),res);}catch(error){if(!res.destroyed)throw error;}
          return;
        }
        if(path==='/api/analytics')return json(res,200,store.analytics());
        if(path==='/api/planning')return json(res,200,store.planningState());
        if(path==='/api/plans/preview'){
          const text=url.searchParams.get('at');
          if(text&&!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(text))throw bad('Preview timestamp requires an ISO timezone');
          const at=text?new Date(text):new Date();if(!Number.isFinite(at.getTime()))throw bad('Invalid preview timestamp');
          return json(res,200,store.previewPlans(at,url.searchParams.get('drafts')==='1'));
        }
        if(path==='/api/synthetic'){
          const seed=Number(url.searchParams.get('seed')??42),days=Number(url.searchParams.get('days')??90);
          if(!Number.isInteger(seed)||seed<0||seed>4294967295||!Number.isInteger(days)||days<28||days>180)throw bad('Use an integer seed 0–4294967295 and 28–180 days');
          return json(res,200,generateSynthetic({seed,days}));
        }
        if(path==='/api/backup'){res.setHeader('Content-Disposition','attachment; filename="pricenode-backup.json"');return json(res,200,store.backup());}
        if(path==='/api/export'){const category=url.searchParams.get('category');if(category&&!Object.hasOwn(categories,category))throw bad('Unknown category');res.setHeader('Content-Type','text/csv; charset=utf-8');res.setHeader('Content-Disposition','attachment; filename="pricenode-saved-prices.csv"');const now=new Date();return res.end('\ufeffsku,item_name,category,price_inr,mrp_inr,expires_at,batch,style_id,size,execution_status\r\n'+store.all().filter(p=>(!category||p.category===category)&&!exportExclusion(p,now)).map(p=>[p.sku,p.name,p.category,(p.current_paise/100).toFixed(2),(p.mrp_paise/100).toFixed(2),p.expires_at,p.batch,p.style_id,p.size,'manual_execution_required'].map(csvCell).join(',')).join('\r\n'));}
        if(path==='/api/template'){res.setHeader('Content-Type','text/csv; charset=utf-8');res.setHeader('Content-Disposition','attachment; filename="pricenode-multi-category-template.csv"');return res.end(readFileSync(root+'example-import.csv'));}
        const files={'/execution.css':['execution.css','text/css'],'/market-console.js':['market-console.js','text/javascript'],'/market-console.css':['market-console.css','text/css'],'/fonts/inter.ttf':['fonts/inter.ttf','font/ttf'],'/fonts/instrument-serif.ttf':['fonts/instrument-serif.ttf','font/ttf'],'/fonts/ibm-plex-mono.ttf':['fonts/ibm-plex-mono.ttf','font/ttf'],'/workspace-theme.css':['workspace-theme.css','text/css'],'/strategy-ui.js':['strategy-ui.js','text/javascript'],'/strategy.css':['strategy.css','text/css'],'/calibration-ui.js':['calibration-ui.js','text/javascript'],'/':['index.html','text/html'],'/workspace.js':['workspace.js','text/javascript'],'/analytics-ui.js':['analytics-ui.js','text/javascript'],'/planner-ui.js':['planner-ui.js','text/javascript'],'/planner.css':['planner.css','text/css'],'/analytics.css':['analytics.css','text/css'],'/style.css':['style.css','text/css'],'/categories.css':['categories.css','text/css'],'/original-demo.html':['original-demo.html','text/html']};
        if(!files[path])throw bad('Not found',404);
        if(path!=='/original-demo.html')res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
        res.setHeader('Content-Type',files[path][1]+'; charset=utf-8');res.end(readFileSync(root+'public/'+files[path][0]));
      }else throw bad('Method not allowed',405);
    }catch(error){
      if(!error.status)console.error(requestId,error);
      const details=error.status&&error.code==='IMPORT_ROWS_REJECTED'?{code:error.code,issues:error.issues}:
        error.status&&typeof error.code==='string'&&error.code.startsWith('MARKET_')?{code:error.code}:{};
      json(res,error.status||500,{error:error.status?error.message:'Server error',requestId,...details});
    }
  });
  server.requestTimeout=10000;server.headersTimeout=15000;
  return server;
}
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
if(process.argv[1]===fileURLToPath(import.meta.url)){const port=Number(process.env.PORT||4173);createApp().listen(port,'127.0.0.1',()=>console.log(`PriceNode pilot: http://127.0.0.1:${port}`));}
