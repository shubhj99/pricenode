# PriceNode 0.9.0 capabilities and verification

PriceNode is a Windows x64 Electron and SQLite desktop build for one retail store. Demo is synthetic and Live Store holds imported retailer records. This release builds on 0.8.2. The pinned 0.8.1 comparison source is available in the private [GitHub repository](https://github.com/shubhj99/pricenode/tree/84cafc499588ce92b0e129cb07217a155e476893).

## Governance and operating flow

| Role | Workspace work |
| --- | --- |
| Operator | Import and edit inventory and lots, submit recommendations with a note, draft calendar plans, scan matched public listings, generate an eligible approved CSV, and log manual POS and shelf readings. |
| Manager | Review the diagnostic corridor and unit contribution, counter-propose inside the permitted range, approve or reject with rationale, approve calendar changes, manage local accounts and policy, and download or stage recovery snapshots. |
| Executive | Read-only analytics and rule previews, approval timing, append-only application audit and manual checks, with CSV, HTML and PDF summary downloads. Operational price export requires an operator or manager. |

Live requires a first Manager and strong passwords. Local sessions are isolated by workspace using scrypt password verification, hashed session tokens, rate limiting, and HTTP-only cookies. The Electron API still requires a separate per-launch header. Demo role switching uses three fixed synthetic accounts. Audit records carry username, role and IST time for attributed work. The application audit is append-only. OS administrators with direct database access are outside this control boundary.

A price evaluation submits pending proposals. Approval rechecks inventory version, policy, the plan and the candidate corridor. For up to 10 minutes, a perishable quote can tolerate time decay of at most 200 paise and 1.5% when the plan context is unchanged and the original price remains legal. CSV includes manager-approved eligible prices for the current inventory version. Each exported row has a handoff ID. A manual check records actual shelf and till readings with user and timestamp. It does not acknowledge a device.

## Pricing math

- **Perishables.** The engine uses paise and applies an expiry markdown from a piecewise linear schedule. Default anchor points are 15% at 48h, 25% at 36h, 40% at 24h, 55% at 12h and 65% at 6h, with the markdown starting at 72h. Stock with zero velocity receives the 15% maximum cover penalty. The floor glides from the category's normal cost-plus target at 24h to 75% of cost at 18h and 40% at 12h. A soft margin target above the permitted ceiling is flagged where the hard floor still fits. A conflict with the hard floor is held. Prices remain downward-only.
- **Yield.** The 0.75–1.15 velocity-ratio deadband holds current price through ordinary variation, subject to clearance and hard constraints. A change normally needs at least 1.5% or 200 paise. The default cooldown is four hours and update budget is four approved moves per IST date. Expiry urgency and corrections of unsafe current prices can bypass the movement restrictions. Category and retailer-entered caps apply in the shared corridor. Pharma ceilings require retailer verification.
- **Elasticity.** The observational quasi-Poisson estimator uses selling exposure as an offset, weekday effects, recency weighting, and category-prior shrinkage. It retains eligible zero-sale rows and requires three training prices with at least five observations each and sufficient within-weekday variation. It compares the final 14 eligible observations with a weekday-only baseline. Unsupported slopes or a lost baseline gate withhold a quote. The legacy OLS remains available as a code-level diagnostic and regression baseline.
- **Solvers.** The sell-through solver finds the highest feasible paise price meeting a target. The contribution solver checks the bounded objective at the endpoints and integer neighbors of its possible interior optimum and stock saturation point. It includes an unsold expiry loss when the horizon ends at expiry. The preview integrates the configured calendar factors across IST minute boundaries. These are forecasts and never write store prices.

## Retailer feeds and recovery

Live POS CSV uses one row per SKU and completed IST date.

```csv
date_ist,sku,units_sold,revenue_paise,avg_price_paise,is_promo,is_stockout,closing_stock,cogs_paise,waste_units,waste_cost_paise
2026-11-20,SKU-1,3,29700,9900,false,false,12,18000,1,6000
```

The last four fields are optional. Import rejects bad batches atomically. Identical rows are safe to retry, and corrected rows replace matching SKU dates. The 0.8.2 format remains supported. Rule Studio can use the local POS ledger and preserves exact realized receipts. Analytics compares equal-length actual periods, suppresses a delta with incomplete coverage, and shows observed contribution and waste only where their inputs are complete. No causal uplift is inferred.

Multiple lots share one POS SKU. Existing expiry rows migrate to a primary lot. Use the SKU inventory editor for that lot and **Lots** for additional records. The earliest eligible expiry and highest eligible cost guide a conservative shared quote. Reconcile expired or restricted stock before exporting that SKU.

Use **Activity → Workspace administration → Verified workspace backup and restore** as Manager. Download the complete checksum export. Upload a matching workspace snapshot to stage it under the application's recovery folder. Staging validates database integrity and creates a current rollback copy. The active store database stays open on its existing contents. For a separately authorized active restore, quit the app, retain a full copy of the original folder, then replace the target workspace directory with a verified staged copy of the same mode. Reopen and sign in with the recovered Manager account. Restore snapshots issued by the app strip reusable sessions.

## Evidence and pilot limits

- Synthetic Demo is for the walkthrough. Retailer outcome evidence requires observed data and a matched comparison or controlled trial.
- Competitor scans use an exact product and pack match, dated evidence and a 15-minute advice lifetime. Live availability and pincode-specific prices require current verification.
- POS and shelf execution are manual. Zkong is local preview with mock adapter tests. Hanshow is prospective. Physical reconciliation, causal elasticity, and margin or waste uplift require retailer evidence.
- Proposed pilot gates are at least 99.5% shelf-to-POS agreement, zero till overcharge above shelf price or MRP, a tested rollback and measured waste/margin change against a comparison store. Agree denominators and stop conditions with retailer IT and operations.

[Retailer walkthrough deck](retailer/PriceNode-Retailer-Product-Demo.pptx) · [Retailer readiness PDF](retailer/PriceNode-Capability-and-Pilot-Readiness.pdf) · [Release regression tests](../release09-tests.mjs)

## Demo sign-in in 0.9.1

Choose **Demo workspace** at startup, then select Operator, Manager or Executive. Sign in with `operator@demo`, `manager@demo` or `exec@demo`. The shared Demo-only password is `123456`. The account name and role appear in the header. Quick switch is available in Demo for walkthroughs. Live Store uses separately created accounts and its strong-password rules.
