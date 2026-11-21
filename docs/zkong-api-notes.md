# Zkong API 4.3 integration contract notes

Read-only analysis of user-supplied `Zkong API 4.3.pdf` (295 PDF pages) and
`The 2nd generation demo kit.pdf` (2 pages). Page references below are **PDF
page numbers starting at 1**; the API document printed footer is one less.
No credentials were used, no referenced server was contacted, and no hardware
action was attempted. Examples below use placeholders, never supplied sample
accounts/passwords/tokens.

## Authentication and transport

- PDF p8: authenticate business calls using `Authorization: <token>` (raw token,
  not a documented Bearer scheme). Set `Language: en`; default is `cn`.
- p9–10: `GET /zk/user/getErpPublicKey`, no request parameters. Envelope:
  `{success:boolean,code:number,message:string,data:string}`; `data` is RSA public
  key material. Successful example uses code `10000`. The key changes; obtain a
  fresh key when login fails.
- p10–14: `POST /zk/user/login`, JSON body
  `{account:'<account>',password:'<RSA ciphertext, Base64>',loginType:3}`.
  Account is String(100); password is required encrypted string; ERP loginType is
  fixed at 3. Successful example uses **14014**, not 10000. Token is at
  `data.token`, not `data.currentUser.token` (the latter is null in the example).
  The text says validity is 7 days and HTTP 401 requires login again.
- `data.currentUser` includes id, roleId, agencyId, merchantId and storeId; some
  tenant IDs can be null for a higher-level account. Do not assume a merchant or
  store from a user role. `GET /zk/store/storeList` (p216–218) returns the stores
  the account can access; each record includes storeId, agencyId, merchantId.
- p290 Appendix II visually inspected: Java snippet creates a public key from an
  X509EncodedKeySpec, uses `Cipher.getInstance("RSA")`, encrypts
  `password.getBytes()` and Base64-encodes the result. KeyFactory/spec construction
  is omitted. **Padding and byte charset are not explicitly specified.** Common
  Java-provider RSA/ECB/PKCS1Padding and UTF-8 are implementation assumptions to
  confirm against a tenant sandbox. Do not silently claim OAEP or PKCS#1 v1.5 is
  conclusively specified by this PDF.
- Login table requires encryption for the password only. Introductory prose
  loosely refers to “encrypted account and password”; follow the request table
  for the mock contract and flag this ambiguity to vendor support.
- Examples use HTTP server addresses. They do not establish HTTPS availability
  for a particular tenant. Configure the deployment's approved HTTPS URL rather
  than hard-coding the example host; never send credentials to the document's
  third-party RSA demonstration webpage.
- Envelope `success` must be checked; successful codes differ per operation.
  Do not classify every non-10000 code as a failure or every HTTP 200 as success.

## Scoped product updates

**POST /zk/item/batchImportItem** (p15–26), JSON, raw Authorization header.

| Location | Field | Contract |
| --- | --- | --- |
| Body | agencyId, merchantId | Required Integer(20) |
| Body | storeId | Optional in vendor table; require explicit store scope in PriceNode |
| Body | requestId | Optional String(255); no documented exactly-once guarantee |
| Body | unitName | Optional integer, default0; set explicitly |
| Body | timezone | Optional string, e.g. GMT+08:00/GMT-05:00; used for automatic price times |
| Body | repricingFullUpdate | 1 clears previous promotions then adds new; 0 incremental/default |
| Body | itemList | Required list, max20,000 items |
| Item | barCode | Required String(100), unique product identifier |
| Item | attrCategory | Required String(100), template classification |
| Item | attrName | Required String(100), template attributes |
| Item | itemTitle | Optional String(500) |
| Item | productSku | Optional String(100) |
| Item | originalPrice, price, memberPrice | Optional nonnegative BigDecimal(20,5) |
| Item | stock1, stock2, stock3 | Optional BigDecimal(10,2), vendor permits negative values |

**Money, p17 visually checked:** unitName0 accepts integer amounts and divides by
100 with two decimal places, so PriceNode integer paise maps directly. unitName1
accepts decimal amounts with up to5 decimal places. Document wording uses
“yuan” in some tables; merchant templates/currency must be configured to display
INR. Do not imply that selecting a unit itself configures a currency.

`originalPrice` is described only as “Original price”; the PDF does not establish
that it is an MRP/regulated-ceiling field. PriceNode must enforce its own MRP and
category corridor before building the vendor request. Template names and field
mapping must be provided/verified, not inferred from PriceNode's category name.

Optional query fields (p16): `useExternalStoreId=1&externalStoreId=<id>`; external
IDs must already exist in ESL platform. `emptyNeedDelete` default1 lets empty
values overwrite data; use0 for narrow updates where blanks should preserve
existing fields. Avoid repricingFullUpdate1 without deliberate replacement intent.

Import result: successful example code17002, data null. Appendix p284 lists
17050 partial success and17051 all failed. Only17051 has an example (p26):
`data` maps **error keys to arrays of failed product barcodes**, for example a
template-error key or original-price-error key. No17050 success-boolean example
is present; partial results require per-item reconciliation, not an all-success
receipt. Never log raw vendor messages or entire response objects containing
tenant/user details.

## Binding and refresh

- p64–66, `POST /zk/bind/bindItemPriceTag/1` body required
  `{storeId,itemBarCode,priceTagCode}`; optional shelfNum and apMac. apMac designates
  an AP and the label must be within communication range. Successful example
  code13006 means accepted binding operation, not a separate proof of displayed price.
- p67–69, `POST /zk/bind/batchBind` body
  `{storeId,tagItemBinds:[{eslBarcode,itemBarcode}]}`. Both identifiers required;
  note the spelling differs from single-binding `priceTagCode/itemBarCode`.
- p81–82, `POST /zk/bind/updateForceByBarCodes` body
  `{storeId,barCodeList:[<explicit label barcodes>]}`. **An empty/omitted label
  list forces all tags under the store** according to the table. PriceNode should
  reject empty lists. Success example code10000 is request acceptance.
- p39–40, `POST /zk/bind/geyItemByPriceTagBarCode` (the path uses **gey**, not
  get) with `{priceTagBarCode}` returns the product bound to a label under the merchant.

## Delivery feedback and device state

**POST /zk/erp/log/listLog?page=0&size=10** (p124–129).

- Query `page` starts0; `size` default10, maximum2000.
- Body: explicit storeId; required createdTime. Exact example is
  `"2022-4-21,2022-4-27"` (start date, comma, end date). Validate actual dates;
  confirm zero-padding, timezone and inclusive-boundary behavior in sandbox.
- Optional body operation, status, priceTagBarCode, itemBarCode, itemName,
  shelfNo. Use **one** of feedBackTimeOrder or timeCostOrder, each asc/desc.
- Response data `{list:[...],totalElements}`. Log fields include id,
  itemBarCode, price, priceTagBarCode, operation, status, pushTime, feedbackTime,
  createdTime, taskId, returnCode and optional itemLogInfos with itemBarCode/price.
- Operation1 binding,2 unbind,3 forced refresh,4 product change,5 template change.
- Status2 success;14 success/image unchanged. Failure/exception states:3 timeout,
  4 retry-after-timeout,5 terminated,7 manual retry,8 no template,9 label offline,
  10 no AP,12 processing failure,13 not reported,15 no image information,
  16 tag-data anomaly,17 transmission error. Pending/unknown states must not be
  normalized to success.
- Correlate the intended label, SKU, price and operation time. A successful import
  alone is not physical label acknowledgement or POS reconciliation. A status14
  unchanged-image result does not prove a newly requested price was displayed
  without comparing the relevant log and intended image/price.

Device reads:

- p100–105: `POST /zk/erp/ap/list?storeId=<id>&page=0&size=10`, no body.
  online0 offline,1 online,2 upgrading,3 upgrade failed.
- p106–110: `POST /zk/erp/esl/list?page=0&size=10` body
  `{storeId,itemBarCode?,itemTitle?,priceTagCode?,oemModel?,shelfNo?}`. Table mentions
  searchBindRo but the example shows flattened fields; sandbox-confirm flattened
  request. Returned state0 offline/1 online, bindState0 unbound/1 bound,
  battery1–100, batteryLevel1–5, updateTime and lastCommuTime.
- Avoid exposing broader merchant-wide queries when a store-specific path is
  available; several vendor interfaces allow an omitted store to query all stores.

## Native vendor scheduling: separate from PriceNode planner

- p21–24: item `repricingList` max30. repricingType required1/2/3; date start
  required, end optional; time start/end required; explicit price OR discount
  (discountCalculationField required with discount). Not all weekly recurrence,
  overlap and restoration semantics are defined in this section.
- p255–260, `POST /zk/strategy/create` body storeId,name,startDate/endDate Long
  timestamps,templateAttrCategory,templateAttr,triggerType1 fixed-cycle/2 continuous,
  periodType0 daily/1 weekly/2 monthly,periodValue int[],periodTimes String[] in
  HH:mm:ss,selectFieldNameNum int[] (max5),itemActions containing itemId and
  fieldValues with at least one promotional attribute.
- **Weekly periodValue is1 Sunday through7 Saturday**; PriceNode/JavaScript uses
  0 Sunday through6 Saturday. Daily periodValue is empty; monthly values1–31.
- Do not equate vendor native scheduling with local draft/approval plans. Confirm
  timezone, timestamp units, end-exclusive behavior, overlaps, activation, and
  end-of-promotion restoration before enabling cloud schedule deployment.

## Important failure handling

Appendix p283–284 includes:11111 generic failure;14018 unknown user;14043 invalid
credentials;10031 excessive attempts locks account for3 hours;14056 expired
password;14041 merchant unavailable;14038 disabled account;10046 authorization
missing;10030 insufficient permission;19016 missing external store;19015 no
matching external store;19018 disabled/missing store;19019 agency mismatch;19027
merchant mismatch;17054 daily import license limit (10x license);17055 merchant
product license limit;10001 busy;10047 same-vendor concurrent import busy.

Bound retries and do not blindly replay writes after timeout. Preserve an
ambiguous/unknown execution state until status reconciliation. requestId exists
but the PDF does not promise idempotency or exactly-once writes. Serialize imports
within the configured vendor scope rather than concurrent batch submission.

## Demo kit requirements

The 2-page demo-kit sheet says20 assorted ESLs and lists supported sizes/models.
PDF p2 explicitly says a **ZAP-C wireless base station is necessary for complete
testing** because the labels use a private Bluetooth protocol. The sheet describes
a test account with6-month validity; confirm issuance and expiry with the vendor.
PDA scanner/accessories are listed separately. Prices, shipping costs and delivery
claims in this undated sheet are not verified current quotes. No purchase or
shipment action has been taken.

Before hardware testing obtain the approved tenant/server URL, dedicated test
account, agency/merchant/store IDs, configured template classification/attributes,
SKU-to-label bindings, online ZAP-C and labels, permitted test assortment, and an
agreed procedure for confirming displayed price versus POS price.

## Verification performed

Text extraction used the bundled pypdf runtime. PDF API pages17,18,126 and290,
plus demo-kit page2 were rendered and visually inspected for the money units,
mandatory fields, log range, RSA snippet and hardware prerequisite. Login table
on p11 was also visually inspected. No vendor endpoint was called. Padding,
tenant-specific template names, HTTPS availability, actual acknowledgements and
POS behavior remain unverified.
