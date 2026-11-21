import {generateSynthetic} from './synthetic.mjs';

const DAY=86_400_000;
const SEED=5683;
export const DEMO_DAYS=180;
const definitions={
  perishable:[
    ['Apples, Kinnaur',170],['Bananas, Robusta',62],['Pomegranate, Bhagwa',200],['Guava, pink',100],['Papaya, red lady',68],
    ['Oranges, Nagpur',90],['Pears, green',160],['Grapes, seedless',120],['Tomatoes, hybrid',40],['Carrots, red',58],
    ['Okra',64],['Cucumber',45],['French beans',76],['Capsicum, green',72],['Beetroot',56],
    ['Spinach',55],['Potatoes, baby',65],['Onions, red',42],['Cauliflower',52],['Sweet potato',85]],
  apparel:[
    ['Cotton crew tee',499],['Linen blend shirt',1499],['Straight leg jeans',1799],['Tapered chinos',1399],['Rib knit polo',899],
    ['Fleece sweatshirt',1199],['Cotton kurta',999],['Joggers',1099],['Hooded jacket',1999],['Oxford shirt',1299]],
  electronics:[
    ['Wireless mouse',499],['Mechanical keyboard',2599],['USB-C hub',1499],['Webcam',1999],['Portable speaker',1499],
    ['Over-ear headphones',2299],['True wireless earbuds',1699],['Phone power bank',1199],['Wall charger',699],['HDMI capture card',1999],
    ['Bluetooth soundbar',4499],['Fitness tracker',2199],['Reading lamp',899],['Desk microphone',2499],['Digital alarm clock',799],
    ['Travel adapter',999],['Wi-Fi extender',1899],['Document scanner',8499],['Portable projector',12499],['Game controller',2299]],
  pharma:[
    ['Sterile gauze pad, 5 cm',8],['Sterile gauze pad, 10 cm',13],['Adhesive dressing, small',6],['Adhesive dressing, large',10],['Crepe bandage, 5 cm',49],
    ['Crepe bandage, 10 cm',79],['Microporous tape, 1 inch',45],['Microporous tape, 2 inch',70],['Non-woven swab',4],['Saline wipe',6],
    ['Cold compress',55],['Eye pad, sterile',18],['Cotton roll, 25 g',24],['Cotton roll, 50 g',40],['Finger dressing',15],
    ['Disposable face mask',5],['Ear plugs, foam pair',15],['Examination gloves, pair M',12],['Examination gloves, pair L',12],['Triangular bandage',49]],
  general:[
    ['Basmati rice, 1 kg',130],['Whole wheat atta, 1 kg',54],['Masoor dal, 500 g',64],['Chana dal, 500 g',59],['Rolled oats, 500 g',99],
    ['Black tea, 250 g',140],['Instant coffee, 50 g',129],['Sunflower oil, 1 L',149],['Mustard oil, 1 L',169],['Iodised salt, 1 kg',28],
    ['Jaggery, 500 g',55],['Cumin seeds, 100 g',65],['Poha, 500 g',42],['Dish soap, 250 ml',59],['Laundry powder, 500 g',85],
    ['Floor cleaner, 500 ml',79],['Kitchen towels, roll',65],['Bath soap, 100 g',45],['Paper tissues, box',55],['Food wrap, roll',69]]
};

export function demoCatalog(anchor){
  const at=offset=>new Date(anchor.getTime()+offset*DAY).toISOString();
  const products=[];
  for(const [category,families] of Object.entries(definitions)){
    for(const [index,[family,unitPrice]] of families.entries()){
      for(let i=0;i<(category==='apparel'?10:5);i++){
        const style='Collection '+(index+1)+' '+(i<5?'Indigo':'Sand');
        const size=['XS','S','M','L','XL'][i%5];
        let variant,price=unitPrice;
        if(category==='apparel')variant=(i<5?'Indigo':'Sand')+' / '+size;
        else if(category==='electronics'){
          variant=['A10','A20','M10','M20','Pro'][i];
          price=Math.round(price*[1,1.15,1.28,1.4,1.65][i]);
        }else if(category==='perishable'){
          variant=['250 g','500 g','750 g','1 kg','2 kg'][i];
          price=Math.max(1,Math.round(price*[0.25,0.5,0.75,1,1.92][i]));
        }else{
          const pack=[1,2,3,5,10][i];
          variant='pack of '+pack;
          price=Math.round(price*pack*(1-i*0.0125));
        }
        const seq=products.length;
        const stock=category==='electronics'?8+seq%24:30+seq%93;
        const velocity=category==='electronics'?.08+(seq%9)*.03:category==='apparel'?.18+(seq%9)*.02:.4+(seq%27)*.13;
        products.push({sku:'DEMO-'+category.toUpperCase()+'-C'+String(index+1).padStart(2,'0')+'-'+(i+1),
          name:family+' · '+variant,category,stock,velocity,target_velocity:Number((velocity*1.12).toFixed(3)),
          base_paise:price*100,cost_paise:Math.round(price*(category==='apparel'?.48:.68))*100,mrp_paise:Math.ceil(price*1.15)*100,
          expires_at:category==='perishable'?at((seq%27+1)/4):category==='pharma'?at(15+seq%350):null,
          ...(category==='apparel'?{style_id:style,size,season_end_at:at(4+seq%90)}:{}),
          ...(category==='pharma'?{price_ceiling_paise:price*100,batch:'SYN-'+(1000+seq)}:{}),
          ...(category==='electronics'?{lifecycle:['current','current','current','previous','discontinued'][i]}:{}),
          received_at:at(-(10+seq%150))});
      }
    }
  }
  // Two exact packs also serve as product-page mappings in the market scanner.
  Object.assign(products.find(p=>p.sku==='DEMO-PERISHABLE-C01-1'),{
    name:'Amul Unsalted Butter 100 g Carton',base_paise:6200,cost_paise:4800,mrp_paise:6800});
  Object.assign(products.find(p=>p.sku==='DEMO-ELECTRONICS-C01-1'),{
    name:'boAt Airdopes 141 Black',base_paise:139900,cost_paise:85000,mrp_paise:399000});
  products.find(p=>p.sku==='DEMO-GENERAL-C05-1').name='IKEA POKAL Glass Clear Glass 35 cl';
  return products;
}

export function seedDemoCatalog(db,saveNew,audit,anchor=new Date()){
  db.exec(`CREATE TABLE IF NOT EXISTS demo_editions (edition TEXT PRIMARY KEY, start_date TEXT NOT NULL, end_date TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS demo_sales (sku TEXT REFERENCES products(sku), date TEXT, category TEXT NOT NULL, units INTEGER NOT NULL,
    price_paise INTEGER NOT NULL, revenue_paise INTEGER NOT NULL, contribution_paise INTEGER NOT NULL, stockout INTEGER NOT NULL,
    PRIMARY KEY (sku,date)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS demo_category_date ON demo_sales(category,date);`);
  if(db.prepare("SELECT 1 FROM demo_editions WHERE edition='catalog-1'").get())return false;
  const end=new Date(anchor.getTime()+19800000-DAY).toISOString().slice(0,10);
  const start=new Date(Date.parse(end)-(DEMO_DAYS-1)*DAY).toISOString().slice(0,10);
  const products=demoCatalog(anchor);
  const count=new Set(products.map(p=>p.sku)).size;
  if(count!==500)throw Error('Demo catalog identifiers must be unique');
  const existing=new Set(db.prepare('SELECT sku FROM products').all().map(p=>p.sku));
  if(products.some(p=>existing.has(p.sku)))throw Error('Demo catalog SKU conflicts with existing inventory; original records preserved');
  for(const p of products)saveNew(p);
  const {observations}=generateSynthetic({seed:SEED,days:DEMO_DAYS,startDate:start,products});
  const insert=db.prepare('INSERT INTO demo_sales VALUES(?,?,?,?,?,?,?,?)');
  for(const r of observations)insert.run(r.sku,r.date,r.category,r.units,r.price_paise,r.revenue_paise,r.contribution_paise,Number(r.stockout));
  db.prepare('INSERT INTO demo_editions VALUES(?,?,?)').run('catalog-1',start,end);
  audit('Demo catalog loaded',count+' synthetic SKUs and '+observations.length+' daily sales observations');
  return true;
}

export function demoHistory(db,category){
  const days=db.prepare(`SELECT date,COUNT(*) AS sku_count,SUM(units) AS units,SUM(revenue_paise) AS revenue_paise,
    SUM(contribution_paise) AS contribution_paise,SUM(stockout) AS stockout_skus FROM demo_sales
    ${category==='all'?'':'WHERE category=?'} GROUP BY date ORDER BY date`).all(...(category==='all'?[]:[category]));
  return {days,sku_count:days[0]?.sku_count??0,synthetic:true,seed:SEED};
}
