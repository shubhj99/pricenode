import {randomUUID} from 'node:crypto';

const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
export function createLots(db,{transaction,audit}){
  db.exec(`CREATE TABLE IF NOT EXISTS sku_batches(
    batch_id TEXT PRIMARY KEY,sku_id TEXT NOT NULL REFERENCES products(sku),lot_code TEXT NOT NULL,
    stock_units REAL NOT NULL,expires_at_ist TEXT NOT NULL,cost_paise INTEGER NOT NULL,status TEXT NOT NULL,
    primary_lot INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS lots_by_sku ON sku_batches(sku_id);
    CREATE UNIQUE INDEX IF NOT EXISTS lots_primary ON sku_batches(sku_id) WHERE primary_lot=1;`);
  db.exec(`INSERT OR IGNORE INTO sku_batches
    SELECT 'primary:'||sku,sku,COALESCE(NULLIF(json_extract(metadata,'$.batch'),''),'Primary lot'),
    stock,expires_at,cost_paise,COALESCE(json_extract(metadata,'$.sale_status'),'saleable'),1
    FROM products WHERE expires_at IS NOT NULL`);
  return {
    project(products,now=new Date()){
      const bySku=new Map();
      for(const row of db.prepare('SELECT * FROM sku_batches ORDER BY expires_at_ist,batch_id').all()){
        const lots=bySku.get(row.sku_id)??[];
        lots.push(row);bySku.set(row.sku_id,lots);
      }
      return products.map(p=>{
        const lots=bySku.get(p.sku);
        if(!lots?.length)return p;
        const sellable=lots.filter(l=>l.status==='saleable'&&l.stock_units>0&&Date.parse(l.expires_at_ist)>now);
        return {...p,lots,stock:sellable.reduce((n,l)=>n+l.stock_units,0),
          expires_at:sellable[0]?.expires_at_ist??p.expires_at,cost_paise:sellable.length?Math.max(...sellable.map(l=>l.cost_paise)):p.cost_paise,
          lot_hold:lots.some(l=>l.stock_units>0&&(l.status!=='saleable'||Date.parse(l.expires_at_ist)<=now)),
          stock_at_cost_paise:sellable.reduce((n,l)=>n+l.cost_paise*l.stock_units,0)};
      });
    },
    syncPrimary(p){
      if(!p.expires_at){
        if(db.prepare('SELECT 1 FROM sku_batches WHERE sku_id=? AND primary_lot=0').get(p.sku))fail('Keep the primary expiry while additional lots exist.');
        db.prepare('DELETE FROM sku_batches WHERE sku_id=? AND primary_lot=1').run(p.sku);
        return;
      }
      db.prepare(`INSERT INTO sku_batches VALUES(?,?,?,?,?,?,?,1) ON CONFLICT(batch_id) DO UPDATE SET
        lot_code=excluded.lot_code,stock_units=excluded.stock_units,expires_at_ist=excluded.expires_at_ist,
        cost_paise=excluded.cost_paise,status=excluded.status`).run('primary:'+p.sku,p.sku,p.batch||'Primary lot',
        p.stock,p.expires_at,p.cost_paise,p.sale_status);
    },
    save(input){return transaction(()=>{
      const p=db.prepare('SELECT * FROM products WHERE sku=?').get(input.sku_id);
      if(!p||!p.expires_at)fail('Set an expiry on the SKU before adding a lot.');
      const lot=typeof input.lot_code==='string'?input.lot_code.trim():'';
      const expiry=input.expires_at_ist;
      if(!lot||lot.length>80||typeof expiry!=='string'||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(expiry)||
        !Number.isFinite(Date.parse(expiry))||!Number.isFinite(input.stock_units)||input.stock_units<0||input.stock_units>1e6||
        !Number.isSafeInteger(input.cost_paise)||input.cost_paise<0||input.cost_paise>p.mrp_paise||
        !['saleable','quarantined','recalled'].includes(input.status))fail('Enter a valid lot, stock, expiry, cost and sale status.');
      const old=input.batch_id&&db.prepare('SELECT * FROM sku_batches WHERE batch_id=? AND sku_id=?').get(input.batch_id,p.sku);
      if(input.batch_id&&!old)fail('Lot not found.',404);
      if(old?.primary_lot)fail('Edit the primary lot through the inventory record.',409);
      if(db.prepare('SELECT 1 FROM sku_batches WHERE sku_id=? AND lot_code=? AND batch_id<>?').get(p.sku,lot,old?.batch_id||''))
        fail('That lot code already exists for this SKU.',409);
      if(!old&&db.prepare('SELECT COUNT(*) n FROM sku_batches WHERE sku_id=?').get(p.sku).n>=100)fail('Each SKU can have up to 100 lots.');
      db.prepare(`INSERT INTO sku_batches VALUES(?,?,?,?,?,?,?,0) ON CONFLICT(batch_id) DO UPDATE SET
        lot_code=excluded.lot_code,stock_units=excluded.stock_units,expires_at_ist=excluded.expires_at_ist,
        cost_paise=excluded.cost_paise,status=excluded.status`).run(old?.batch_id??randomUUID(),p.sku,lot,input.stock_units,
        new Date(expiry).toISOString(),input.cost_paise,input.status);
      db.prepare('UPDATE products SET version=version+1 WHERE sku=?').run(p.sku);
      db.prepare("UPDATE proposals SET status='superseded' WHERE sku=? AND status='pending'").run(p.sku);
      audit('Inventory lot saved',p.sku+' · '+lot);
    })}
  };
}
