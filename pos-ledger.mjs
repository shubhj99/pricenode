import {calendarParts,validDate} from './calendar.mjs';

const DAY=86400000;
const dateAt=n=>new Date(n).toISOString().slice(0,10);
const bad=(message,status=400,details={})=>Object.assign(Error(message),{status,...details});
const integer=(value,max)=>Number.isSafeInteger(value)&&value>=0&&value<=max;
const dateValid=value=>validDate(value)&&value>='2000-01-01'&&value<='2099-12-31';

export function createPosLedger(db,{transaction,audit,all,live}){
  if(!live)return null;
  db.exec(`CREATE TABLE IF NOT EXISTS pos_daily (
    date TEXT NOT NULL, sku TEXT NOT NULL REFERENCES products(sku),
    units INTEGER NOT NULL, revenue_paise INTEGER NOT NULL, closing_stock INTEGER,
    PRIMARY KEY(date,sku)
  ) WITHOUT ROWID`);
  db.exec(`CREATE TABLE IF NOT EXISTS actual_sales(
    date_ist TEXT NOT NULL,sku TEXT NOT NULL REFERENCES products(sku),units_sold INTEGER NOT NULL,
    revenue_paise INTEGER NOT NULL,avg_price_paise INTEGER,is_promo INTEGER,is_stockout INTEGER,
    PRIMARY KEY(date_ist,sku)
  ) WITHOUT ROWID;
  INSERT OR IGNORE INTO actual_sales(date_ist,sku,units_sold,revenue_paise,avg_price_paise)
    SELECT date,sku,units,revenue_paise,CASE WHEN units>0 THEN round(1.0*revenue_paise/units) END FROM pos_daily;`);
  const actualColumns=new Set(db.prepare('PRAGMA table_info(actual_sales)').all().map(row=>row.name));
  for(const field of ['cogs_paise','waste_units','waste_cost_paise']){
    if(!actualColumns.has(field))db.exec('ALTER TABLE actual_sales ADD COLUMN '+field+' INTEGER');
  }
  const writeActual=db.prepare(`INSERT INTO actual_sales VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(date_ist,sku) DO UPDATE SET units_sold=excluded.units_sold,revenue_paise=excluded.revenue_paise,
    avg_price_paise=excluded.avg_price_paise,is_promo=excluded.is_promo,is_stockout=excluded.is_stockout,
    cogs_paise=excluded.cogs_paise,waste_units=excluded.waste_units,waste_cost_paise=excluded.waste_cost_paise
    WHERE units_sold<>excluded.units_sold OR revenue_paise<>excluded.revenue_paise OR avg_price_paise IS NOT excluded.avg_price_paise
      OR is_promo IS NOT excluded.is_promo OR is_stockout IS NOT excluded.is_stockout
      OR cogs_paise IS NOT excluded.cogs_paise OR waste_units IS NOT excluded.waste_units OR waste_cost_paise IS NOT excluded.waste_cost_paise`);
  const write=db.prepare(`INSERT INTO pos_daily VALUES (?,?,?,?,?)
    ON CONFLICT(date,sku) DO UPDATE SET units=excluded.units,revenue_paise=excluded.revenue_paise,
    closing_stock=excluded.closing_stock WHERE units<>excluded.units OR revenue_paise<>excluded.revenue_paise
    OR closing_stock IS NOT excluded.closing_stock`);
  return {
    import(rows,now=new Date()){
      if(!Array.isArray(rows)||!rows.length||rows.length>5000)throw bad('Supply 1–5,000 daily POS rows per import.');
      const normalized=rows.map(row=>row&&Object.hasOwn(row,'date_ist')?{
        ...row,date:row.date_ist,units:row.units_sold,checked:true
      }:row);
      return transaction(()=>{
        const known=new Set(all().map(p=>p.sku)),seen=new Set(),issues=[],today=calendarParts(now).date;
        for(const [index,row] of normalized.entries()){
          let message;
          if(!row||!known.has(row.sku))message='SKU must already exist in Live Store.';
          else if(!dateValid(row.date)||row.date>=today)message='Use a completed IST store date in YYYY-MM-DD format.';
          else if(!integer(row.units,1e6)||!integer(row.revenue_paise,1e9)||row.units===0&&row.revenue_paise!==0)
            message='Use nonnegative integer units and revenue_paise. Zero units require zero revenue.';
          else if(row.checked&&(!integer(row.avg_price_paise,1e9)||row.units>0&&row.avg_price_paise===0||
            typeof row.is_promo!=='boolean'||typeof row.is_stockout!=='boolean'))
            message='Supply integer average price and true/false promo and stockout flags.';
          else if(['cogs_paise','waste_units','waste_cost_paise'].some(key=>row[key]!=null&&!integer(row[key],1e9)))
            message='Optional observed cost and waste values must be nonnegative integers.';
          else if(row.closing_stock!=null&&!integer(row.closing_stock,1e6))message='Closing stock must be a nonnegative integer or blank.';
          else{
            const key=row.date+'/'+row.sku;
            if(seen.has(key))message='Duplicate SKU and date in this file.';
            seen.add(key);
          }
          if(message)issues.push({row:index+1,message});
        }
        if(issues.length)throw bad('POS import rejected. No rows were saved.',400,{code:'IMPORT_ROWS_REJECTED',issues});
        let changed=0;
        for(const row of normalized){
          const updated=write.run(row.date,row.sku,row.units,row.revenue_paise,row.closing_stock??null).changes;
          const previous=db.prepare('SELECT is_promo,is_stockout,cogs_paise,waste_units,waste_cost_paise FROM actual_sales WHERE date_ist=? AND sku=?').get(row.date,row.sku);
          const actual=writeActual.run(row.date,row.sku,row.units,row.revenue_paise,
            row.avg_price_paise??(row.units?Math.round(row.revenue_paise/row.units):null),
            row.checked?+row.is_promo:previous?.is_promo??null,row.checked?+row.is_stockout:previous?.is_stockout??null,
            row.cogs_paise??previous?.cogs_paise??null,row.waste_units??previous?.waste_units??null,row.waste_cost_paise??previous?.waste_cost_paise??null).changes;
          changed+=Math.max(updated,actual);
        }
        if(changed)audit('POS history imported',changed+' daily SKU records added or updated');
        return {received:rows.length,changed};
      });
    },
    history(now){
      const today=calendarParts(now).date;
      return db.prepare(`SELECT date_ist AS date,sku,units_sold AS units,revenue_paise,cogs_paise,
        MAX(1,COALESCE(avg_price_paise,1)) AS price_paise FROM actual_sales WHERE date_ist>=? AND date_ist<?`)
        .all(dateAt(Date.parse(today)-30*DAY),today);
    },
    report(end,days,category,now=new Date()){
      if(![7,28,84].includes(days)||!dateValid(end)||end>=calendarParts(now).date)throw bad('Choose a completed IST date and a supported period.');
      const endTime=Date.parse(end),start=dateAt(endTime-(days-1)*DAY),baseEnd=dateAt(endTime-days*DAY),baseStart=dateAt(endTime-(2*days-1)*DAY);
      const selected=all().filter(p=>category==='all'||category===p.category);
      const skus=new Set(selected.map(p=>p.sku));
      const rows=db.prepare('SELECT led.*,a.cogs_paise,a.waste_units,a.waste_cost_paise FROM pos_daily led LEFT JOIN actual_sales a ON a.date_ist=led.date AND a.sku=led.sku WHERE led.date BETWEEN ? AND ? ORDER BY led.date').all(baseStart,end);
      const period=(from,to)=>{
        const result={from,to,days,expected_rows:days*skus.size,rows:0,days_present:0,sku_count:0,units:0,revenue_paise:0,stock_rows:0,closing_stock_at_end:0,closing_stock_skus:0};
        const dates=new Set(),covered=new Set();
        let cost=0,waste=0,wasteCost=0,costCount=0,wasteCount=0,wasteCostCount=0;
        for(const r of rows){
          if(r.date<from||r.date>to||!skus.has(r.sku))continue;
          result.rows++;
          result.units+=r.units;
          result.revenue_paise+=r.revenue_paise;
          dates.add(r.date);covered.add(r.sku);
          if(r.cogs_paise!=null){costCount++;cost+=r.cogs_paise;}
          if(r.waste_units!=null){wasteCount++;waste+=r.waste_units;}
          if(r.waste_cost_paise!=null){wasteCostCount++;wasteCost+=r.waste_cost_paise;}
          if(r.closing_stock!=null){
            result.stock_rows++;
            if(r.date===to){result.closing_stock_at_end+=r.closing_stock;result.closing_stock_skus++;}
          }
        }
        const complete=result.expected_rows>0&&result.rows===result.expected_rows;
        return {...result,days_present:dates.size,sku_count:covered.size,
          contribution_paise:complete&&costCount===result.rows?result.revenue_paise-cost:null,
          waste_units:complete&&wasteCount===result.rows?waste:null,
          waste_cost_paise:complete&&wasteCostCount===result.rows?wasteCost:null};
      };
      const actual=period(start,end),baseline=period(baseStart,baseEnd);
      const comparable=actual.expected_rows>0&&actual.rows===actual.expected_rows&&baseline.rows===baseline.expected_rows;
      return {source:'observed_pos',baseline,actual,delta:comparable?{units:actual.units-baseline.units,revenue_paise:actual.revenue_paise-baseline.revenue_paise}:null};
    }
  };
}
