import test from 'node:test';
import assert from 'node:assert/strict';
import {neutralProfile,validateProfile,seasonalityAt,validatePlan,planActive,selectPlan,calendarParts} from './calendar.mjs';
import {recommend} from './policies.mjs';
import {createStore,createApp} from './server.mjs';
const friday=new Date('2026-11-13T15:30:00Z'); // Friday21:00 IST
const item={sku:'PLAN-1',name:'Planner test',category:'electronics',stock:10,velocity:1,target_velocity:1,base_paise:10000,mrp_paise:15000,cost_paise:5000,current_paise:10000,sale_status:'saleable'};
const plan={id:'PLAN',version:1,name:'Friday night',category:'electronics',sku:'',start_date:'2026-11-13',end_date:'2026-11-13',weekdays:[5],start_time:'20:00',end_time:'02:00',adjustment_pct:-10,priority:10,status:'approved'};
test('IST weekday windows include start, exclude end and carry overnight to starting date',()=>{
  const p=validatePlan(plan);assert.equal(planActive(p,new Date('2026-11-13T14:30:00Z')),true);
  assert.equal(planActive(p,new Date('2026-11-13T20:00:00Z')),true); // Saturday01:30 IST belongs Friday
  assert.equal(planActive(p,new Date('2026-11-13T20:30:00Z')),false); // Saturday02:00
  assert.equal(planActive(p,new Date('2026-11-14T15:30:00Z')),false);
  assert.equal(planActive({...p,start_time:'00:00',end_time:'00:00'},new Date('2026-11-13T18:29:59Z')),true);
  assert.equal(planActive({...p,start_time:'00:00',end_time:'00:00'},new Date('2026-11-13T18:30:00Z')),false);
  assert.throws(()=>validatePlan({...plan,start_date:'2026-02-30'}));assert.throws(()=>validatePlan({...plan,sku:123}));
});
test('seasonality multiplies calendar factors once and clamps extremes',()=>{
  const profile={...neutralProfile(),enabled:true,weekdays:[1,1,1,1,1,1.2,1],months:Array(12).fill(1),hour_bands:[{start:'20:00',end:'23:00',factor:1.1}],events:[{name:'Example event',start_date:'2026-11-13',end_date:'2026-11-14',factor:1.2}]};
  profile.months[10]=1.1;const valid=validateProfile(profile);assert.ok(Math.abs(seasonalityAt(valid,friday).factor-1.7424)<1e-10);
  assert.equal(seasonalityAt({...valid,enabled:false},friday).factor,1);
  assert.equal(seasonalityAt({...valid,weekdays:Array(7).fill(3),months:Array(12).fill(3)},friday).factor,3);
  assert.throws(()=>validateProfile({...profile,hour_bands:[...profile.hour_bands,{start:'21:00',end:'22:00',factor:1.1}]}),/overlap/);
  assert.throws(()=>validateProfile({...profile,events:[null]}));assert.throws(()=>validateProfile({...profile,weekdays:Array(7).fill(0)}));
});
test('priority conflict holds instead of selecting silently; category and SKU scope honored',()=>{
  assert.equal(selectPlan([plan,{...plan,id:'OTHER'}],item,friday).conflict.length,2);
  assert.equal(selectPlan([plan,{...plan,id:'OTHER',priority:11}],item,friday).plan.id,'OTHER');
  assert.equal(selectPlan([{...plan,sku:'SOMEONE-ELSE'}],item,friday).plan,null);
  assert.equal(recommend(item,friday,[],{plans:[plan,{...plan,id:'OTHER'}]}).blocked,true);
});
test('plans respect floor, MRP, pharma and perishable only-down restrictions',()=>{
  const context={profile:neutralProfile(),plans:[plan]};assert.equal(recommend(item,friday,[],context).price_paise,9000);
  assert.equal(recommend(item,friday,[],{plans:[{...plan,adjustment_pct:-60}]}).blocked,true);
  assert.equal(recommend({...item,category:'perishable',current_paise:8000,expires_at:'2026-11-14T12:00:00Z'},friday,[],{plans:[{...plan,category:'perishable'}]}).blocked,true);
  assert.equal(recommend({...item,category:'pharma',batch:'B',price_ceiling_paise:11000,expires_at:'2027-01-01T00:00:00Z'},friday,[],{plans:[{...plan,category:'pharma',adjustment_pct:5}]}).blocked,true);
});
test('planning preview is read-only, drafts excluded by default, and configuration invalidates pending approvals',()=>{
  const s=createStore(':memory:');try{
    s.upsert(item);const id=s.savePlan({...plan,id:undefined});
    const before=s.all()[0].current_paise;assert.equal(s.previewPlans(friday).rows[0].plan,null);assert.equal(s.previewPlans(friday,true).rows[0].price_paise,9000);assert.equal(s.all()[0].current_paise,before);
    assert.throws(()=>s.approvePlan(id,''));s.approvePlan(id,'Manager reviewed');assert.equal(s.previewPlans(friday).rows[0].price_paise,9000);
    s.cancelPlan(id,'Pause plan');assert.equal(s.previewPlans(friday).rows[0].plan,null);assert.throws(()=>s.approvePlan(id,'Again'));
    s.upsert({...item,velocity:3});s.evaluate();const q=s.state().proposals.find(p=>p.status==='pending');assert.ok(q);
    const profile=neutralProfile();profile.enabled=true;profile.weekdays=Array(7).fill(1.2);s.saveSeasonality(profile,'Assumed demo scenario');
    assert.throws(()=>s.decide(q.id,'approve','Stale'),/already/);assert.equal(s.planningState().seasonality.version,2);
    s.evaluate();const fresh=s.state().proposals.find(p=>p.status==='pending');assert.ok(fresh);s.decide(fresh.id,'approve','Current profile reviewed');
  }finally{s.close();}
});
test('planning API, synthetic provenance and malformed input responses',async()=>{
  const s=createStore(':memory:'),server=createApp(s);await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    s.upsert(item);const post=(path,body)=>fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    assert.equal((await post('/api/plans/save',{...plan,id:undefined})).status,200);
    assert.equal((await post('/api/seasonality',{profile:{},note:'Test'})).status,400);
    assert.equal((await fetch(origin+'/api/plans/preview?at=bad')).status,400);
    const preview=await(await fetch(origin+'/api/plans/preview?at='+encodeURIComponent(friday.toISOString())+'&drafts=1')).json();assert.equal(preview.rows[0].price_paise,9000);
    const generated=await(await fetch(origin+'/api/synthetic?seed=42&days=28')).json();assert.equal(generated.provenance.synthetic,true);assert.equal(generated.observations.length,34*28);
    assert.equal((await fetch(origin+'/api/synthetic?days=10000')).status,400);assert.equal(s.all().length,1);
    assert.equal((await fetch(origin+'/planner-ui.js')).status,200);
    const payload=await post('/api/zkong/preview',{agencyId:1,merchantId:2,storeId:3,attrCategory:'TemplateClass',attrName:'TemplateAttributes',skus:[item.sku]});assert.equal(payload.status,200);
    const hardware=await payload.json();assert.equal(hardware.mode,'dry_run');assert.equal(hardware.request.body.itemList[0].price,item.current_paise);assert.equal(hardware.request.body.itemList[0].attrName,'TemplateAttributes');
    assert.equal((await post('/api/zkong/preview',{storeId:3})).status,400);
  }finally{await new Promise(r=>server.close(r));s.close();}
});
