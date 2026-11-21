import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {marketUrl,parseOffer,robotsAllowed,createMarket,retailerPage} from './market.mjs';

const ikea='https://www.ikea.com/in/en/p/pokal-glass-clear-glass-60623185/';
const quick='https://bbnow.bigbasket.com/pd/40069116/amul-unsalted-butter-100-g-carton/';
const item={sku:'606.231.85',brand:{name:'IKEA'},name:'POKAL Glass - clear glass 35 cl (12 oz)','@type':'Product'};
const sale={'@type':'Offer',price:'99.50',priceCurrency:'INR',availability:'https://schema.org/InStock',url:ikea};
const page=offers=>'<script type="application/ld+json">'+JSON.stringify({...item,offers})+'</script>';
test('only supported public product paths can be fetched',()=>{
  for(const u of ['http://localhost/a',ikea+'?to=localhost',ikea.replace('www.ikea.com','www.ikea.com.evil.example'),ikea.replace('https://','https://user@')])assert.throws(()=>marketUrl(u));
  assert.equal(marketUrl(quick).href,quick);
});
test('page must have one exact in-stock INR offer',()=>{
  assert.equal(parseOffer(ikea,page(sale)).price_paise,9950);
  for(const offers of [[sale,sale],{...sale,priceCurrency:'USD'},{...sale,availability:'https://schema.org/OutOfStock'},{...sale,url:ikea.replace('60623185','99999999')}])assert.throws(()=>parseOffer(ikea,page(offers)));
  assert.throws(()=>parseOffer(quick,'<html>Sign in</html>'));
});
test('robots rules follow longest matching path and scanner-specific groups',()=>{
  assert.equal(robotsAllowed('User-agent: *\nDisallow: /in/*\nAllow: /in/en/p/',new URL(ikea)),true);
  assert.equal(robotsAllowed('User-agent: *\nAllow: /\nUser-agent: PriceNode\nDisallow: /',new URL(quick)),false);
});
test('scan stores matched observation once and rejects a different variant',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE products (sku TEXT PRIMARY KEY); INSERT INTO products VALUES (\'demo\')');
  const p={sku:'demo',category:'general',name:'IKEA POKAL Glass Clear Glass 35 cl',base_paise:12000,current_paise:12000,mrp_paise:15000,cost_paise:6500,stock:40,velocity:2,target_velocity:2};
  const market=createMarket(db,()=>[p],()=>({}),async()=>page(sale));
  const input={sku:'demo',url:ikea,confirmed:true};
  const result=await market.scan(input);
  assert.equal(result.observation.recommended_paise,9950);
  await market.scan(input);
  assert.equal(market.state().observations.length,1);
  const duplicate=createMarket(db,()=>[{...p,name:'IKEA POKAL Glass 27 cl'}],()=>({}),async()=>page(sale));
  await assert.rejects(duplicate.scan(input),/match/i);
  db.close();
});


test('retailer HTTP 403 and other HTTP failures have distinct error codes',async()=>{
  const url=new URL(ikea);
  for(const [status,code] of [[403,'MARKET_BLOCKED'],[503,'MARKET_HTTP']]){
    const read=async address=>address.pathname==='/robots.txt'?{status:404}:{status};
    await assert.rejects(retailerPage(url,read,new Map()),{code});
  }
});

test('unreadable or failed rescan supersedes a previous offer and elapsed advice expires',async()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec("CREATE TABLE products (sku TEXT PRIMARY KEY); INSERT INTO products VALUES ('demo')");
    const p={sku:'demo',category:'general',name:'IKEA POKAL Glass Clear Glass 35 cl',base_paise:12000,current_paise:12000,mrp_paise:15000,cost_paise:6500,stock:40,velocity:2,target_velocity:2};
    const input={sku:'demo',url:ikea,confirmed:true};
    const market=createMarket(db,()=>[p],()=>({}),async()=>page(sale));
    const {observation}=await market.scan(input);
    assert.equal(observation.advice_state,'current');
    assert.equal(Date.parse(observation.expires_at)-Date.parse(observation.observed_at),900000);
    db.prepare('UPDATE market_observations SET observed_at=?').run(new Date(Date.now()-900001).toISOString());
    const [expired]=market.state().observations;
    assert.equal(expired.advice_state,'expired');
    assert.equal(expired.recommended_paise,null);
    db.prepare('UPDATE market_observations SET observed_at=?').run(new Date(Date.now()-60001).toISOString());
    const unreadable=createMarket(db,()=>[p],()=>({}),async()=>'<html>unreadable</html>');
    await assert.rejects(unreadable.scan(input),{code:'MARKET_PARSE'});
    const [invalid]=unreadable.state().observations;
    assert.equal(invalid.advice_state,'invalidated');
    assert.equal(invalid.recommended_paise,null);
  }finally{db.close();}
});
