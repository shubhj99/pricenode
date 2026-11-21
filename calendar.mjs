// Explicit IST calendar features. No timezone dependence on the host machine.
export const TIMEZONE='Asia/Kolkata';
const DAY=86400000;
export const neutralProfile=()=>({enabled:false,weekdays:Array(7).fill(1),months:Array(12).fill(1),hour_bands:[],events:[],elasticity:-1.5,version:1});
export function fail(message,status=400){return Object.assign(new Error(message),{status});}
export function validDate(value){return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;}
export function clock(value,end=false){if(end&&value==='24:00')return 1440;if(typeof value!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))throw fail('Time must be HH:mm (24:00 allowed only at window end)');return Number(value.slice(0,2))*60+Number(value.slice(3));}
export function calendarParts(now){if(!(now instanceof Date)||!Number.isFinite(now.getTime()))throw fail('A valid evaluation timestamp is required');const d=new Date(now.getTime()+330*60000);return {date:d.toISOString().slice(0,10),weekday:d.getUTCDay(),month:d.getUTCMonth(),minute:d.getUTCHours()*60+d.getUTCMinutes()};}
export function inWindow(minute,start,end){return start===end?start===0:start<end?minute>=start&&minute<end:minute>=start||minute<end;}
export function validateProfile(input){
  if(!input||typeof input!=='object'||typeof input.enabled!=='boolean')throw fail('Profile needs enabled true/false');
  const factor=x=>{if(typeof x!=='number'||!Number.isFinite(x)||x<0.25||x>3)throw fail('Calendar factors must be numbers from 0.25 to 3');return x;};
  const list=(key,n)=>{if(!Array.isArray(input[key])||input[key].length!==n)throw fail(`${key} must have ${n} factors`);return input[key].map(factor);};
  const profile={enabled:input.enabled,weekdays:list('weekdays',7),months:list('months',12),hour_bands:[],events:[]};
  profile.elasticity=input.elasticity??-1.5;if(typeof profile.elasticity!=='number'||!Number.isFinite(profile.elasticity)||profile.elasticity< -5||profile.elasticity> -0.1)throw fail('Scenario elasticity must be from -5 to -0.1');
  if(!Array.isArray(input.hour_bands)||input.hour_bands.length>24||!Array.isArray(input.events)||input.events.length>40)throw fail('Use at most 24 time bands and 40 events');
  const occupied=new Set();
  profile.hour_bands=input.hour_bands.map(b=>{if(!b||typeof b!=='object')throw fail('Each time band must be an object');const start=clock(b.start),end=clock(b.end,true);if(start===end&&start!==0)throw fail('Equal times are allowed only for 00:00 full-day windows');for(let m=0;m<1440;m++)if(inWindow(m,start,end)){if(occupied.has(m))throw fail('Seasonality time bands must not overlap');occupied.add(m);}return {start:b.start,end:b.end,factor:factor(b.factor)};});
  profile.events=input.events.map(e=>{if(!e||typeof e.name!=='string'||!e.name.trim()||e.name.length>100||!validDate(e.start_date)||!validDate(e.end_date)||e.end_date<e.start_date)throw fail('Each event needs a name and valid inclusive date range');return {name:e.name.trim(),start_date:e.start_date,end_date:e.end_date,factor:factor(e.factor)};});
  return profile;
}
export function seasonalityAt(profile,now){
  if(!profile?.enabled)return {factor:1,raw_factor:1,components:{weekday:1,month:1,time:1,events:[]},assumed:true};
  const p=calendarParts(now),band=profile.hour_bands.find(b=>inWindow(p.minute,clock(b.start),clock(b.end,true))),events=profile.events.filter(e=>p.date>=e.start_date&&p.date<=e.end_date);
  const components={weekday:profile.weekdays[p.weekday],month:profile.months[p.month],time:band?.factor??1,events:events.map(e=>({name:e.name,factor:e.factor}))};
  const raw=components.weekday*components.month*components.time*events.reduce((a,e)=>a*e.factor,1);
  return {factor:Math.max(0.25,Math.min(3,raw)),raw_factor:raw,components,assumed:true};
}
export function validatePlan(input){
  if(!input||typeof input!=='object')throw fail('A price plan object is required');
  if(typeof input.name!=='string'||!input.name.trim()||input.name.length>100)throw fail('Plan name is required (maximum 100 characters)');
  if(!['all','perishable','apparel','electronics','pharma','general'].includes(input.category))throw fail('Choose a valid plan category');
  if(input.sku!=null&&typeof input.sku!=='string')throw fail('Plan SKU must be text');
  const sku=input.sku?.trim()||'';if(sku&&!/^[A-Za-z0-9._-]{1,64}$/.test(sku))throw fail('Invalid plan SKU');
  if(!validDate(input.start_date)||!validDate(input.end_date)||input.end_date<input.start_date||Date.parse(input.end_date)-Date.parse(input.start_date)>366*DAY)throw fail('Plan dates must be valid, ordered and at most 366 days apart');
  if(!Array.isArray(input.weekdays)||!input.weekdays.length||input.weekdays.some(x=>!Number.isInteger(x)||x<0||x>6))throw fail('Select one or more weekdays (0 Sunday to 6 Saturday)');
  const start=clock(input.start_time),end=clock(input.end_time,true);if(start===end&&start!==0)throw fail('Use 00:00–00:00 for a full-day window');
  if(!Number.isFinite(input.adjustment_pct)||input.adjustment_pct< -60||input.adjustment_pct>15)throw fail('Planned adjustment must be -60% to +15% of base price');
  if(!Number.isInteger(input.priority)||input.priority<0||input.priority>100)throw fail('Priority must be an integer from 0 to 100');
  return {name:input.name.trim(),category:input.category,sku,start_date:input.start_date,end_date:input.end_date,weekdays:[...new Set(input.weekdays)].sort(),start_time:input.start_time,end_time:input.end_time,adjustment_pct:input.adjustment_pct,priority:input.priority,timezone:TIMEZONE};
}
export function planActive(plan,now){
  const p=calendarParts(now),start=clock(plan.start_time),end=clock(plan.end_time,true);
  if(!inWindow(p.minute,start,end))return false;
  // The post-midnight portion belongs to the window's starting local date/weekday.
  const anchor=start>end&&p.minute<end?calendarParts(new Date(now.getTime()-DAY)):p;
  return anchor.date>=plan.start_date&&anchor.date<=plan.end_date&&plan.weekdays.includes(anchor.weekday);
}
export function selectPlan(plans,p,now){
  const active=plans.filter(plan=>plan.status==='approved'&&(!plan.sku||plan.sku===p.sku)&&(plan.category==='all'||plan.category===p.category)&&planActive(plan,now)).sort((a,b)=>b.priority-a.priority);
  if(active.length>1&&active[0].priority===active[1].priority)return {plan:null,conflict:active.filter(x=>x.priority===active[0].priority).map(x=>x.name)};
  return {plan:active[0]||null,conflict:[]};
}
