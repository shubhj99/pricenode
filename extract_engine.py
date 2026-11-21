from pathlib import Path

root = Path(__file__).parent
source = (root / 'public/original-demo.html').read_text(encoding='utf-8')
def section(start, end):
    return source[source.index(start):source.index(end)]

engine = '''// Pricing calculations extracted from the supplied PriceNode MVP.
// Monetary calculations retain the MVP model; persisted prices use integer paise.
const rs = n => "₹" + Math.round(n).toLocaleString("en-IN");
const pct1 = x => (Math.round(x * 1000) / 10) + "%";
'''
engine += section('const RULES0 =', '/* ---------------- store clock')
engine += section('const START =', 'const tagId =')
engine += section('const hoursLeft =', 'function impactLine(')
engine += section('function needsApproval(', 'function evaluate(')
engine += '''
export const defaults = Object.freeze({...RULES0});
export const samples = PRESETS.fresh.items;
export const sectorSamples = Object.fromEntries(Object.entries(PRESETS).map(([k,p])=>[k,{items:p.items,unit:p.unit,vper:p.vper}]));
export function recommend(product, now = new Date(), options = {}) {
  S = {rules:{...RULES0, ...options.rules, useEps:0, useEmsr:0}, P:{unit:options.unit || 'h', vper:'h', mode:options.mode || (product.expires_at ? 'A' : 'B')}, oos:false, noPeak:!!options.noPeak, hour:0};
  const it = {name:product.name, base:product.base_paise/100, mrp:product.mrp_paise/100,
    cost:product.cost_paise/100, stock:product.stock, v:product.velocity,
    tgt:product.target_velocity, shelf:product.current_paise/100, lowest:product.current_paise/100,
    expiresAt:product.expires_at ? (Date.parse(product.expires_at)-now.getTime())/3600000 : null,
    mode:S.P.mode, broken:!!options.broken};
  const result = quote(it, 0, it.stock);
  // The operational pilot uses validated rules only. Model-led decisions remain in the demo.
  if (result.pull) return {price_paise:null, reason:'Expired stock: remove from sale', blocked:true};
  if (result.trigger === 'INVALID PRICE MASTER') return {price_paise:null, reason:result.why.join('; '), blocked:true};
  let price = Math.round(result.price*100);
  // Preserve Engine A's only-down rule across repeated evaluations.
  if (it.mode === 'A') price = Math.min(price, product.current_paise);
  return {price_paise:price, reason:result.why.join('; '), trigger:result.trigger, blocked:false};
}
'''
# Replace the demo's fixed Friday clock with the actual evaluation instant in IST.
engine = engine.replace('const t = 8 + h, hod = ((t % 24) + 24) % 24, day = Math.floor(t / 24), dow = (5 + day) % 7;',
'''const instant = new Date(S.now + (h * 60 + 330) * 60000);
  const hod = instant.getUTCHours(), dow = instant.getUTCDay();''')
engine = engine.replace("S = {rules:{...RULES0, useEps:0", "S = {now:now.getTime(), rules:{...RULES0, useEps:0")
engine = engine.replace("S = {rules:{...RULES0, ...options.rules", "S = {now:now.getTime(), rules:{...RULES0, ...options.rules")
engine = engine.replace("peak: (dow === 5", "peak: !S.noPeak && (dow === 5")
(root / 'engine.mjs').write_text(engine, encoding='utf-8')
