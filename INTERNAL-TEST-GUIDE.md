# PriceNode 0.4.0 — unsigned internal Windows x64 build

## Try it

1. Run `PriceNode-Internal-Setup-0.4.0-x64.exe` from the release folder.
2. Install for your Windows user, choose the destination and create shortcuts.
3. Open **PriceNode Internal**. Choose **Demo workspace** for the seeded samples.
4. Open **Analytics**. Change category and decision period; inspect the SKU signals.
5. Review a price recommendation, approve/reject it with a note, then refresh Analytics.
6. Export the saved price file and download an analytics snapshot.
7. Close and reopen: the records should remain in the selected workspace.
8. Choose **PriceNode → Switch workspace**, then **Live Store**. It must start
   empty and reject category samples. Use only disposable test inventory here.

The build is unsigned and may trigger Windows trust warnings. Handle any trust
decision yourself according to your organization's policy. No automatic update
or remote price delivery is enabled. Do not use this build to operate live prices.
Approval saves an intended price; confirm POS/shelf execution separately.

## Check the 0.4 planner

1. Open Price planner in Demo workspace. Create a SKU-specific date/weekday plan.
2. Try a full-day window, then an overnight window. Preview instants before,
   within and at the exclusive end of each window. Include drafts for scenarios.
3. Approve with a note and preview again. Preview leaves saved prices unchanged.
4. Evaluate prices inside the window. Review and approve the resulting proposal
   separately. Ending the plan window does not automatically restore a price.
5. Set weekday/month seasonality factors, apply controls to the profile, enter
   a reason and save. Advanced JSON supports calendar events and time bands.
6. Generate sample history with seed 42 and 90 days; inspect the holdout metrics
   and download JSON. This does not import synthetic records into a store.
7. Expand the Zkong payload preview. Supply explicit agency/merchant/store IDs
   and template classification/attribute mappings. Inspect the local JSON only.
   No vendor request or physical label update occurs.

Equal-priority matching plans block recommendations; floors, MRP and category
restrictions remain enforced. Assumed demand is not a validated sales forecast.

## Data and recovery

Demo and Live Store databases are separate. The About menu shows their folder.
The installer contains neither the developer database nor test records. Close
PriceNode before backing up/copying its workspace folder. Uninstall preserves data.
There is no in-app restore workflow in this internal build.

## Test record

Automated checks cover calculation fixtures, category policies, imports,
approvals, persistence, migration, API boundaries and analytics. Isolated Electron
smoke runs cover the bundled SQLite runtime, rendered analytics, Node isolation
and rejection of unauthenticated desktop API calls. Packaged-app testing is
distinct from installing on a clean retailer machine.

Before retailer release, complete a clean-PC installation/reinstallation/upgrade
test, crash and backup/restore drills, retailer CSV acceptance, named-user approvals,
policy sign-off, POS reconciliation, and code signing.

When reporting an issue, include the app version, workspace mode, steps, expected
versus observed results, and a redacted screenshot/log. Review logs before sharing;
do not send store data or the database without authorization.
