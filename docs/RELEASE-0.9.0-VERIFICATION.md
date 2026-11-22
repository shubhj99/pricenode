# PriceNode 0.9.0 release verification

## Implementation files

| Area | Files |
| --- | --- |
| Workspace authentication, approvals and audit | auth.mjs, governance.mjs, server.mjs, desktop/main.mjs, planning-store.mjs |
| Pricing and forecasts | pricing09.mjs, policies.mjs, calibration.mjs, count-demand.mjs, target-price.mjs, strategy.mjs, market.mjs |
| Store records and recovery | lots.mjs, pos-ledger.mjs, recovery09.mjs, executive-report.mjs, analytics.mjs |
| Renderer | public/index.html, public/workspace.js, public/login.html, public/login.js, public/pilot09.js, public/pilot09.css, public/analytics-ui.js, public/calibration-ui.js, public/market-console.js, public/strategy-ui.js, public/pos-ui.js |
| Tests and packaging | release09-tests.mjs, stress09.mjs, package.json, package-lock.json |
| Product documents | README.md, docs/PRODUCT-CAPABILITIES-0.9.md, docs/retailer/build-retailer-docs.py, retailer PowerPoint and PDF |

The 0.8.2 source and working-tree documentation preceded this work. The release uses the 0.9 policy context on application entry points. Existing legacy math and API fixtures still run.

## Verification commands

| Command | Observed result |
| --- | --- |
| `npm test` | Exit 0, 72 passed, 0 failed, 0 skipped. Independent rerun matched. |
| `node stress09.mjs 900` | Exit 0, 12,000 synthetic quotes and 400 independent solver comparisons. |
| `node stress09.mjs 901` | Exit 0, second seed independently verified. |
| `node_modules/electron/dist/electron.exe planner-ui-tests.cjs` | Exit 0, isolated planner and calibration regression harness. |
| `node_modules/electron/dist/electron.exe . --smoke-test --test-data-dir="<isolated directory>"` | Exit 0, Demo sign-in, role changes, scanner states, token enforcement and three layouts. |
| `npm run make -- --config.directories.output=release/0.9.0-final --config.compression=store` | Exit 0, unsigned Windows x64 installer. Verified 25 runtime files against the ASAR. |
| `release/0.9.0-final/win-unpacked/PriceNode Internal.exe --smoke-test --test-data-dir="<isolated upgrade fixture>"` | Exit 0, packaged build opened a copy of the 534-SKU 0.8.2 workspace. |
| `python docs/retailer/build-retailer-docs.py` | Exit 0 with bundled Python. Both delivered files generated and rendered. All seven slides and three pages visually checked. |

Initial red findings included a session cookie scoped too narrowly for navigation, an analytics provenance regression, and a perishable approval that became stale during ordinary review. The final checks passed after correction. The expired approval still fails at the boundary. A separate isolated Executive HTTP probe returned CSV, HTML and PDF with HTTP 200. The PDF parsed successfully.

## Pilot and evidence limits

This is an unsigned local release. The operator records the shelf and till observations. Zkong remains preview/mock, and Hanshow remains prospective. Retailer-specific CSV acceptance, causal elasticity, control-store impact, live POS write-back and physical ESL acknowledgement remain unverified. The in-app restore validates and stages a copy with a rollback snapshot. Activating a staged restore follows the documented closed-app process. Whole-SKU lot pricing uses the earliest eligible expiry and highest eligible cost. The cost and waste business definitions require retailer agreement and complete coverage.

## Reinstallation status

The 0.8.2 workspace backup passed SQLite integrity and foreign-key checks. The approved NSIS command used `/S /allusers` with Windows elevation. Windows returned a cancelled UAC request before the installer ran. The registry still reported 0.8.2. The installed-build smoke check remains pending.
