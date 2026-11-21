// Pricing calculations extracted from the supplied PriceNode MVP.
// Monetary calculations retain the MVP model; persisted prices use integer paise.
const rs = n => "₹" + Math.round(n).toLocaleString("en-IN");
const pct1 = x => (Math.round(x * 1000) / 10) + "%";
const RULES0 = {critT:24, critPct:60, warnT:48, warnPct:30, b1:5, b2:10, b3:15, floorPct:8, salvagePct:40,
  autoDepth:30, autoValue:5000, upApproval:5, lift:2.5, beta:0.4, gamma:0.6, oosClaw:8, peakClaw:5, oosLift:1.35, upCap:15, minChg:1, capDay:6,
  useEps:1, epsDefault:-1.9, mLo:0.25, mHi:3, epsMat:2, epsBlend:50, epsGain:0.25, peakLift:1.25,
  useEmsr:1, emsrProtect:0.65, emsrClasses:4, emsrAlpha:0.85, emsrHorizonDays:7};
const RANGE = {emsrProtect:[0.1, 1.5], emsrClasses:[2, 6], emsrAlpha:[0.3, 0.99], emsrHorizonDays:[1, 30]};
const PRESETS = {
  fresh:{label:"Fresh Supermarket", sector:"Fresh grocery", mode:"A", unit:"h", vper:"h", sku:"FR", rules:{epsDefault:-2.1},
    title:"Fresh shelf: perishable decay mode",
    lede:"Engine A sets stepped markdowns for each fresh batch from expiry and stock cover. A batch price only goes down. The POS billing price changes first, then the tag.",
    items:[
      {short:"Amul Butter", eps:-1.9, name:"Amul Salted Butter", pack:"100 g", stock:58, v:0.8, exp:18, base:58, mrp:60, cost:46},
      {short:"Nandini Milk", eps:-1.8, name:"Nandini Toned Milk", pack:"500 ml", stock:120, v:6.0, exp:28, base:27, mrp:28, cost:24},
      {short:"Britannia Bread", eps:-2.0, name:"Britannia Sandwich Bread", pack:"400 g", stock:40, v:1.5, exp:36, base:50, mrp:55, cost:36},
      {short:"Spinach", eps:-2.4, name:"Hydroponic Spinach", pack:"250 g", stock:50, v:2.0, exp:16, base:30, mrp:30, cost:18},
      {short:"Chicken", eps:-2.2, name:"Chicken Curry Cut", pack:"500 g", stock:16, v:0.5, exp:22, base:180, mrp:190, cost:135},
      {short:"MD Curd", eps:-1.9, name:"Mother Dairy Curd", pack:"400 g", stock:40, v:1.2, exp:48, base:45, mrp:50, cost:34},
      {short:"Orange Juice", eps:-2.3, name:"Raw Pressery Orange", pack:"1 L", stock:60, v:0.6, exp:60, base:120, mrp:130, cost:85},
      {short:"Greek Yogurt", eps:-2.1, name:"Epigamia Greek Yogurt", pack:"90 g", stock:35, v:0.9, exp:42, base:50, mrp:55, cost:38}]},
  elec:{label:"Consumer Electronics", sector:"Consumer electronics", mode:"B", unit:"d", vper:"d", sku:"EL", rules:{autoDepth:15, autoValue:300000, epsDefault:-1.4},
    title:"Electronics shelf: bi-directional dynamic yield",
    lede:"Engine B moves each price both ways inside the legal corridor, from the cost floor up to the printed MRP. Strong demand, a competitor stock-out or weekend peak footfall pull the price toward MRP. Slow movers drift toward the floor.",
    items:[
      {short:"Sony OLED TV", eps:-1.3, name:"Sony Bravia 55\" 4K OLED", pack:"", stock:3, v:0.4, tgt:0.3, base:114900, mrp:139900, cost:92000},
      {short:"iPad 10th Gen", eps:-1.2, name:"Apple iPad 10th Gen 64GB", pack:"", stock:4, v:1.2, tgt:0.5, base:31900, mrp:34900, cost:28000},
      {short:"Dyson V8", eps:-1.5, name:"Dyson V8 Cordless Vacuum", pack:"", stock:5, v:0.2, tgt:0.4, base:32900, mrp:39900, cost:25500},
      {short:"OnePlus Nord", eps:-1.6, name:"OnePlus Nord CE4 5G", pack:"", stock:12, v:2.5, tgt:1.5, base:21999, mrp:24999, cost:18200},
      {short:"boAt Airdopes", eps:-1.6, name:"boAt Airdopes 141", pack:"", stock:45, v:6.0, tgt:4.0, base:1299, mrp:4490, cost:750},
      {short:"Samsung Fridge", eps:-1.3, name:"Samsung 324L Frost-Free Refrigerator", pack:"", stock:2, v:0.5, tgt:0.3, base:34990, mrp:43990, cost:29000},
      {short:"Philips Air Fryer", eps:-1.5, name:"Philips Air Fryer 4.1L", pack:"", stock:8, v:1.0, tgt:0.8, base:6995, mrp:9995, cost:5200},
      {short:"JBL Flip 6", eps:-1.4, name:"JBL Flip 6 Bluetooth Speaker", pack:"", stock:6, v:1.5, tgt:1.0, base:9999, mrp:13999, cost:7800}]},
  apparel:{label:"Apparel & Fashion", sector:"Apparel and fashion", mode:"B", unit:"d", vper:"d", sku:"AP", rules:{autoDepth:25, autoValue:30000, epsDefault:-1.7},
    title:"Apparel shelf: dynamic yield and broken-curve clearance",
    lede:"Engine B again, plus a broken-curve rule: when the core sizes (M, L) sell out, the leftover outlier sizes (XS, XXL) get a 1.25x clearance multiplier on their discount.",
    items:[
      {short:"Chino 32", eps:-1.6, name:"Men's Slim-Fit Chino Navy", pack:"Size 32", size:"32", stock:6, v:1.5, tgt:0.8, base:1899, mrp:2499, cost:800},
      {short:"Linen Shirt M", eps:-1.5, name:"Pure Linen Casual Shirt White", pack:"Size M", size:"M", stock:2, v:2.0, tgt:1.0, base:2199, mrp:2999, cost:950},
      {short:"Midi Dress S", eps:-2.0, name:"Women's Floral Midi Dress", pack:"Size S", size:"S", stock:14, v:0.3, tgt:1.2, base:1699, mrp:2799, cost:720},
      {short:"Hoodie L", eps:-1.8, name:"Oversized Graphic Hoodie", pack:"Size L", size:"L", stock:8, v:1.8, tgt:1.0, base:1499, mrp:2299, cost:650},
      {short:"Denim 34", eps:-1.6, name:"Regular Fit Denim Jeans", pack:"Size 34", size:"34", stock:15, v:0.8, tgt:1.0, base:1999, mrp:2999, cost:850},
      {short:"Track Pants XL", eps:-1.9, name:"Athleisure Track Pants", pack:"Size XL", size:"XL", stock:22, v:0.5, tgt:1.5, base:999, mrp:1699, cost:420},
      {short:"Polo XXL", eps:-2.0, name:"Solid Polo T-Shirt Black", pack:"Size XXL", size:"XXL", stock:18, v:0.2, tgt:1.0, base:899, mrp:1499, cost:380, broken:true},
      {short:"Leather Belt", eps:-1.4, name:"Premium Leather Belt Brown", pack:"", stock:25, v:1.2, tgt:1.0, base:799, mrp:1299, cost:310}]},
  pharm:{label:"Pharmacy & OTC", sector:"Pharmacy and OTC", mode:"B", unit:"d", vper:"d", sku:"PH", rules:{critT:21, critPct:40, warnT:45, warnPct:20, autoDepth:25, autoValue:25000, epsDefault:-1.05},
    title:"Pharmacy shelf: dynamic yield and expiry mode",
    lede:"Engine B for yield, plus an expiry guard measured in days: inside the warning window the price steps down, and clawback never lifts a near-dated item above its base price. OTC and wellness lines only; prescription and price-controlled medicines are out of scope.",
    items:[
      {short:"Whey 2kg", eps:-1.2, name:"Optimum Nutrition Gold Standard Whey", pack:"2 kg", stock:8, v:0.8, tgt:0.5, exp:90, base:6499, mrp:7999, cost:5100},
      {short:"Vitamin C", eps:-1.1, name:"Fast&Up Charge Vitamin C", pack:"20s", stock:30, v:4.0, tgt:2.0, exp:120, base:315, mrp:390, cost:210},
      {short:"Volini Spray", eps:-0.9, name:"Volini Pain Relief Spray", pack:"100 g", stock:25, v:2.5, tgt:2.0, exp:180, base:245, mrp:290, cost:190},
      {short:"Dettol 1L", eps:-0.8, name:"Dettol Antiseptic Liquid", pack:"1 L", stock:18, v:1.2, tgt:1.5, exp:240, base:330, mrp:365, cost:280},
      {short:"Accu-Chek", eps:-0.8, name:"Accu-Chek Active Test Strips", pack:"50s", stock:14, v:1.0, tgt:0.8, exp:45, base:925, mrp:1049, cost:780},
      {short:"Ensure", eps:-1.0, name:"Ensure Complete Nutrition Vanilla", pack:"400 g", stock:12, v:1.5, tgt:1.0, exp:30, base:680, mrp:765, cost:580},
      {short:"Odomos", eps:-1.3, name:"Odomos Mosquito Repellent Cream", pack:"100 g", stock:40, v:5.0, tgt:2.0, exp:200, base:95, mrp:110, cost:72},
      {short:"Cetaphil", eps:-1.0, name:"Cetaphil Gentle Skin Cleanser", pack:"250 ml", stock:9, v:1.2, tgt:1.0, exp:150, base:545, mrp:625, cost:440}]}
};

const START = Date.UTC(2026, 9, 16, 2, 30);
const stamp = h => new Date(START + h * 3600e3).toLocaleString("en-IN", {timeZone:"Asia/Kolkata", weekday:"short", day:"numeric", month:"short", hour:"2-digit", minute:"2-digit", hour12:false});
const hhmm = h => stamp(h).split(", ").pop();
const iso = h => new Date(START + h * 3600e3 + 5.5 * 3600e3).toISOString().slice(0, 19) + "+05:30";
const FOOT = [0.6,0.8,0.9,1.0,1.2,1.2,0.9,0.9,1.0,1.4,1.8,2.2,2.2,1.6];   // 08:00 to 21:00, store closed 22:00 to 08:00
const FK = 24 / FOOT.reduce((a, b) => a + b, 0);
function ctx(h){
  const instant = new Date(S.now + (h * 60 + 330) * 60000);
  const hod = instant.getUTCHours(), dow = instant.getUTCDay();   // day 0 is a Friday
  const open = hod >= 8 && hod < 22;
  return {hod, dow, open, f: open ? FOOT[hod - 8] * FK : 0, peak: !S.noPeak && (dow === 5 || dow === 6 || dow === 0) && hod >= 19 && hod < 22};
}

/* ---------------- state ---------------- */
const ORD_DOWN = ["erp","rules","pos","cloud","ap","ack"];
const ORD_UP   = ["erp","rules","cloud","ap","ack","pos"];
let S, flashSet = new Set(), showEps = false;
function mkItem(d, i, P){
  return {short:d.short || d.name, eps:d.eps, name:d.name, pack:d.pack || "", size:d.size || "", stock:d.stock, v:d.v, tgt:d.tgt || null,
    base:d.base, mrp:d.mrp, cost:d.cost, idx:i, expiresAt: d.exp == null ? null : (P.unit === "d" ? d.exp * 24 : d.exp),
    shadow:d.stock, pos:d.base, shelf:d.base, target:d.base, lowest:d.base, expired:false, busy:false,
    stage:"idle", dir:"down", order:ORD_DOWN, t:{}, trigger:null, last:null, upd:[], diff:null, snap:null, capLogged:false,
    broken:!!d.broken, sku:d.sku || (P.sku + (100245870 + i * 37)), gtin:d.gtin || "", category:d.category || "", mode:d.mode || null, batch:"B" + (1016 + i)};
}
function newState(key){
  const P = PRESETS[key];
  const st = {key, P, hour:0, playing:false, timer:null, sel:0, seq:1, rf:false, oos:false, rules:{...RULES0, ...P.rules},
    queue:[], log:[], ledger:[], ev:[], hist:[{h:0, net:0}], scDirty:true, sc:null, reqs:[], rqStats:{repriced:0, locks:0, held:0, blocked:0, done:0},
    k:{dumpAct:0, dumpShadow:0, mdSales:0, claw:0, inaction:0, sales:0, contrib:0, shContrib:0, units:0},
    audit:{checks:0, match:0, below:0, over:0, mrp:0, scans:0}, items:[]};
  st.items = P.items.map((d, i) => mkItem(d, i, P));
  return st;
}
const hoursLeft = it => it.expiresAt == null ? Infinity : it.expiresAt - S.hour;
const unitLeft = (it, h) => S.P.unit === "d" ? h / 24 : h;
const vPerH = it => S.P.vper === "h" ? it.v : it.v / 24;
const modeOf = it => it.mode || S.P.mode;      // per-item engine: preset sectors use the sector mode; uploaded rows carry their own
const isCrit = it => it.expiresAt != null && unitLeft(it, hoursLeft(it)) <= S.rules.critT;
const floorE = it => Math.ceil(it.cost * (1 + S.rules.floorPct / 100));
const roundDown = p => { const st = p < 100 ? 1 : p < 1000 ? 5 : 10; return Math.floor(p / st) * st; };
const fmtLeft = hl => S.P.unit === "d" ? Math.round(hl / 24) + " d" : Math.round(hl) + " h";

/* ---------------- elasticity model ----------------
   expected_units = base_velocity × (price / base_price) ^ ε
   ε is negative: a lower price lifts demand, a higher price cuts it. The multiplier is clamped to
   [mLo, mHi] (default 0.25 to 3.0) for stability. "Use elasticity model" off = the original rule engines only. */
const epsOf = it => (isFinite(it.eps) && it.eps < 0) ? it.eps : S.rules.epsDefault;
const mult = (it, price) => Math.max(S.rules.mLo, Math.min(S.rules.mHi, Math.pow(price / it.base, epsOf(it))));
function horizon(it, h){
  const hl = it.expiresAt == null ? Infinity : it.expiresAt - h;
  const H = isFinite(hl) ? Math.max(0, Math.min(24, Math.ceil(hl))) : 24;
  let fs = 0; for (let k = 0; k < H; k++) fs += ctx(h + k).f;      // footfall-weighted selling hours inside the horizon
  return {H, fs, loss: isFinite(hl) && hl <= 24};
}
function econ(it, price, stock, hz){
  const dem = vPerH(it) * ((S.oos && modeOf(it) === "B") ? S.rules.oosLift : 1);
  const units = Math.min(stock, dem * mult(it, price) * hz.fs);
  // Contribution margin = units × (price − cost). For an item that expires inside the horizon, the cost of the units
  // left unsold is also lost, otherwise an optimiser would never clear stock below cost.
  const margin = units * (price - it.cost) - (hz.loss ? Math.max(0, stock - units) * it.cost : 0);
  return {units, margin, rev: units * price};
}
function bestPrice(it, lo, hi, stock, hz){
  lo = Math.ceil(lo); hi = Math.floor(hi);
  if (hi <= lo) return Math.max(lo, hi);
  const N = Math.min(160, hi - lo); let best = hi, bm = -Infinity;
  for (let i = 0; i <= N; i++) {
    const p = Math.round(lo + (hi - lo) * i / N), m = econ(it, p, stock, hz).margin;
    if (m >= bm - 1e-9) { bm = m; best = p; }                      // ties go to the higher price (smaller markdown)
  }
  return Math.min(Math.max(roundDown(best), lo), hi);
}

/* ---------------- EMSR-b / bid-price adaptation (airline yield management, applied to shelf stock) ----------------
   Airline            -> Retail shelf
   seats left         -> units on hand (capacity until the next replenishment, or until expiry if that comes first)
   nested fare classes-> a price ladder from the ceiling (Full / yield) down to the floor (Clearance / salvage)
   bid price          -> the lowest fare we are still willing to sell the NEXT unit at (shadow price of the unit)
   EMSR of class j    -> p̄_j × P(demand for classes 1..j ≥ units left): the expected marginal revenue of keeping the next
                         unit for classes 1..j instead of selling it now at the next lower fare
   Class j is PROTECTED against class j+1 when EMSR_j ≥ emsrProtect × fare_{j+1}. The bid is the fare of the lowest class
   that is not protected away. Demand for classes 1..j is Poisson with mean D × α^(n−j): D is expected remaining demand and
   α (emsrAlpha) is the share of that demand still buying at the next-higher fare.
   The bid is a SOFT floor: it lifts a candidate price but never inside the critical expiry window, and never beyond the
   MRP / uplift-cap / "only down" ceiling the engine already respects. With ample stock it equals the floor and does nothing. */
function poissonTail(mu, k){                                    // P(X >= k) for X ~ Poisson(mu)
  if (k <= 0) return 1;
  if (!(mu > 0)) return 0;
  let lt = -mu, cdf = Math.exp(lt);
  for (let i = 1; i < k; i++) { lt += Math.log(mu) - Math.log(i); cdf += Math.exp(lt); }
  return Math.max(0, Math.min(1, 1 - cdf));
}
function buildFareClasses(it, floor, ceil){                     // 2 to 6 nested classes, strictly descending, ceiling to floor
  const n = Math.max(2, Math.min(6, Math.round(S.rules.emsrClasses))), top = Math.floor(ceil), bot = Math.ceil(floor);
  if (top <= bot) return [{j:1, label:"Full / yield", price:Math.max(bot, top)}];
  const out = [];
  for (let j = 0; j < n; j++) {
    let p = j === 0 ? top : j === n - 1 ? bot : roundDown(top - (top - bot) * j / (n - 1));
    p = Math.max(bot, Math.min(top, p));
    if (out.length && p >= out[out.length - 1].price) continue;   // narrow corridors collapse duplicate fares
    out.push({price:p});
  }
  if (out[out.length - 1].price !== bot) out.push({price:bot});
  out.forEach((c, i) => { c.j = i + 1; c.label = i === 0 ? "Full / yield" : i === out.length - 1 ? "Clearance / salvage" : `Class ${i + 1}`; });
  return out;
}
function remainingDemand(it, h){                                // expected units demanded before the horizon ends, footfall-weighted
  const hl = it.expiresAt == null ? Infinity : it.expiresAt - h, cap = S.rules.emsrHorizonDays * 24;
  const H = Math.max(0, Math.ceil(Math.min(isFinite(hl) ? hl : cap, cap)));
  const days = Math.floor(H / 24); let fs = days * 24;           // any 24 consecutive hours hold exactly 24 footfall-hours
  for (let k = 0; k < H - days * 24; k++) fs += ctx(h + k).f;
  const dem = vPerH(it) * ((S.oos && modeOf(it) === "B") ? S.rules.oosLift : 1);
  return {D: dem * fs, H, fs};
}
function emsrBidPrice(it, h, stock, floor, ceil){
  const R = S.rules, cls = buildFareClasses(it, floor, ceil), n = cls.length, rd = remainingDemand(it, h), D = rd.D;
  const cover = D > 0 ? stock / D : Infinity, alpha = R.emsrAlpha, rho = R.emsrProtect, k = Math.max(1, Math.ceil(stock - 1e-9));
  const emsr = []; let prevCum = 0, wsum = 0, first = -1;
  for (let j = 0; j < n; j++) {
    const cum = D * Math.pow(alpha, n - 1 - j), mu = cum - prevCum; prevCum = cum; wsum += mu * cls[j].price;
    cls[j].mu = mu; cls[j].cum = cum; cls[j].emsr = null; cls[j].thr = null; cls[j].protect = false;
    if (j < n - 1) {
      const pbar = cum > 0 ? wsum / cum : cls[j].price, prob = D > 0 ? poissonTail(cum, k) : 0, e = pbar * prob, thr = rho * cls[j + 1].price;
      cls[j].emsr = e; cls[j].thr = thr; cls[j].protect = e >= thr;
      emsr.push({j:j + 1, fare:cls[j].price, pbar, prob, emsr:e, thr, protect:e >= thr});
      if (e >= thr && first < 0) first = j;
    }
  }
  let bid = first >= 0 ? cls[first].price : cls[n - 1].price, uplift = false;
  if (isFinite(cover) && cover < 1) {                           // scarcity uplift: fewer units than expected demand pulls the bid toward the ceiling
    const up = Math.min(cls[0].price, roundDown(bid + (cls[0].price - bid) * (1 - cover)));
    if (up > bid) { bid = up; uplift = true; }
  }
  cls.forEach(c => { c.open = c.price >= bid; });
  return {bid, classes:cls, protect:emsr.map(e => e.protect), emsr, demand:D, horizonH:rd.H, cover, n, uplift, floor:cls[n - 1].price, ceil:cls[0].price, lifted:false, enforced:false, from:null};
}
function emsrBounds(it, h){                                     // floor and ceiling the engines use for this SKU right now
  const R = S.rules, fE = Math.ceil(it.cost * (1 + R.floorPct / 100)), salv = Math.ceil(it.cost * R.salvagePct / 100);
  const hasExp = it.expiresAt != null, hl = hasExp ? it.expiresAt - h : Infinity, crit = hasExp && unitLeft(it, hl) <= R.critT, floor = crit ? salv : fE;
  const ceil = modeOf(it) === "A" ? Math.max(floor, Math.min(it.base, it.mrp, it.lowest)) : Math.max(floor, Math.min(it.mrp, it.base * (1 + R.upCap / 100)));
  return {floor, ceil, crit};
}
const cvTxt = c => isFinite(c) ? c.toFixed(1) + "x" : "n/a";

/* ---------------- the two engines ---------------- */
function quote(it, h, stock){
  const R = S.rules, P = S.P, c = ctx(h);
  const fE = Math.ceil(it.cost * (1 + R.floorPct / 100)), salv = Math.ceil(it.cost * R.salvagePct / 100);
  const hasExp = it.expiresAt != null, hl = hasExp ? it.expiresAt - h : Infinity;
  if (hasExp && hl <= 0) return {pull:true};
  if (!(it.mrp > 0) || !(it.base > 0) || !(it.cost >= 0) || (it.cost > it.mrp)) return {price:it.shelf, rulePrice:it.shelf, mode:"hold", trigger:"INVALID PRICE MASTER", why:["Invalid cost/base/MRP corridor; manual data correction required"], floor:it.cost, crit:false, warn:false, dExp:0};
  const tl = hasExp ? unitLeft(it, hl) : Infinity;
  const crit = hasExp && tl <= R.critT, warn = hasExp && !crit && tl <= R.warnT;
  const floor = Math.min(it.mrp, crit ? salv : fE);
  const dExp = hasExp && stock > 0 ? (crit ? R.critPct / 100 : warn ? R.warnPct / 100 : 0) : 0;
  const why = [], trig = [];
  // EMSR bid as a soft floor: lifts a candidate price, never in the critical (salvage) window, never above capP.
  const emsrApply = (cand, capP) => {
    emsrInfo.enforced = !crit;
    let np = cand;
    if (!crit && cand < emsrInfo.bid) { const t = Math.min(emsrInfo.bid, capP); if (t > cand) { np = t; emsrInfo.lifted = true; emsrInfo.from = cand; } }
    const cv = cvTxt(emsrInfo.cover);
    why.push(emsrInfo.lifted ? `EMSR bid ${rs(emsrInfo.bid)} (cover ${cv}, demand≈${Math.round(emsrInfo.demand)}): lifted from ${rs(emsrInfo.from)}`
      : `EMSR bid ${rs(emsrInfo.bid)} (classes ${emsrInfo.n}, cover ${cv})${crit ? ", salvage window: bid not enforced" : ""}`);
    if (emsrInfo.lifted) trig.push("EMSR bid floor");
    return np;
  };
  let price, rulePrice = null, epsPrice = null, epsAdopted = false, mode = "hold", theta = null, emsrInfo = null;
  if (modeOf(it) === "A") {
    /* ENGINE A: perishable decay. Price only moves down.
       Rule price: base × (1 − expiry markdown) × (1 − overstock penalty).
       With the elasticity model on, Engine A ALSO searches for the price that maximises contribution margin
       over the next <=24 h inside [floor, min(base, MRP, lowest price so far)] and uses it when the gap to the
       rule price is material and it needs no more approval than the rule price would. */
    const ceilA = Math.min(it.base, it.mrp);
    const cover = (it.v > 0 && stock > 0) ? stock / (it.v * hl) : 0;
    const dVel = cover > 2 ? R.b3 / 100 : cover > 1.5 ? R.b2 / 100 : cover > 1 ? R.b1 / 100 : 0;
    const raw = ceilA * (1 - dExp) * (1 - dVel), rd = roundDown(raw);
    const ruleP = Math.min(Math.max(floor, rd), ceilA);
    price = ruleP; rulePrice = ruleP;
    why.push(`${fmtLeft(hl)} to expiry: ${dExp ? Math.round(dExp * 100) + "% " + (crit ? "critical" : "warning") + " markdown" : "no expiry markdown yet"}`);
    if (dVel) why.push(`stock cover ${cover.toFixed(1)}x: extra ${Math.round(dVel * 100)}%`);
    if (floor > rd) why.push(`${crit ? "salvage" : "margin"} floor ${rs(floor)} applies`);
    if (dExp) trig.push(`${crit ? R.critT : R.warnT}${P.unit} expiry`);
    if (dVel) trig.push("Overstock");
    if (R.useEps && stock > 0) {
      const hz = horizon(it, h), hi = Math.max(floor, Math.min(ceilA, it.lowest));
      epsPrice = bestPrice(it, floor, hi, stock, hz);
      const material = Math.abs(epsPrice - ruleP) / Math.max(1, ruleP) >= R.epsMat / 100;
      const ruleAuto = !needsApproval(it, ruleP), epsAuto = !needsApproval(it, epsPrice);
      epsAdopted = material && (!ruleAuto || epsAuto);
      if (epsAdopted) { price = epsPrice; trig.push("Elasticity price"); why.push(`elasticity ε ${epsOf(it).toFixed(2)}: margin-maximising price ${rs(epsPrice)} replaces the rule price ${rs(ruleP)}`); }
      else why.push(`elasticity ε ${epsOf(it).toFixed(2)}: margin-maximising price ${rs(epsPrice)}, ${material ? "not adopted because it would need more approval than the rule price" : "close to the rule price"}`);
    }
    if (R.useEmsr && stock > 0) { const hiE = Math.max(floor, Math.min(ceilA, it.lowest)); emsrInfo = emsrBidPrice(it, h, stock, floor, hiE); price = emsrApply(price, hiE); }
    mode = price < it.base ? "down" : "hold";
  } else {
    /* ENGINE B: bi-directional yield inside [cost floor, MRP].
       Rule price: surge (θ > 1, peak footfall or competitor stock-out) contracts the discount and then claws back a
       share of the gap to MRP; a slow run (θ < 0.7, off-peak) expands the discount toward the floor.
       With the elasticity model on, the rule price is blended (weight epsBlend) with the price that would bring
       sales back to target under constant elasticity: p = base × θeff^(−gain/ε). Same caps apply either way. */
    const Dbase = Math.max(0, 1 - it.base / it.mrp), Dmax = Math.max(0, 1 - fE / it.mrp);
    const peak = c.peak, oos = S.oos;
    theta = it.tgt ? it.v / it.tgt : 1;
    let pRule, regime = "hold"; const wr = [], tr = [];
    if (theta > 1 || peak || oos) {
      const D = Math.max(0, Dbase * (1 - R.beta * Math.max(0, theta - 1)));
      pRule = it.mrp * (1 - D);
      const claw = (oos ? R.oosClaw / 100 : 0) + (peak ? R.peakClaw / 100 : 0);
      pRule = pRule + (it.mrp - pRule) * claw; regime = "surge";
      if (oos) tr.push("Competitor OOS");
      if (peak) tr.push("Peak footfall");
      if (theta > 1) tr.push("Surge demand");
      wr.push(`θ = ${theta.toFixed(2)}: discount contracts from ${pct1(Dbase)} to ${pct1(D)}`);
      if (claw) wr.push(`clawback +${Math.round(claw * 100)}% of the gap to MRP`);
    } else if (theta < 0.7) {
      const D = Math.min(Dmax, Dbase * (1 + R.gamma * (1 - theta)));
      pRule = it.mrp * (1 - D); regime = "slow"; tr.push("Sluggish velocity");
      wr.push(`θ = ${theta.toFixed(2)}: discount expands from ${pct1(Dbase)} to ${pct1(D)}`);
    } else { pRule = it.base; wr.push(`θ = ${theta.toFixed(2)}: demand on target, price holds at base`); }
    let pBlend = null;
    if (R.useEps && regime !== "hold") {
      const e = epsOf(it);
      const thetaEff = Math.max(R.mLo, Math.min(R.mHi, theta * (peak ? R.peakLift : 1) * (oos ? R.oosLift : 1)));
      let pe = it.base * Math.pow(thetaEff, -R.epsGain / e);            // partial step toward the velocity-clearing price
      pe = Math.min(Math.max(pe, fE), Math.min(it.mrp, it.base * (1 + R.upCap / 100)));
      pBlend = (1 - R.epsBlend / 100) * pRule + (R.epsBlend / 100) * pe;
      wr.push(`elasticity ε ${e.toFixed(2)}: velocity-clearing price ${rs(pe)}, blended ${Math.round(R.epsBlend)}% with the rule price`);
    }
    const fin = p0 => {                                                // caps, floors, rounding: identical for both paths
      let p = p0, m = null; const w2 = [], t2 = [];
      if (it.broken) { const D0 = Math.max(0, 1 - p / it.mrp), D2 = Math.min(Dmax, D0 * 1.25); if (D2 > D0) { p = it.mrp * (1 - D2); t2.push("Broken size curve"); w2.push("core sizes sold out: 1.25x clearance on this outlier size"); m = "down"; } }
      const capP = it.base * (1 + R.upCap / 100);
      if (p > capP) { p = capP; w2.push(`uplift capped at +${R.upCap}% over base (governance cap)`); }
      if (dExp) { p = Math.min(p, it.base) * (1 - dExp); m = "down"; t2.push(`Near expiry (${fmtLeft(hl)})`); w2.push(`${fmtLeft(hl)} to expiry: ${Math.round(dExp * 100)}% ${crit ? "critical" : "warning"} markdown; clawback suppressed`); }
      p = Math.min(Math.max(p, floor), it.mrp);
      const exactBase = !it.broken && !dExp && p0 === it.base;
      let pr = exactBase ? it.base : roundDown(p);
      pr = Math.min(Math.max(pr, floor), it.mrp);
      if (regime === "surge" && m !== "down") pr = Math.max(pr, it.base);
      return {price: pr, why: w2, trig: t2};
    };
    const ruleOut = fin(pRule), epsOut = pBlend != null ? fin(pBlend) : ruleOut, used = R.useEps ? epsOut : ruleOut;
    price = used.price; rulePrice = ruleOut.price;
    if (R.useEps) { epsPrice = epsOut.price; epsAdopted = pBlend != null && epsOut.price !== ruleOut.price; }
    why.push(...wr, ...used.why); trig.push(...tr, ...used.trig);
    if (epsAdopted) trig.push("ε-aware");
    if (R.useEmsr && stock > 0) { const capB = Math.max(floor, Math.min(it.mrp, it.base * (1 + R.upCap / 100))); emsrInfo = emsrBidPrice(it, h, stock, floor, capB); price = emsrApply(price, capB); }
    mode = price === it.base ? "hold" : price > it.base ? "up" : "down";
  }
  if (price === it.base && !it.broken && !dExp && modeOf(it) === "B" && !(emsrInfo && emsrInfo.lifted)) { trig.length = 0; trig.push("Back to base price"); }
  const out = {price, rulePrice: rulePrice != null ? rulePrice : price, epsPrice, epsAdopted, mode, trigger: trig.join(" + ") || "Base price", why, floor, theta, crit, warn, dExp, emsr: emsrInfo};
  if (R.useEps && epsPrice != null) {                                 // expected effect of the chosen price, in units and margin
    const hz = horizon(it, h), mr = econ(it, out.rulePrice, stock, hz), mp = econ(it, price, stock, hz), mb = econ(it, it.base, stock, hz), me = econ(it, epsPrice, stock, hz);
    out.impact = {eps: epsOf(it), H: hz.H, dUnitsVsRule: mp.units - mr.units, dMarginVsRule: mp.margin - mr.margin,
                  dUnitsVsBase: mp.units - mb.units, dMarginVsBase: mp.margin - mb.margin, dMarginEps: me.margin - mp.margin};
  }
  return out;
}
function needsApproval(it, to){
  const R = S.rules, chg = Math.abs(1 - to / it.base);
  if (it.stock * it.base >= R.autoValue) return true;
  return to > it.shelf ? chg > R.upApproval / 100 : chg > R.autoDepth / 100;
}
function approver(it, to){
  const chg = Math.abs(1 - to / it.base);
  return to > it.shelf ? (chg > 0.10 ? "Category manager" : "Store manager") : (chg > 0.5 ? "Category manager" : "Store manager");
}


export const defaults = Object.freeze({...RULES0});
export const samples = PRESETS.fresh.items;
export const sectorSamples = Object.fromEntries(Object.entries(PRESETS).map(([k,p])=>[k,{items:p.items,unit:p.unit,vper:p.vper}]));
export function recommend(product, now = new Date(), options = {}) {
  S = {now:now.getTime(), rules:{...RULES0, ...options.rules, useEps:0, useEmsr:0}, P:{unit:options.unit || 'h', vper:'h', mode:options.mode || (product.expires_at ? 'A' : 'B')}, oos:false, noPeak:!!options.noPeak, hour:0};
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
