# PriceNode — multi-category store pilot

## Desktop internal test release 0.4.0

The unsigned Windows x64 installer is generated in `release` by `npm run make`.
It bundles Electron and SQLite; the tester does not install Node.js or run a terminal.
Use `npm run desktop` for development. `npm start` retains the browser version.

On launch, choose Demo or Live Store. Demo seeds sample products for all four
categories into its own database. Live Store starts empty, disables sample-data
loading and rejects DEMO-/EXAMPLE-prefixed imports. Each has a separate database
under Electron's per-user application-data directory (`PriceNode Internal`),
outside the installer. Use PriceNode → About this internal build to see the path.
Switch workspaces through the PriceNode menu; the application restarts and asks
you to choose. This is dataset separation, not user authentication.

The desktop server uses a random loopback port and a per-launch secret header
injected by Electron's private session. The renderer has Node integration off,
context isolation and sandboxing on, and external navigation blocked. The installer
is an internal-test artifact: no signing certificate, automatic updates, named-user
roles or clean-machine qualification are included. The standard Electron icon is
used. No existing development database, backups or test output is packaged.

Uninstall preserves application data. Back up the workspace database before
upgrades; retain a copy outside the machine. JSON export remains available but
there is no restore UI. For a file backup, close PriceNode and copy the workspace
folder; restore with the application closed. Do not put the working SQLite
database on a shared/cloud-synchronized folder.

## Time series and rule studio (0.6)

Open Analytics → Time series & rule studio to compare imported daily sales,
current price decisions and projected units, revenue and contribution under
existing policy and custom markdown rules. The sandbox uses current inventory
and never writes prices. See docs/STRATEGY-STUDIO.md for file format, settings
and forecasting assumptions.

## Calendar pricing and sample history

Price planner supports date ranges, selected weekdays, full days and overnight
windows in Asia/Kolkata. Save a draft, review a point-in-time preview, then approve
with a note. The next manual evaluation inside the active window considers the
plan. End times are exclusive; overnight windows belong to their starting date.
Higher priority wins; tied matching plans cause a hold. Category limits still apply.
No background scheduler, automatic price restoration or POS/ESL delivery is enabled.

Seasonality combines weekday, month, time-band and calendar-event demand factors.
The simple controls edit weekdays/months; advanced JSON supports time bands/events.
Factors and price elasticity are explicitly assumed until fitted to retailer data.
Changing plans or assumptions invalidates pending recommendations.

The synthetic lab produces reproducible 28–180-day histories for all four categories,
with a fixed 14-day chronological holdout and baseline forecast error metrics.
These are simulated observations, not evidence of revenue or margin improvement.
A generated 90-day/34-product example is in `sample-data/pricenode-synthetic-90d.json`.

The Zkong adapter is mock-tested using injected transport/encryption. The UI builds
an explicit-store saved-price payload locally; it never calls vendor services.
See `docs/MODEL-AND-PLANNING.md` for mathematics, literature and limitations, and
`docs/zkong-api-notes.md` for documented contracts and sandbox validation questions.

## Manager analytics

Open Analytics in the left navigation. Category filtering applies to inventory
indicators and the recorded decision history. Select 7/30/90 days for acceptance
rate and median decision latency; inventory remains a current snapshot. The 14-date
decision chart uses UTC. This queries the complete recorded decision history in
the relevant date window rather than the latest-500 recommendation list.

Metrics include stock at cost, near-expiry cost exposure (48h; pharma 45 days),
stock ≥90 days old, policy holds, demand below 70% of target, cover below two
calendar days, acceptance and median decision latency. The SKU signal table shows
velocity vs target, cover, expiry, stock age, saved-price margin, MRP discount,
and the current engine reason. Missing dates/zero denominators show Unknown.
Refresh and download the category snapshot as JSON. Values are decision-support
indicators; actual revenue, sell-through, realized margin and waste savings remain
unavailable without transaction/stock-movement ingestion.

A local application built around the supplied PriceNode HTML MVP. Inventory,
recommendations, decisions and audit events are stored in SQLite on this computer.
No cloud account or dependency installation is required. Node.js 24+ is required.

## Run

Double-click `Start PriceNode.cmd`, keep the terminal open, and visit
http://127.0.0.1:4173. Alternatively, run `npm start` in this folder.
Stop with Ctrl+C. Restarting preserves your store.

## First store workflow

1. Inventory → add products or import CSV. Category samples are explicitly
   demo data and can be added alongside existing stock.
2. Evaluate prices. Review the explanation for each recommendation.
3. Approve or reject with a decision note. Approval changes the saved intended
   store price; it does not update a till or shelf label.
4. Export the price file and execute it using the store's established process.
   The export includes all saved saleable, in-stock prices in the selected category,
   not only new approvals.
5. Update stock and velocity from actual sales, then evaluate again.

Required CSV headers: `sku,item_name,stock,hourly_velocity,base_price,mrp,cost`.
Optional: `category,target_velocity,exp_hours,style_id,size,received_at,season_end_at,lifecycle,competitor_price,batch,price_ceiling,sale_status,pricing_mode`. Prices use INR; expiry hours are relative
to import time. Imported rows are validated as one transaction. Existing SKUs
are updated; products absent from the file remain in the store. Maximum 500 SKUs.

Use `example-import.csv` as a starting point. There is one expiry timestamp per
SKU. Represent each pharma batch using its own unique SKU; multiple lots under
one SKU and automatic FEFO allocation are outside this pilot's scope.

## Category policies

Select a category workspace to filter inventory, metrics, recommendations and
price exports. Evaluation always covers all categories. Activity log stays
store-wide. Category samples can be added beside existing inventory with distinct
DEMO-prefixed SKUs; loading the same category twice is rejected.

| Category | Operational policy and inputs |
| --- | --- |
| Perishables | Expiry required; MVP 24h critical / 48h warning thresholds, stock cover and only-down prices. |
| Apparel | Demand-led recovery, style/colour ID + size, broken M/L runs for XS/XXL/XXXL, 15% clearance within 30 days of season end / 35% within 7 days; stock age 90d → 15%, 180d → 25%. |
| Electronics | Demand-led recovery, received timestamp, current/previous/discontinued lifecycle. Previous generation → 10% base markdown, discontinued → 20%, stock age ≥90d → 10%. Optional entered competitor cap applies above the margin floor. |
| Pharma | Batch, expiry and retailer-verified ceiling required. Expiry 45d → 20% base markdown, 21d → 40%; cost floor; no demand-driven uplift; ceiling/base/saved price cap. |

Clearance percentages apply to base price; overlapping rules use the strongest
markdown, not compounded percentages. MVP velocity rules can produce a deeper
markdown inside the category floor. Non-pharma demand recovery has a 15% uplift
cap and MRP cap; clearance has a nominal 8% cost floor. Existing prices below
that floor are not raised by clearance. Policies have fixed pilot thresholds
and are versioned on recommendations (`sector-calendar-2`).
Conflicting margin floors above MRP or the uplift cap produce a manual-review
hold instead of a recommendation outside the permitted corridor.

Pharma ceilings are entered values, not fetched or legally validated. Medicine
classifications, statutory price lists and pharmacist authorization are not
implemented. Use manual pricing hold for lines that must not receive automated
recommendations. Quarantined/recalled/expired stock, pharma records missing
required details, ceiling breaches and zero stock are excluded from exports.
A ceiling breach can produce a downward correction recommendation; exporting
remains blocked until the saved price is within the ceiling. Conflicts with
cost require manual review. There is no temperature-monitoring integration.

Dates supplied in CSV `received_at` and `season_end_at` must be ISO timestamps
with a timezone (e.g. `2026-11-10T12:00:00+05:30`). Product-form dates use the
computer's timezone. Velocity always means units per hour across all categories;
sample electronics/apparel/pharma daily velocities are converted to hourly.
Omitted CSV category metadata is preserved on existing SKUs. Blank optional
metadata fields clear that value; blank category/enum cells retain the existing
or default choice. If category is omitted for a new item, expiry-bearing rows
default to perishables and others to general retail.

## Architecture and boundaries

- `engine.mjs`: MVP rules and calculations extracted by `extract_engine.py`.
  Operational calculations disable elasticity and EMSR. Engine A cannot raise a
  saved perishable price; Engine B supports demand-led recovery inside MRP caps.
  Rules are the MVP defaults, not a store-specific policy configuration UI.
- `policies.mjs`: category dispatch, lifecycle/season rules, style-size relationships,
  pharma controls, sale holds and category sample datasets.
- `server.mjs`: local HTTP API, validation, SQLite transactions, approval freshness
  checks, CSV export, and JSON backup. Bound to loopback, with host/origin checks.
- `public/workspace.js`: category-aware browser workspace; no third-party scripts or fonts.
- `public/original-demo.html`: unchanged investor studio and simulator, separate
  from saved operational data. It still uses its original synthetic clock.
- `data/pilot.sqlite`: inventory and event history. Monetary prices are persisted
  as integer paise; the original recommendation model computes in rupees and is
  quantized at the boundary. Stock-at-cost is an estimate for fractional stock.

This is a trusted, single-computer workspace without user authentication. It
does not identify individual managers: notes and timestamps record decisions,
not verified user identity. Do not expose this server to the internet. Cloud
hosting, accounts/roles, device delivery acknowledgements, POS reconciliation,
sales ingestion, configurable policy thresholds and multi-batch allocation are
subsequent work. No measured margin improvement is claimed.

Inventory is entered/imported, not automatically decremented by sales. Expired
products appear on the worklist and are excluded from price exports. They must
still be removed from physical sale. Expiry timestamps are stored in UTC;
the product form uses the computer's local timezone; pricing evaluates IST.

## Backup and recovery

Download backup from Activity log for a full JSON record. This version has no
JSON restore UI. To create a restorable database backup, stop the application,
then copy the entire `data` folder to another location. Restore that folder with
the application stopped. Never replace the database while the server is running.

## Verification

`npm test` runs engine guards, category policies, style-peer changes, legacy
database migration, atomic import, decision idempotency, stale proposal
protection, persistence, HTTP security checks, category export and backup. The Node SQLite
API emits an experimental-feature warning on the installed Node version.

There are no live hardware, POS or ERP integrations in this version. Actual store
execution remains manual and unverified by this application.

## Historical elasticity preview (0.5)

Open Price planner and scroll to Learn elasticity from sales history. Upload
a daily JSON array for an existing inventory SKU, then specify target units and
a horizon of up to 24 hours. The server fits weekday-controlled log-demand,
reports holdout error and an approximate interval, and solves a bounded price.
It never applies the result automatically. See docs/CALIBRATION.md for required
fields, eligibility gates, research links and limitations. The fixture
sample-data/calibration-example.json is mathematically generated test data,
not real retailer evidence; its SKU CAL must exist in the workspace to quote.

## PriceNode 0.8.2 pilot workflows

### Observed sales and stock

In Live Store, import inventory first. Open **Analytics → Store sales and baseline → Import POS and closing stock CSV**. Convert the retailer export to one row per SKU and completed IST date using this header.

```csv
sku,date,units,revenue_paise,closing_stock
ITEM-1,2026-11-20,3,29700,12
```

Use nonnegative integer values. Revenue is the retailer’s approved realized revenue measure in paise. Confirm the retailer's tax and returns convention before comparing periods. Signed returns and fractional units require an agreed transformation before import. Closing stock is optional, represents end-of-day inventory, and does not update pricing inventory. Split large files by date into batches of up to 5,000 rows, also subject to the request limit. Fix rejected rows and retry the full file. A corrected export replaces matching SKU-date rows. Repeating an identical file leaves the ledger and audit trail unchanged.

The current and preceding equal-length periods use the same current category scope. Include zero-sales rows for tracked SKUs. Row coverage appears with each period. The app suppresses a difference when either period has incomplete SKU-day coverage, including when catalog membership changed. Revenue and unit differences describe the two periods. The app neither attributes them to pricing nor estimates realized margin or waste from this ledger.

### SQLite recovery

The JSON snapshot is for inspection. To include the POS ledger, market observations, synthetic history, and all other workspace tables, make a verified SQLite copy. Use the source checkout with Node.js 24 or later. Find the workspace folder under **PriceNode → About this internal build**.

```powershell
node backup-workspace.mjs "<workspace>\store.sqlite" "<new-backup-folder>"
node backup-workspace.mjs "<new-backup-folder>\store.sqlite" "<new-recovery-folder>"
```

Choose a new destination directory each time. The tool uses the SQLite backup API and checks database integrity and foreign-key consistency. It does not overwrite existing folders. Keep Demo and Live Store copies labeled separately. To rehearse recovery, open the copy in an isolated staging workspace and check inventory, approvals, history and the market log. For operational recovery, fully quit PriceNode, retain the original workspace directory including any WAL files, and place the verified copy in a fresh workspace directory of the matching mode. Keep the preserved directory until reconciliation is complete. Copy the complete workspace before any downgrade because older releases do not expose observed POS history.

## PriceNode 0.9.0

See [the 0.9.0 capability and operations note](docs/PRODUCT-CAPABILITIES-0.9.md) for current roles, POS schema, lots, export, pricing and verified staging recovery. The earlier sections describe historical releases. Generate the retailer PPTX and PDF with `python docs/retailer/build-retailer-docs.py` using python-pptx and reportlab.
