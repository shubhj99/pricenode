from pathlib import Path

root = Path(__file__).parent
p = root / 'public/index.html'
s = p.read_text(encoding='utf-8')
if '/workspace.js' in s:
    raise SystemExit('Category UI already installed; nothing changed.')
s = s.replace('<script src="/app.js" defer>', '<script src="/workspace.js" defer>')
s = s.replace('Evaluate prices <span>', 'Evaluate all prices <span>')
s = s.replace('<div id="message"', '''<div class="category-toolbar"><label for="category-filter">Category workspace</label><select id="category-filter"><option value="all">All categories</option><option value="perishable">Perishables</option><option value="apparel">Apparel</option><option value="electronics">Electronics</option><option value="pharma">Pharma</option><option value="general">General retail</option></select><span id="category-context">One engine. Category-specific decisions.</span></div>
<div id="message"''')
s = s.replace('<div id="metrics"', '<div id="category-cards" class="category-cards"></div><div id="metrics"')
s = s.replace('Expiry and stock-cover rules surface markdowns. Demand velocity guides price recovery within your MRP corridor.', 'Expiry, season, size availability and model lifecycle guide category-specific recommendations. Pharma uses a separate ceiling and sale-restriction policy.')
s = s.replace('<div id="recent"></div></article></section>', '<div id="recent"></div></article><article class="card"><div class="section-head"><h2>Category pricing policies</h2><span class="eyebrow">EXPLICIT RULES · MANAGER REVIEW</span></div><div id="policy-list"></div></article></section>')
s = s.replace('Up to 500 products. Edit a SKU by selecting its row.', 'Up to 500 products across categories. Select Edit to manage category-specific inputs.')
s = s.replace('<th>Stock</th>', '<th>Category / policy</th><th>Stock</th>')
s = s.replace('<div class="actions"><button id="import-open">', '<div class="actions"><button id="samples-open">Add category samples</button><button id="import-open">')
s = s.replace('PRICENODE / PILOT 0.1', 'PRICENODE / MULTI-CATEGORY PILOT 0.2')
s = s.replace('<label>Stock on hand', '''<label class="full">Category<select name="category" id="product-category"><option value="perishable">Perishables</option><option value="apparel">Apparel</option><option value="electronics">Electronics</option><option value="pharma">Pharma</option><option value="general">General retail</option></select></label><p id="category-help" class="muted full"></p><label>Stock on hand''')
s = s.replace('max="100000"', 'max="10000000"')
s = s.replace('<label class="full">Expiry · your computer’s local time (optional)<input name="expires_at" type="datetime-local"></label>', '''<label class="full" data-fields="perishable pharma general">Expiry · computer local time<input name="expires_at" type="datetime-local"></label>
<label data-fields="apparel electronics">Stock received · computer local time<input name="received_at" type="datetime-local"></label>
<label data-fields="apparel">Season ends · computer local time<input name="season_end_at" type="datetime-local"></label>
<label data-fields="apparel">Style / colour group ID<input name="style_id" maxlength="80" placeholder="POLO-BLACK"></label><label data-fields="apparel">Size<input name="size" maxlength="80" placeholder="XS, M, L, XXL or waist size"></label>
<label data-fields="electronics">Model lifecycle<select name="lifecycle"><option value="current">Current generation</option><option value="previous">Previous generation</option><option value="discontinued">Discontinued</option></select></label><label data-fields="electronics">Entered competitor price · ₹ (optional)<input name="competitor_paise" type="number" min="0.01" max="10000000" step="0.01"></label>
<label data-fields="pharma">Batch / lot ID<input name="batch" maxlength="80"></label><label data-fields="pharma">Verified price ceiling · ₹<input name="price_ceiling_paise" type="number" min="0.01" max="10000000" step="0.01"></label>
<label>Sale status<select name="sale_status"><option value="saleable">Saleable</option><option value="quarantined">Quarantined</option><option value="recalled">Recalled</option></select></label><label>Pricing mode<select name="pricing_mode"><option value="dynamic">Rules + manager approval</option><option value="manual">Manual pricing hold</option></select></label>''')
s = s.replace('Optional: target_velocity, exp_hours.', 'Optional: category, target_velocity, exp_hours, style_id, size, received_at, season_end_at, lifecycle, competitor_price, batch, price_ceiling, sale_status, pricing_mode. Pharma requires batch, expiry and price_ceiling.')
s = s.replace('<label class="file-label"', '<p><a href="/api/template" download>Download the multi-category CSV template ↓</a></p><label class="file-label"')
s = s.replace('</body></html>', '''<dialog id="samples-dialog"><div class="section-head"><h2>Explore category samples</h2><button class="close" data-close="samples-dialog" aria-label="Close category samples">×</button></div><p>Sample products are added alongside your inventory with DEMO-prefixed SKUs. They are illustrative, and do not represent live store or market data.</p><label for="sample-category">Sample category</label><select id="sample-category"><option value="perishable">Perishables</option><option value="apparel">Apparel</option><option value="electronics">Electronics</option><option value="pharma">Pharma</option></select><p id="sample-error" class="error" role="alert"></p><button id="sample-add" class="primary">Add category samples</button></dialog>
</body></html>''')
p.write_text(s, encoding='utf-8')
