# PriceNode 0.6 time series and rule studio

Open **Analytics → Time series & rule studio**. Choose a category or SKU, select a sales file, add rules, and run the comparison. The simulation uses a read-only inventory snapshot and the active calendar and seasonality settings. Download the comparison to retain the chosen settings, rules, series and per-SKU results.

## What each date means

| Position | Data | Meaning |
| --- | --- | --- |
| t−1 | Imported daily history | Yesterday’s units and receipts at realized price. Coverage shows how many products had a record. Blank dates mean missing records. |
| t | Current inventory and rules | Stock on hand, saved price, current policy quote, scenario price, and the reason per SKU. An imported record dated today may cover only part of the day. |
| t+1 onward | Two simulations | Existing policy and configured scenario start with the same inventory and demand assumptions. Chart measures are units, revenue and gross contribution. |

Upload a JSON array or an object with an observations array. Each row requires a unique date (YYYY-MM-DD, IST), SKU, units and price_paise. Include cost_paise to calculate observed gross contribution. Every in-scope observation with positive sales needs a cost for that date's contribution total. Historical totals reflect observed SKUs in the selected current inventory, so partial coverage can make past totals smaller. Today plus the previous 30 dates are charted. Use sample-data/strategy-demo-sales.json with the desktop Demo workspace. It contains 30 simulated days through 2026-11-20 for the seeded SKUs. The chart identifies rows marked synthetic.

## Rule inputs

| Input | Decision influenced |
| --- | --- |
| Hours to expiry or days to season end | Apply a markdown when time remaining reaches the threshold. |
| Age, stock quantity or selling-day stock cover | Apply a markdown when stock reaches the threshold. Positive stock with no projected demand has unbounded cover. |
| Sales rate relative to target | Apply a markdown when seasonal demand falls below the chosen percentage of target. |
| Gap above an entered competitor price | Apply a markdown if the current price exceeds the competitor price by at least the threshold. Missing competitor prices skip the condition. |
| Cost markup floor, uplift cap and price ladder | Intersect permitted bounds and choose a valid paise increment. Perishable and pharma prices can only go down. Pharma uses entered ceiling and unit cost. |
| Minimum movement and daily price change count | Hold small changes and changes beyond the daily cap. Today's count uses saved approvals on the IST date. |
| Change size and value at saved price | Flag cases for manager review. A separate flag allows the MVP's below-cost salvage scenario only in the last 24 hours of perishable inventory. |

The deepest matching markdown from base price is used before price limits. Existing sale and manual pricing holds still govern recommendations. Approved calendar plans take precedence over the studio rules. Simulated price decisions are evaluated once at opening. Projections multiply entered hourly velocity by the saved calendar demand factor and the price ratio raised to assumed elasticity. Each scenario consumes only its own stock, integrates the scheduled selling hours in hourly increments and stops selling at expiry. There is no replenishment or simulated sales for the rest of today. Demand assumptions are user inputs, and the upload supplies actuals for comparison rather than calibrating those assumptions. The historical elasticity module remains in Price planner.

## Product research

- Oracle Retail separates objectives, markdown timing and depth, sell-through rules, and allowable price ladders. PriceNode adopts explicit rule inputs and constrained price steps. [Oracle Retail Pricing Optimization](https://docs.oracle.com/en/industries/retail/ai-foundation-cloud-service/26.2.301.0/aifug/pricing-optimization.htm)
- Pricefx compares changed inputs with an approved baseline and exposes price deltas. PriceNode compares the existing category policy with the analyst scenario. [Pricefx Price Setting](https://knowledge.pricefx.com/pricefx-unity-documentation/pricefx-capabilities/price-setting)
- Revionics describes evaluating profit, revenue and unit volume within retailer constraints. PriceNode makes these trade-offs visible as scenario metrics. [Google Cloud and Revionics](https://cloud.google.com/blog/products/data-analytics/how-revionics-solves-retail-pricing-complexity-and-scale-with-google-technologies)
- The attached PriceNode MVP supplied the cost floor, uplift, price movement, approval, change frequency and salvage controls.
