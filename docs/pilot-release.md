# LapKart pilot release verification

Use the [PRD](prd.md) for scope and success criteria and the [ARD](ard.md) for
architecture and release gates. The prototype guides UI only. This checklist
defines evidence to collect; it is not an approval or a record of passing checks.

## Local preview is not staging approval

- From `backend/`, install with `python -m pip install -r requirements.txt` and
  start with `python -m uvicorn api.main:app`. With no `DATABASE_URL`, local
  mode uses `backend/lapkart.db` (SQLite). API docs are off by default.
- From `frontend/`, use `npm ci`, `npm run build` and `npm run dev`. Vite
  proxies `/api/` to `http://127.0.0.1:8000` unless `LAPKART_API_ORIGIN` is set.
  Check `/` and `GET /api/health` through Vite. The health contract is
  `200`, `application/json`, and exactly `{"status":"ok"}`. This is process
  liveness only, not a database or storage readiness check.
- Managed staging and pilot serve the UI and API over one HTTPS origin per
  environment and use isolated PostgreSQL and private object storage. Follow
  the [infrastructure handoff](../infra/README.md). Local SQLite, synthetic
  smoke results, and repository validation defaults do not sign off managed
  integrations, tooling, or any retailer policy.

## Approvals required

Record each decision with its approver, date and evidence location. Keep the
gate open when any required decision or evidence is missing.

| Gate | Decision needed |
| --- | --- |
| ARC-OQ-001 | Solution Architect and Engineering Lead record named owners and reviewers, document versions, review dates and repository paths. |
| ARC-OQ-002 | Retailer Cloud Operations approves platform, region, sizing, PostgreSQL version, storage limits, IaC tooling, secret and key configuration, and rollback window and artifact retention. |
| OQ-005 / 006 | Product and QA approve browser, device, accessibility and performance coverage; Retail Privacy names the evaluation closeout approver and confirms the privacy and purge policy. |
| ARC-OQ-005 | Retail Merchandising approves catalog, stock and compatibility rule inputs and ownership. |
| ARC-OQ-004 | Pilot Lead, QA Lead and Cloud Operations agree on staging workload, data volume, latency percentile and ceiling, concurrency, errors, restore time, alert thresholds and browser/device/accessibility matrix before staging validation. |
| ARC-OQ-006 / 008 | Privacy, Cloud Operations and the Pilot Lead approve backup/recovery policy, retention and purge scope, evaluator, cohort, scenarios, fictional fixtures and evaluation store. |
| ARC-OQ-009 | Engineering and Security approve build, lint, type, coverage, scan and SBOM commands and formats, severity source, and diff coverage calculation before assessing the candidate. |
| OQ-010 / ARC-OQ-011 | Pilot Lead and Cloud Operations name the selective recovery approver, operator, verifier and rerun/exclusion decision owner and agree on incident handoff before rehearsal. |
| ARC-OQ-010 | Engineering and Security approve public traffic controls before public validation; these are not an access gate or a change to private link validity. |

## Candidate checklist and evidence

Use one evidence record per immutable candidate. Record the commit and artifact
identifiers, staging environment and config revision, fixture version, execution
date, owner, approved commands or procedure, expected and observed outcomes,
and links to restricted, redacted reports. Record failures and rerun affected
checks after remediation; do not share the pilot URL while a required gate is open.

- [ ] **Build, coverage and supply chain:** Capture both app builds and all
  repository-supported lint and type checks. Attach unit and contract results,
  including the health response, and show at least 80% line coverage on new or
  changed application code using the approved calculation. Attach the candidate
  SBOM and dependency and application scan reports with findings dispositions;
  unresolved Critical or High findings block release.
- [ ] **Integration, security and end-to-end:** Attach staging results for access
  retirement: anonymous entry at the storefront and retailer tools, no
  sign-in UI or retired API routes, and no access-provider configuration.
  Verify private boundaries: public retailer projections exclude private
  checkout details, tracking credentials and audit records; invalid tracking
  links cannot open orders; storage objects are not public. Exercise real
  PostgreSQL: parallel last-unit checkout, replay after commit, decline and
  retry, all-or-nothing stock changes, catalog removal with order history
  intact, admin corrections and audit consistency, and participant-data
  cleanup. The no-sign-in and private-boundary checks, checkout concurrency
  and retry checks, and cleanup are mandatory independently of coverage.
  Attach browser, device and keyboard results for the agreed matrix, including focus, recoverable errors and comparison labels.
- [ ] **Storefront browsing:** On the agreed phone and desktop layouts, follow
  Home links to featured products, offers, all five populated laptop brands,
  and all six accessory categories. Combine search and filters, clear a
  no-match result, open a listing, and return to the filtered catalog. Check
  that essential controls are not clipped, zero stock disables Add to cart,
  and missing media shows a readable fallback. With keyboard only, repeat
  browsing and recover from a failed catalog read with Retry; verify visible
  focus and that a successful zero-result read does not offer Retry.
- [ ] **Staging load (ARD-OPS-001):** Run the approved workload with
  representative synthetic data: catalog, comparison and checkout alongside
  application-served images and retailer activity. Record workload mix, duration,
  achieved concurrency, latency distributions and errors against signed
  thresholds; capture application, database and private-media saturation.
- [ ] **Recovery (ARD-OPS-002):** Restore a representative synthetic database
  and associated media into an isolated destination. Time from restore start
  through validation and readiness; compare with the approved restore-time and
  recovery-point objectives. Check order/stock consistency and media access.
  Include synthetic records representing already-purged participants; keep the
  restored copy out of service until the purge is reapplied and independently
  verified. Record timings, data checks and the verification sign-off separately
  from the application rollback rehearsal.
- [ ] **Selective recovery:** Complete the [restricted recovery rehearsal](pilot-selective-recovery.md)
  in managed staging. Verify audited corrections, checkout-safe reconciliation,
  surviving valid writes, immutable receipts and working private links. Record
  approval and verification evidence, including the ARC-OQ-011 disposition
  process. Recheck the reviewed task catalog and stock before evaluation.
- [ ] **Monitoring and privacy:** Use redacted logs/traces with route templates,
  safe correlation identifiers, timings and failure categories. Track aggregate
  rates and latency, separating simulated declines and stock conflicts from
  service failures. Monitor aggregate public retailer mutation rates. Verify
  that alerts for unexpected server errors, latency,
  database saturation, and backup or purge failures reach the approved
  Operations responder. Check redaction across app, edge, error and storage
  telemetry: exclude emails, credentials, raw queries or
  dynamic identifiers, request/order payloads, fictional delivery data and
  correction text. No participant-level metric dimensions; keep admin audit
  records in restricted PostgreSQL, not in telemetry.

## Before sharing the pilot URL

1. Pass staging readiness and every PRD Must check on the exact candidate:
   anonymous storefront and retailer entry; responsive home; laptop and
   accessory catalogs, search/filters and details; comparison and compatible
   recommendations; cart; simulated checkout, including decline/retry and
   stock handling; confirmation and private tracking; and retailer catalog,
   price, stock, order and status correction workflows. Include retired-route,
   private-boundary, and closeout checks.
2. Load only approved catalog, prices, pilot stock, private media and reviewed
   compatibility rules. Do not import legacy identities, orders, carts or
   other commerce records into the public pilot. Do not copy pilot participant
   data into staging or local development. Record approved input revisions.
3. Agree the evaluator, cohort, scenarios, rubric and fictional fields. Recruit
   participants outside LapKart; recruitment neither grants nor gates access.
   Brief participants on fictional checkout and simulated payment and delivery.
   Do not collect payment credentials or perform fulfillment. Share the same
   public URL only after staging readiness and all Must gates are signed off.

## Rollback

Only redeploy a retained artifact that passes no-sign-in and private-boundary
checks against the current schema. If no artifact qualifies, keep the pilot
offline rather than restoring sign-in or exposing private records. Keep
application rollback separate from database restore and purge verification.

## KPI-001 and FEAT-001 closeout

The evaluator records outcomes outside LapKart in the approved retailer-controlled
evaluation store. Record the cohort/scenario versions, starter count (not people recruited), abandonments, and unassisted completions.
Count a completion only if the
participant selects a laptop that meets the scenario and an accessory that
satisfies reviewed compatibility rules, with no facilitator prompt. Count
abandonments, assisted attempts and unsuccessful selections in the denominator
but not the numerator. Checkout is not part of the measure.

Calculate `100 × unassisted completions / starters`, report counts and compare
against the PRD target of at least 80%. If nobody starts, report the rate as
not measurable. The observed result establishes the initial pilot benchmark;
it is not evidence of improvement or live sales performance.

At FEAT-001 closeout, the evaluator hands the approved de-identified aggregate
to the Pilot Lead and identifies participant-linked records and exports in the
restricted purge inventory for the authorized closeout owner. Confirm removal
of participant-level evaluation data along with other in-scope records; record
verified deletion and any restricted backups awaiting approved expiry. Retain
only approved de-identified results with no link to individual participants or orders.
Do not add participant analytics to the application.
