# Historical elasticity and target price preview

Price planner now accepts a JSON array of daily observations for a single inventory SKU.
Fields: sku, date (YYYY-MM-DD, store calendar date), units, price_paise (integer),
exposure_hours, stockout (boolean), promotion (boolean). Missing observations are
not interpreted as zero sales. Supply a complete daily ledger; never remove zero
sales to obtain a fit. The first estimator refuses eligible zero-sale histories.

Model: log(units/exposure_hours) = weekday intercept + epsilon * log(price).
Weekday fixed effects are removed by within-group centering. A pooled Duan-style
smearing correction converts log forecasts to conditional mean rate estimates.
The final 14 eligible observations are held out chronologically. Price estimates
are observational associations, not identified causal elasticities. Promotions and
stockouts are excluded; this selection itself may bias inference. Trend, month,
holidays, competitor activity and serial correlation are not modeled. HC1 intervals
are approximate and do not correct serial correlation. WAPE is reported, without
claiming a universally suitable acceptance threshold.

At least 70 eligible observations, five training observations per weekday, residual
log-price variance >=0.0004, negative 95% approximate interval and elasticity in
[-5,-0.1] are required. These are engineering gates, not literature-derived guarantees.

For target Q over H hours, base price p0 and fitted hourly rate b at p0:
p* = p0 * (Q/(H*b))^(1/epsilon).
The implementation searches integer paise for the highest permitted price meeting
Q, with a 64-machine-epsilon relative equality allowance for floating-point noise.
It refuses infeasible targets and reports ceiling-limited demand. It does not
maximize profit or guarantee actual sell-through. The horizon is <=24h and uses
the current IST weekday rate throughout; future calendar changes are not integrated.

The permitted price range intersects the observed training price range and category
cost/MRP/uplift/only-down/entered pharma ceiling limits. Approved plans block this
separate scenario. The result is read-only; use a separately reviewed calendar plan
to propose execution. Historical calibration never overwrites global assumptions.

References:
https://otexts.com/fpp3/nonlinear-regression.html
https://otexts.com/fpp3/causality.html
https://www.nber.org/papers/w11307

Verified: 45 automated tests pass; synthetic exact-elasticity recovery and refusal
fixtures; deliberate zero-slope mutation detected. Unverified: real retailer
calibration, browser interaction, clean-machine installer and causal identification.
