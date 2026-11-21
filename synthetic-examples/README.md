# Reproducible synthetic retail scenarios

`generateSynthetic` in `../synthetic.mjs` is a pure generator. It neither reads
nor writes a store database. Calls with the same inputs produce the same output,
including product dates: defaults use a fixed catalog anchor of 2026-08-01.

```js
import {generateSynthetic} from './synthetic.mjs';
const scenario = generateSynthetic({seed:42,days:90,startDate:'2026-08-01'});
```

The default catalog contains 34 SKUs across perishables, apparel, electronics
and pharma. Caller-provided catalogs are cloned and validated. Days are bounded
to 28–180 and catalogs to 500 SKUs. Prices and cost/revenue/contribution fields
use integer paise. Initial stock is floored to discrete selling units, consistent
with the Poisson unit-demand assumption. Unsupported configuration fails visibly;
aggregate money totals exceeding JavaScript's exact integer range are rejected.

There is one observation per SKU per UTC date, with opening stock, replenishment,
closing stock, observed sales, latent demand and a stockout flag. Demand combines
assumed weekday and annual components, assumed constant price elasticity,
lognormal noise, occasional shocks and Poisson variation. Price variation is
bounded by the catalog's cost and MRP corridor; pharma also respects its entered
ceiling and does not exceed its base price. Restricted catalog lines have no
sales. Replenishment assumes fresh lots and does not replay a single historical
batch's expiry. This is a product-line scenario, not a batch inventory engine.

Validation freezes two forecasters before the final 14 days: seasonal-naive
(repeat the last training week) and a weekday mean shrunk toward the training
mean with three pseudo-observations. Neither prediction uses generating seasonal
coefficients, latent demand, future prices or heldout sales. MAE is in observed
units; WAPE is an error fraction (multiply by 100 for percent), and is null when
actual heldout units sum to zero. Forecasts are for stock-censored observed sales,
not unconstrained demand. This is one fixed-origin holdout, not rolling-origin
cross-validation.

`provenance.synthetic`, seed, dates, method assumptions and validation limitations
must remain attached to any downloaded dataset or dashboard. Synthetic revenue
and contribution are scenario arithmetic, not measured store outcomes, an uplift
claim, proof of forecast accuracy on real data, or proof of causal price response.

Run `node --test synthetic-tests.mjs` to check reproducibility, conservation,
chronological forecasts, zero-denominator behavior and boundary validation.
