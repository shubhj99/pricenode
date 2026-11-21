import {createStore} from './server.mjs';
import {demoProducts} from './policies.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
const store=createStore(':memory:');
try{
  const source=['perishable','apparel','electronics','pharma'].flatMap(c=>demoProducts(c));
  const products=Array.from({length:500},(_,i)=>({...source[i%source.length],sku:`BENCH-${i}`,style_id:`STYLE-${Math.floor(i/34)}`}));
  store.import(products);store.previewPlans();
  const samples=[];for(let i=0;i<20;i++){const start=performance.now();const p=store.previewPlans();if(p.rows.length!==500)throw Error('Benchmark row count mismatch');samples.push(performance.now()-start);}
  samples.sort((a,b)=>a-b);
  const result={scope:'Local in-memory 500-SKU point-in-time preview, neutral profile; not end-to-end UI latency',node:process.version,platform:process.platform,iterations:20,sku_count:500,median_ms:samples[10],p95_ms:samples[18],max_ms:samples[19],at:new Date().toISOString()};
  mkdirSync('test-artifacts',{recursive:true});writeFileSync('test-artifacts/planning-benchmark.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{store.close();}
