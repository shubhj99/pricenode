# Calendar-aware PriceNode model and validation

This extends PriceNode's existing pricing rails, data model, manager approvals
and Electron application. Version0.4 does not claim a new optimal-pricing theorem
or validated business uplift. Fixed rules and assumed coefficients remain visible.

## Mathematical contract

For SKU i at an evaluation instant t, use:

`S(t) = clip(W[weekday(t)] * M[month(t)] * H[timeband(t)] * product(E[active events]), 0.25, 3)`

`effective_velocity_i(t) = entered_baseline_velocity_i * S(t)`

For an explicitly labelled scenario projection:

`lambda_i(p,t) = baseline_velocity_i * S(t) * (p / base_price_i)^epsilon`

`expected_next_hour_units = min(current_stock, lambda_i(p,t))`

The default profile is disabled and neutral. When enabled, all calendar features
use Asia/Kolkata, independent of the computer's timezone. Default scenario
epsilon is -1.5; it is an assumption, not fitted elasticity. Weekday order is
Sunday through Saturday; month order is January through December. Every entered
factor is bounded0.25..3, and the combined factor is also bounded. This prevents
unbounded multiplication of overlapping assumed events. Time bands cannot overlap.
Event factors may overlap intentionally, multiply, and remain subject to the cap.

The effective velocity feeds the existing inventory/expiry and velocity-to-target
rules. The old weekend peak-price uplift is disabled whenever the explicit
calendar profile is enabled, preventing two separate weekend effects. The scenario
elasticity term reports demand; it does not silently turn on the legacy elasticity
optimizer or claim that a rule-selected price is globally optimal.

The calendar factor is point-in-time. A future preview holds stock at today's
snapshot; it is not a replenishment/expiry simulation or horizon-wide dynamic
program. Multi-product substitution, promotion endogeneity, uncertainty intervals,
taxes and strategic competitor behavior are not estimated by this implementation.

## Literature grounding

- Hyndman and Athanasopoulos, *Forecasting: Principles and Practice*, regression
  chapter: seasonal indicator variables, calendar effects and interventions are
  established predictors. Our multiplicative factors correspond to additive
  effects on a log-demand scale. This implementation uses explicit assumptions;
  it does not claim to fit the book's regression/ARIMA models.
  https://otexts.com/fpp3/regression.html#seasonal-dummy-variables
- The same text's dynamic regression chapter discusses Fourier terms for longer
  or multiple seasonal periods. Fourier/ARIMA estimation is a future calibrated
  model option; it is not represented as already implemented here.
  https://otexts.com/fpp3/dynamic-regression.html
- Elmaghraby and Keskinocak (2003), *Dynamic Pricing in the Presence of Inventory
  Considerations: Research Overview, Current Practices, and Future Directions*,
  Management Science49(10),1287-1309: pricing should be evaluated with inventory
  and demand considerations. Existing category guardrails remain binding.
  https://doi.org/10.1287/mnsc.49.10.1287.17315
- Hyndman and Athanasopoulos' forecasting toolbox describes chronological and
  rolling-origin evaluation. Our lab implements a fixed-origin14-day holdout and
  explicitly distinguishes it from rolling-origin cross-validation.
  https://otexts.com/fpp3/toolbox.html

These sources motivate the design; they do not validate our particular thresholds
or confer real-store accuracy. For real calibration, normalize seasonal effects
against the baseline, use price/stock availability controls, and evaluate on
unseen time periods and actual retailer data. Never learn from future outcomes.

## Calendar price plans

- Scope: category/all categories and optional existing SKU.
- Schedule: inclusive start/end dates, selected weekdays, start-inclusive and
  end-exclusive daily time window. Equal00:00 endpoints mean a full day.
- Overnight windows belong to the date/weekday on which they start. Friday
  20:00-02:00 includes Saturday01:00 even when Friday is the last permitted date.
- Plan price is a percentage adjustment to base price, not a repeated adjustment
  to the last saved price. It never compounds on each evaluation.
- Lifecycle: draft, approved, cancelled. Editing clears approval. Include drafts
  only in an explicit scenario preview. No evaluation or preview sends device commands.
- Among active matching approved plans, highest priority wins. Equal highest
  priority is a visible hold, never silent plan stacking.
- A planned price outside the category floor/cap, MRP, pharma ceiling or
  perishable only-down corridor is held for manual correction.
- Approval activates eligibility for the next manager-triggered evaluation
  inside the window. Individual price recommendations still need approval.
- Profiles/plans invalidate pending recommendations. Price approval rechecks
  inventory version, policy version, profile version/factor and active plan.
- End-of-window does not automatically restore a price. Re-evaluation can propose
  a normal price subject to category restrictions; perishables cannot be raised.
- No unattended scheduler, POS writer, cloud strategy deployment or automatic
  rollback is enabled in this internal release.

## Synthetic history and validation

The seeded lab generates34 sample SKUs across four categories and28..180 daily
observations per SKU. Fields include opening stock, replenishment, observed sales,
closing stock, latent demand, stockout flag, prices and exact paise sales/contribution.
Poisson demand includes lognormal noise, demand shocks, price variation, and
assumed weekly/annual seasonality. The scenario represents replenished product
lines with fresh lots; it does not replay one batch's expiry. Returns, wastage and
operating costs are excluded. Nothing is loaded into Live Store inventory.

The last14 days are held out. Seasonal naive and a shrunk weekday-mean benchmark
are frozen at the training cutoff. Held-out outcomes and generating coefficients
are excluded from predictions. Report MAE and WAPE; WAPE with zero actual units is
unknown, not zero. The models target stock-censored observed sales, not latent
demand. Synthetic performance exercises the system and cannot establish causal
pricing uplift or real-store accuracy.

## Zkong execution boundary

The provided API4.3 is reflected in an injected-transport adapter and local saved-
price payload preview. No real vendor client, credentials or device action is
enabled. Explicit tenant/store and template mappings are mandatory. Import and
refresh receipts are not physical confirmation. Native cloud schedules have
different weekday numbering and unresolved boundary/restoration behavior; they
are intentionally not deployed from local plans. See Zkong API notes (filename
`zkong-api-notes.md`) for exact pages, hazards and vendor questions.

Next external gate: confirm HTTPS tenant URL, RSA padding/charset, template and
currency mappings, authorized store scope, and native calendar semantics; then
validate a single disposable product/label with the ZAP-C kit and approval.
