# Architecture Requirements Document (ARD)

## Document Metadata

- **Product/Application:** LapKart
- **Document ID:** ARD-LAPKART
- **Version:** TBD — ARC-OQ-001
- **Status:** Draft
- **Architecture Owner:** Solution Architect; named owner TBD — ARC-OQ-001
- **Contributors:** TBD — ARC-OQ-001
- **Last Updated:** TBD — ARC-OQ-001
- **Reference PRD:** `PRD.md`

---

## 1. Architecture Summary

LapKart is a same-origin React application backed by one modular FastAPI deployment and PostgreSQL. It supports a simulated retail pilot open to anyone with the storefront URL, not a live commerce channel. PostgreSQL holds the curated catalog, browser-scoped anonymous carts, pilot stock, and simulated orders. Order placement and stock decrement commit together. Private managed object storage holds product images; LapKart serves images for published listings without requiring sign-in.

Neither shoppers nor retailer-tool users sign in. Anyone who can access the pilot can use the retailer tools, including their catalog, stock, and simulated order mutations. Retailer order responses expose order IDs, items, quantities, totals, and statuses, but not checkout details or private tracking links. A private link shown at confirmation opens the corresponding shopper order in any browser and remains valid until order cleanup. The pilot runs on a managed cloud application platform in a retailer-owned account, isolated from staging. The design prioritizes verified compatibility, protection of private order details, reliable simulated checkout, selective recovery from disruptive public edits, and verifiable participant-data removal. No real payment, fulfillment, or live retail integration is part of the architecture.

## 2. Architecture Drivers

- PRD-FR-001 and PRD-NFR-001 — Keep the storefront and retailer tools usable without sign-in or invite checks; require the corresponding private link for full shopper order details after confirmation.
- PRD-FR-002, PRD-FR-003, and PRD-FR-004 — Support curated merchandising, catalog detail, availability, and specification-based discovery.
- PRD-FR-005 and PRD-FR-006 — Compare up to three laptops using consistent fields and recommend accessories only when all required rule inputs support the match.
- PRD-FR-007, PRD-FR-008, and PRD-FR-009 — Maintain accurate cart totals, place simulated orders atomically, and preserve order details after catalog changes.
- PRD-FR-010 and PRD-FR-011 — Expose catalog, stock, pricing, and simulated order management without sign-in; record changes and correction reasons without claiming an authenticated actor.
- PRD-FR-012 — If the wishlist ships, keep saved items in the browser where they were added.
- PRD-NFR-002 — Do not collect real email for pilot access or order tracking; remove participant-linked data after evaluation and retain only de-identified aggregate results from participant data.
- PRD-NFR-003 — Keep core shopper flows usable on representative phone and desktop layouts and with keyboard-only navigation.
- CON-001 through CON-005 — Pilot open to anyone with the storefront URL, no real payment or fulfillment, fictional checkout data, retailer-curated data without live integrations, no taxes or delivery fees, and readiness-based release planning.

## 3. Architecture Principles

1. Make PostgreSQL authoritative for order placement and pilot stock. Treat browser state, quotes, and displayed availability as non-authoritative.
2. Enforce the distinction between public retailer order summaries and private shopper order details on the server. Prefer no recommendation over an unverified compatibility claim.
3. Reuse established repository and platform patterns where appropriate.
4. Keep presentation, orchestration, domain, integration, and persistence concerns separated.
5. Minimize participant data throughout collection, operational telemetry, evaluation, and recovery.

## 4. System Context

### 4.1 Actors

- **Shopper** — Opens the storefront without signing in, browses, compares, selects accessories, and places simulated orders. Saves the private link to track a particular order later.
- **Retail administrator** — Maintains curated products, images, prices, and stock; views simulated order summaries and updates statuses. This is an operating responsibility, not an application access role; any pilot visitor can use the same tools.
- **Retail IT and operations** — Operate retailer-owned environments and execute recovery and closeout procedures using restricted infrastructure access separate from LapKart.
- **Pilot evaluator** — Runs the unassisted selection exercise and produces de-identified aggregate results. No evaluator application role is assumed; see ARC-OQ-008.

### 4.2 External Systems

| ID | System | Purpose | Interface | Owner |
|---|---|---|---|---|
| EXT-003 | Managed application platform and telemetry | Host environments and receive redacted logs, metrics, and traces | Managed deployment and telemetry interfaces; provider TBD — ARC-OQ-002 | Retailer Cloud Operations; platform operated by selected provider |
| EXT-004 | Private managed object storage | Store retailer-managed product image bytes | Private object API; provider TBD — ARC-OQ-002 | Retailer Cloud Operations |

The payment simulator is internal. LapKart has no payment processor, carrier, tax service, or live retail catalog or inventory interface.

## 5. Technology Stack

| Layer | Technology | Version/Constraint | Rationale |
|---|---|---|---|
| Frontend | React | Use the repository-supported React stack | Standard frontend technology stack for generated applications. |
| Backend | FastAPI | Use the repository-supported FastAPI stack | Standard backend API technology stack for generated applications. |
| Data | PostgreSQL | Provider-supported version TBD — ARC-OQ-002; single transactional system of record | Makes atomic placement, stock enforcement, and purchase snapshots possible in one database. |
| Image storage | Private managed object storage | Provider TBD — ARC-OQ-002; no anonymous reads at the object store | Keeps image bytes out of PostgreSQL while LapKart serves catalog images without sign-in. |
| Hosting | Managed cloud application platform | Retailer-owned account, provider TBD — ARC-OQ-002 | Reduces infrastructure administration while retaining retailer control of access and environments. |

## 6. Logical Architecture

### 6.1 Components

FastAPI components are modules of the same backend, not independently deployed services. Repository path assignments are TBD under ARC-OQ-001.

#### COMP-001 — React Storefront and Admin Interface

- **Responsibility:** Render responsive shopper and admin workflows, including the laptop comparison table and simulated checkout.
- **Inputs:** User actions, API responses, and image responses.
- **Outputs:** Same-origin requests and accessible product, form, confirmation, and tracking views.
- **Dependencies:** COMP-003 through COMP-007 over their exposed interfaces.
- **Repository Area:** TBD — ARC-OQ-001.

#### COMP-003 — Catalog and Media

- **Responsibility:** Serve curated home content, laptop and accessory listings, search, filters, product detail, and listing images without sign-in.
- **Inputs:** Search and filter values, product identifiers, image references, and validated catalog mutations from COMP-007.
- **Outputs:** Paginated results (assumption), normalized specifications, prices, availability, and image bytes.
- **Dependencies:** PostgreSQL, EXT-004.
- **Repository Area:** TBD — ARC-OQ-001.

#### COMP-004 — Comparison and Compatibility

- **Responsibility:** Align laptop fields, enforce the comparison limit, and evaluate retailer-reviewed compatibility rules.
- **Inputs:** Laptop identifiers, current published specifications, accessory records, and approved rules.
- **Outputs:** Comparable rows, verified accessory matches with their basis, or no verified matches.
- **Dependencies:** COMP-003 and PostgreSQL.
- **Repository Area:** TBD — ARC-OQ-001.

#### COMP-005 — Cart and Simulated Checkout

- **Responsibility:** Persist anonymous browser-scoped carts, calculate quotes, run success or decline simulations, and coordinate atomic order placement and stock updates.
- **Inputs:** Anonymous cart cookie, item quantities, fictional checkout details, selected simulation outcome, and submission identity.
- **Outputs:** Cart totals, validation and retryable business errors, or committed order confirmation including its private tracking link.
- **Dependencies:** COMP-003, COMP-006, PostgreSQL.
- **Repository Area:** TBD — ARC-OQ-001.

#### COMP-006 — Orders and Tracking

- **Responsibility:** Persist order snapshots and current status, issue and verify private tracking credentials, provide distinct private and public order projections, and enforce legal status changes and corrections.
- **Inputs:** Order data from checkout; private tracking credential or public order ID, depending on the read; validated status commands.
- **Outputs:** Unique public order IDs, private confirmation and tracking details, public order summaries, and recorded status transitions.
- **Dependencies:** PostgreSQL.
- **Repository Area:** TBD — ARC-OQ-001.

#### COMP-007 — Admin Operations and Audit

- **Responsibility:** Provide public catalog, inventory, and order management. Record changes for restricted operational review and selective recovery. Expose analytics only if that deferrable feature is selected.
- **Inputs:** Validated product and image changes, stock and pricing adjustments, order status commands, and correction reasons.
- **Outputs:** Updated catalog state, public order summaries, and access-restricted audit records. The public retailer interfaces do not serve the audit records.
- **Dependencies:** COMP-003, COMP-006, PostgreSQL, EXT-004 through the media adapter.
- **Repository Area:** TBD — ARC-OQ-001.

### 6.2 Data Flow

1. A visitor opens the storefront or retailer tools without signing in. No account, invite, or role is created. Cart operations use a server-issued anonymous cookie scoped to one browser.
2. React requests catalog data and media on the same origin. COMP-003 reads current catalog information from PostgreSQL and streams images for published listings from private storage. COMP-004 uses the same catalog fields for comparison and evaluates approved rules against known inputs; incomplete inputs do not yield verified matches.
3. A shopper edits their browser-scoped cart and reviews a server-calculated quote. COMP-005 revalidates the cart, price, availability, and quote on submission. A decline leaves cart, stock, and orders unchanged. On success, PostgreSQL commits stock decrement, the order and its purchase snapshots, tracking credential records, the successful submission identity, and the cart update together. Confirmation follows commit and displays the private link.
4. COMP-006 verifies the private tracking credential on each private read. COMP-007 exposes only the public order projection and validates public changes; each successful database mutation is recorded with its audit event. Tracking reads the latest committed status when reopened or refreshed.
5. The hosting platform receives redacted operational telemetry, not admin audit payloads. After evaluation, operations execute and verify participant-data purge and backup controls under ARD-DEC-007.

## 7. Architecture Decisions

### ARD-DEC-001 — Same-Origin Modular Application

- **Status:** Accepted
- **Related Requirements:** PRD-FR-001, PRD-FR-002, PRD-NFR-001, PRD-NFR-003

**Decision**

Deploy a React storefront and admin interface and one modular FastAPI backend behind a common HTTPS origin. Route API and media requests to FastAPI. Use a secure, server-managed anonymous cart cookie; it is not a sign-in session.

**Rationale**

A single deployment boundary fits the pilot and avoids cross-origin credential configuration and distributed service coordination.

**Consequences**

- Modules share a release lifecycle; application boundaries remain explicit. Protect cookie-bound cart and checkout mutations against request forgery. Apply same-origin request checks to browser-initiated retailer mutations without treating those checks as authorization or making the interfaces staff-only.

**Alternatives Considered**

- Separate storefront/admin backends, service-per-domain deployment, and cross-origin clients add infrastructure and access-control complexity without a pilot need.

### ARD-DEC-002 — PostgreSQL for Transactional Commerce State

- **Status:** Accepted
- **Related Requirements:** PRD-FR-007, PRD-FR-008, PRD-FR-009, PRD-FR-010, PRD-FR-011, PRD-FR-012

**Decision**

Use PostgreSQL as the transactional system of record and persist one cart per server-issued anonymous cart credential. The same browser can reopen the cart while its cookie and cart record remain valid. Use a database-enforced unique submission key scoped to the cart for successful orders. Bind a successful key to the original request. In the placement transaction, check for a prior success, serialize inventory changes with row locks or equivalent conditional writes, and commit the order, tracking credential records, stock, cart update, and submission outcome together. Preserve immutable purchase-time line descriptions, quantities, prices, and final totals. Store money as integer minor units with a currency code (assumption; currency TBD). For admin status updates, check the expected current status and record the transition in the same transaction; ordinary progression is one step, and corrections require a reason.

**Rationale**

One transaction prevents partial placements and overselling and lets a shopper recover a committed result after a lost response. Purchase snapshots allow catalog changes without rewriting history.

**Consequences**

- Checkout and admin stock updates must share database concurrency controls. A stale quote requires review before placement; a standard status update based on stale state must be retried from the latest state.
- A different browser does not inherit the cart. If the optional wishlist ships, store only saved product IDs in the current browser. Remove a saved entry only after the server confirms the cart addition; do not assume a transaction spans browser storage and PostgreSQL.

**Alternatives Considered**

- MySQL and single-instance SQLite were considered; PostgreSQL was selected for transactional concurrency and managed deployment. A browser-only cart was not selected; server-side cart state and revision checks are retained without a shopper identity.

### ARD-DEC-003 — Public Pilot Access and Private Order Tracking

- **Status:** Accepted
- **Related Requirements:** PRD-FR-001, PRD-FR-009, PRD-FR-010, PRD-FR-011, PRD-NFR-001, PRD-NFR-002

**Decision**

Expose storefront and retailer-tool pages and endpoints without account, sign-in, invite, or role checks. Remove the emailed sign-in, retailer federation, and account order history flows. Issue a cryptographically random tracking credential independent of the public order ID. Only the matching credential opens the full shopper view, without dependence on a cart cookie or prior browser session. Return the link at confirmation and, if a placement response is lost, only through an exact replay of the original submission scoped to the original cart. Keep the link valid until the order is removed at cleanup. Do not offer a link lookup, replacement, or reissue flow if it is lost or shared. Construct public retailer order responses from an explicit allowlist of IDs, items, quantities, totals, and statuses.

**Rationale**

The pilot no longer uses identity to enter the app or to operate retailer tools. Possession of the private link grants access to one order's full details without an account; knowledge of the public ID does not.

**Consequences**

- Confirmation tells shoppers to save the link and keep it private. Anyone who receives it can open that order until cleanup. A cart cookie alone grants no order access.
- Anonymous retailer edits cannot be attributed to an authenticated person. Operational audit and recovery remain restricted outside the public app.

**Alternatives Considered**

- Browser-only tracking would prevent reopening an order in a fresh browser. Early expiry and link replacement were not selected for the pilot.

### ARD-DEC-004 — Private Product Media

- **Status:** Accepted
- **Related Requirements:** PRD-FR-003, PRD-FR-10

**Decision**

Store media bytes in private managed object storage and object references in PostgreSQL. Serve images for published listings through LapKart without a session. Resolve image requests through valid listing associations rather than arbitrary object keys. Media for unpublished listings is available only through the corresponding retailer workflow, which is also public under PRD-FR-001.

**Rationale**

The object store handles image bytes without exposing the storage interface or bypassing LapKart's listing and media validation.

**Consequences**

- Image delivery consumes application bandwidth and is included in load validation. Restrict uploads by validated file type and approved limits; clean up unreferenced objects under a documented policy.

**Alternatives Considered**

- PostgreSQL blobs would grow database backups; externally hosted URLs would shift access and retention control outside LapKart.

### ARD-DEC-005 — Deterministic Recommendations

- **Status:** Proposed
- **Related Requirements:** PRD-FR-004, PRD-FR-005, PRD-FR-006, PRD-FR-013

**Decision**

Use normalized, typed attributes for comparable specifications and compatibility inputs. Evaluate versioned, retailer-reviewed rules in the application using current published data (assumption). Return a reason for each verified match. Missing required inputs or failed checks suppress the compatible label. If deferred purchase-based suggestions ship, keep their evidence separate from compatibility verification.

**Rationale**

Deterministic checks can be reviewed against curated examples and do not confuse popularity with fit or connectivity.

**Consequences**

- Normalization and approved rules are pilot data dependencies. A missing attribute must remain distinguishable from zero or an explicit unsupported value.

**Alternatives Considered**

- Manual pair lists were not selected as the primary approach because they require review for each pair. Unverified matches with a warning do not satisfy the approved compatibility requirement.

### ARD-DEC-006 — Managed Environments, Reversible Releases, and Telemetry

- **Status:** Accepted
- **Related Requirements:** PRD-FR-008, PRD-NFR-001, PRD-NFR-002

**Decision**

Use local development, separate synthetic-data staging, and an isolated pilot on a managed platform in the retailer’s account. Provision managed environments from version-controlled infrastructure as code, retain the prior deployable artifact, and keep schema changes backward-compatible during the rollback window. Send redacted logs, metrics, and request traces to the platform; keep restricted admin audit records in PostgreSQL. Agree numeric latency, concurrency, and recovery targets and validate them through staging load and restore exercises before sharing the pilot URL. A rollback artifact may serve the public pilot only after it passes the no-sign-in and private-order exposure checks against the current schema.

**Rationale**

Staging provides comparable evidence without participant data. Artifact rollback restores application code without undoing valid pilot transactions.

**Consequences**

- Destructive schema changes wait until the rollback window closes. Recovery and rollback have separate runbooks. The support team needs access to platform telemetry without routine access to administrative audit records.

**Alternatives Considered**

- Local-only release testing would not verify hosted behavior. Manual provisioning or a roll-forward-only approach would not provide the selected rollback and reproducibility controls.

### ARD-DEC-007 — Verified Closeout and Restore Safeguard

- **Status:** Accepted
- **Related Requirements:** PRD-NFR-002

**Decision**

After evaluation sign-off, purge pilot carts, participant-linked orders, tracking verifiers and replay material, submission records, related histories, and participant-level evaluation artifacts and exports. Without app identities, use the isolated pilot environment as the cleanup boundary for anonymous commerce records rather than assuming participant orders can be separated from other test orders. Remove participant-linked audit or log content if present. If any retired sign-in data exists, include it and any applicable provider-held copies in the purge inventory. An optional browser-local wishlist has no server-side records; document how participants clear site data, and do not treat copies on participant devices as server-managed. Restrict legacy backup access until expiry. Any restore containing purged data must remain isolated, repeat the purge as applicable, and pass verification before serving traffic. Retain only de-identified aggregate results from participant data. Verify that the deleted orders and their saved tracking links no longer resolve.

**Rationale**

Active-store deletion alone cannot prevent an older backup from reintroducing removed records.

**Consequences**

- Maintain a store and export inventory, closure marker, restore runbook, and evidence of purge and backup expiry; closeout evidence must not retain participant identifiers. The backup exception is temporary, access-restricted, and not a source for retained participant data.

**Alternatives Considered**

- Independently deletable backups and key retirement were not selected; the chosen model relies on managed expiry plus a restore gate.

### ARD-DEC-008 — Pilot Release Gates

- **Status:** Accepted
- **Related Requirements:** PRD-FR-001, PRD-FR-008, PRD-NFR-001, PRD-NFR-002, PRD-NFR-003

**Decision**

Require both application builds and repository-supported lint and type checks to pass. Require at least 80% line coverage for new or changed application code and passing anonymous access, private tracking isolation, checkout concurrency and retry, and participant cleanup tests. Block unresolved Critical and High dependency or application security findings, and produce an SBOM for each release candidate.

**Rationale**

The gate combines measurable coverage with direct evidence for the pilot’s highest-risk behavior.

**Consequences**

- Review release evidence against the exact candidate. Coverage cannot substitute for a required scenario or security check.

**Alternatives Considered**

- Whole-application coverage could obscure gaps in changed code; no coverage threshold and a Critical-only block provide weaker release checks.

### ARD-DEC-009 — Selective Recovery from Public Edits

- **Status:** Accepted
- **Related Requirements:** PRD-FR-008, PRD-FR-009, PRD-FR-010, PRD-FR-011

**Decision**

Record successful public retailer mutations in restricted PostgreSQL audit storage with affected resource, action, time, and relevant before/after values. Retailer Cloud Operations uses these records to reverse affected edits selectively, not to rewind the pilot database. Restore catalog and media references only after checking for intervening valid edits. Reconcile stock against intervening valid purchases and adjustments under the same database concurrency controls as checkout; do not overwrite it with a historical absolute value. Restore an affected status through a recorded correction with a reason. Preserve valid orders, their purchase snapshots, and private tracking links. Retain media needed for selective recovery under the policy in ARC-OQ-006.

**Rationale**

Public editing is intentional for this pilot. Selective compensation limits disruption without discarding unrelated transactions or invalidating confirmations.

**Consequences**

- Rehearse recovery after an anonymous edit followed by a valid checkout. Do not expose the audit or operational recovery interface through the public retailer tools. Coordinate treatment of affected evaluation sessions under ARC-OQ-011.

**Alternatives Considered**

- Reseeding the catalog or restoring a database snapshot can overwrite unrelated changes or invalidate valid checkout outcomes; neither is the routine response to disruptive public edits.

## 8. API and Integration Architecture

The routes below are proposed contracts (assumption), not existing endpoints. The React client and FastAPI share one origin. Use JSON for commerce resources and FastAPI OpenAPI for the REST contract. Share a safe error envelope with an error code, message, applicable field/item references, and correlation ID; do not disclose private order details or credentials. No sign-in, registration, or sign-out routes remain usable. Protect cookie-bound mutations against request forgery and enforce same-origin checks for browser-initiated retailer mutations.

### ARD-API-002 — Catalog and Media

- **Type:** REST
- **Operation/Topic:** `GET /api/v1/home`, `GET /api/v1/products`, `GET /api/v1/products/{id}`, `GET /api/v1/products/{id}/images/{imageId}`
- **Provider:** COMP-003.
- **Consumers:** COMP-001.
- **Authentication:** None.
- **Versioning:** `/api/v1`.

**Request/Input Contract**

Search text, supported typed facets including brand, price, processor, RAM and storage, category, and product or image identifiers.

**Response/Output Contract**

Curated home sections, matching catalog records, current availability and product details, or image bytes and content type for a valid published listing association. The object store is not publicly readable.

**Error Handling**

Reject invalid filter values; represent no matches as a successful empty result. Return not found for removed or inaccessible listings and images.

### ARD-API-003 — Comparison and Compatibility

- **Type:** REST
- **Operation/Topic:** `GET /api/v1/compare`, `GET /api/v1/products/{id}/compatible-accessories`
- **Provider:** COMP-004.
- **Consumers:** COMP-001.
- **Authentication:** None.
- **Versioning:** `/api/v1`.

**Request/Input Contract**

Two or three distinct laptop IDs for comparison, or one laptop ID for compatibility evaluation. React retains the existing comparison selection if the shopper attempts to add a fourth laptop.

**Response/Output Contract**

Aligned prices and specification rows with explicit unavailable values; verified accessory IDs and match explanations or an empty list.

**Error Handling**

Reject invalid IDs, non-laptops, and over-limit requests. Missing specification values never become implicit matches.

### ARD-API-004 — Cart and Simulated Order Placement

- **Type:** REST
- **Operation/Topic:** `GET /api/v1/cart`, `PUT /api/v1/cart/items/{productId}`, `DELETE /api/v1/cart/items/{productId}`, `POST /api/v1/checkout/quote`, `POST /api/v1/checkout/orders`
- **Provider:** COMP-005, collaborating with COMP-006.
- **Consumers:** COMP-001.
- **Authentication:** No sign-in. Resolve the cart using a server-issued anonymous cookie; do not accept a client-supplied cart ID as proof of access.
- **Versioning:** `/api/v1`.

**Request/Input Contract**

Product ID and positive quantity for cart updates; checkout submission carries reviewed quote or cart revision, fictional details, simulated outcome, and an `Idempotency-Key`. Do not accept client totals or payment credentials.

**Response/Output Contract**

Server-calculated product, quantity, price, and discount breakdown and total. Show that no tax or delivery fees are calculated. A committed placement returns private confirmation containing the unique public order ID, purchase details, fictional delivery details, Placed status, and private tracking link. Do not cache the private response.

**Error Handling**

Return field-level validation and item-specific stock conflicts; reject stale quotes and require review of recalculated totals. Declines do not reserve or change stock and allow an intentional retry with a new key. Replaying a committed key from the original cart with the same request returns the same confirmation and link even if the cart contents have since changed; conflicting reuse is rejected. A different cart cannot retrieve the original confirmation by replaying the key. Retry an uncertain submission with its original key. No rejected or declined submission produces a partial order or stock change.

### ARD-API-005 — Private Order Tracking

- **Type:** REST
- **Operation/Topic:** `GET /api/v1/orders/{id}/tracking`
- **Provider:** COMP-006.
- **Consumers:** COMP-001.
- **Authentication:** No sign-in. Require the matching tracking credential on every private read.
- **Versioning:** `/api/v1`.

**Request/Input Contract**

The private shareable link carries the public order ID and the tracking credential in a URL fragment. React sends the credential to the same-origin API in a request header, never in the API path or query. Verify that the credential matches the requested order. No order-ID-only private lookup or shopper order-list endpoint is provided.

**Response/Output Contract**

The corresponding order's ID, purchase snapshots, quantities, final total, fictional checkout details, and current simulated status. Do not echo the tracking credential or cache the response.

**Error Handling**

Use the same private-read failure behavior for unknown orders, missing or invalid credentials, and mismatched credentials. Present a message that a valid link is required without displaying private details. Safe reads can be retried.

### ARD-API-006 — Admin Catalog and Orders

- **Type:** REST
- **Operation/Topic:** `GET/POST /api/v1/admin/products`, `PATCH/DELETE /api/v1/admin/products/{id}`, `POST /api/v1/admin/products/{id}/images`, `GET /api/v1/admin/orders`, `GET /api/v1/admin/orders/{id}`, `PATCH /api/v1/admin/orders/{id}/status`
- **Provider:** COMP-007, collaborating with COMP-003 and COMP-006.
- **Consumers:** COMP-001 admin interface.
- **Authentication:** None. The `admin` route prefix identifies the tool, not an access role.
- **Versioning:** `/api/v1`.

**Request/Input Contract**

Validated product, price, stock, specification and image inputs; status change with expected current state and a correction reason when applicable.

**Response/Output Contract**

Saved catalog state or public order projection, and actionable validation errors. All retailer order responses, including successful status updates, use the same public field allowlist. Never return fictional customer or delivery details, private tracking links or credential material, or internal audit payloads. Persist old and new status and correction reason in the restricted audit record; do not expose the audit data through shopper tracking.

**Error Handling**

Reject invalid prices or stock, disallowed transitions, missing correction reasons, and stale edits where a concurrent change would be overwritten. Removing a product unpublishes it without altering order snapshots.

### ARD-API-007 — Optional Browser-Local Wishlist

- **Type:** Browser-local storage and cart integration; no wishlist REST API.
- **Operation/Topic:** Read, save, and remove product IDs locally; move an available item via ARD-API-004.
- **Provider:** COMP-001 if selected (assumption), using COMP-005 for cart updates.
- **Consumers:** COMP-001.
- **Authentication:** None. Cart updates use the anonymous cart cookie.
- **Versioning:** Activate only if selected under ARC-OQ-007.

**Request/Input Contract**

Product ID and operation. Resolve current listings through the catalog; validate availability and quantity on the cart write.

**Response/Output Contract**

Render items saved in the current browser. On a confirmed cart write, remove the corresponding local entry and display the updated cart. No server-side wishlist or cross-browser synchronization is provided.

**Error Handling**

If unavailable or the move would exceed stock, keep the saved item and explain why. If the response is lost, reconcile or retry the same cart write without adding another unit; use the original target quantity and cart revision or an equivalent idempotent write. Remove the local entry only after confirming the move succeeded.

## 9. Data Architecture

Classifications below are proposed (assumption) pending retailer review in ARC-OQ-006. Published catalog data and limited retailer order projections are public through LapKart; private checkout data, credentials, and audit records are not. The closeout rule applies to participant-linked records wherever duplicated, not only to primary tables.

### DATA-002 — Curated Catalog, Merchandising, Rules, and Pilot Stock

- **Purpose:** Store laptop and accessory listings, normalized specifications, prices, image references, merchandising, on-hand pilot stock, and the approved ruleset basis.
- **System of Record:** PostgreSQL for catalog and inventory. Proposed rule authority is a versioned application ruleset reviewed by the retailer; publication workflow TBD — ARC-OQ-005.
- **Classification:** Public for fields served by the storefront or retailer tools; Internal for other operational fields.
- **Retention:** Operational retention and removed-listing policy TBD — ARC-OQ-006. Removed listings do not appear in shopper reads.
- **Key Relationships:** Products referenced by DATA-003, DATA-004, and DATA-005; historical order values are independent snapshots.

### DATA-003 — Product Image Objects

- **Purpose:** Store retailer-managed media used in home, list, and detail views.
- **System of Record:** EXT-004 for image bytes, PostgreSQL for image-to-product associations.
- **Classification:** Public when served through a listing or retailer workflow; Internal for storage keys and orphaned objects.
- **Retention:** Orphan and version retention TBD — ARC-OQ-006.
- **Key Relationships:** Object keys map to DATA-002 and are not public URLs.

### DATA-004 — Anonymous Cart and Optional Wishlist

- **Purpose:** Persist a cart across visits from the same browser. If the wishlist ships, retain saved product IDs only in that browser.
- **System of Record:** PostgreSQL for carts; browser-local storage for the optional wishlist.
- **Classification:** Confidential for cart contents and local wishlist; Restricted for the cart credential.
- **Retention:** Purge server-side cart records and credential verifiers at closeout under ARD-DEC-007. Browser-local wishlist entries remain until removed or site data is cleared.
- **Key Relationships:** Cart records resolve through an opaque cookie and reference DATA-002; cart quantities do not reserve stock. The optional wishlist stores product IDs but is not keyed to the anonymous cart or an identity.

### DATA-005 — Simulated Orders and Submission Records

- **Purpose:** Store unique public order IDs, fictional checkout details, purchase snapshots, current status, private tracking verifiers, and successful submission records.
- **System of Record:** PostgreSQL.
- **Classification:** Public for the explicit retailer order projection only; Restricted for private order fields, tracking credential material, and submission records.
- **Retention:** Purge orders, snapshots, tracking verifiers, and submission records, including any encrypted confirmation replay material, at evaluated closeout.
- **Key Relationships:** Successful submission records are scoped to DATA-004 carts for exact replay, not for order access. Tracking verifiers bind credentials to individual orders. Optional product references point to DATA-002; order changes are recorded in DATA-006. Catalog removal cannot erase or rewrite purchase snapshots.

### DATA-006 — Administrative Audit Records

- **Purpose:** Record successful retailer changes with action, time, affected resource, relevant before/after values, and reason where required. Identify the operation as an anonymous public edit or an operational recovery action as applicable; do not claim an authenticated actor for a public edit.
- **System of Record:** PostgreSQL, restricted separately from operational telemetry.
- **Classification:** Restricted.
- **Retention:** Purge participant-linked records or references at evaluated closeout. Remaining nonparticipant audit retention TBD — ARC-OQ-006.
- **Key Relationships:** References affected catalog or order records, not a shopper or retailer application identity. Free-text reasons must not contain participant or delivery details.

### DATA-007 — Pilot Evaluation Records

- **Purpose:** Evaluate unassisted selection separately from checkout and retain de-identified aggregate results.
- **System of Record:** Retailer-controlled evaluation store, TBD — ARC-OQ-008. No application-level participant analytics is assumed.
- **Classification:** Restricted before aggregation; Internal for approved de-identified aggregates.
- **Retention:** Delete participant-level records and exports after evaluation; retain only approved de-identified results under ARC-OQ-006.
- **Key Relationships:** Any temporary participant linkage used by evaluators is removed; retained results cannot link back to orders or individual participants.

### Data Migration

- **Required:** No historical migration.
- **Approach:** Seed validated, retailer-curated pilot catalog data, image references, and pilot stock. Do not provision invites or import identity, session, or older order data into the public pilot. If legacy access records exist, isolate them and handle their removal under ARD-DEC-007. Keep staging synthetic. Use versioned schema migrations for application changes, not historical order imports.

## 10. Security Architecture

### ARD-SEC-001 — Anonymous Access and Private Order Boundaries

- **Related Requirements:** PRD-FR-001, PRD-FR-009, PRD-FR-010, PRD-FR-011, PRD-NFR-001

The implementation must:

- Serve storefront and retailer workflows without sign-in or invite checks. Remove legacy sign-in routes, integrations, and credentials from the running application.
- Issue an opaque anonymous cart credential in a `Secure`, `HttpOnly`, `SameSite` cookie. Scope server-side cart operations to that credential; protect cookie-bound writes against request forgery. Apply same-origin checks and input validation to browser-initiated public retailer mutations; these checks do not restrict intentional use by pilot visitors.
- Generate an unguessable private tracking credential unrelated to the public order ID and store a verifier bound to that order. If retained for exact confirmation replay, store the recoverable credential encrypted, restrict it to the checkout path, and bind replay to the original cart, submission key, and request.
- Explicitly project public order fields at the server, including for mutation responses. Prevent private tracking and confirmation responses from being cached and suppress referrer disclosure on their pages. Keep credential-bearing data out of telemetry and third-party page requests. Use least-privilege application, storage, operations, and audit access.

The implementation must not:

- Treat a public order ID, cart cookie, or browser role as proof of access to private order details. Do not expose private checkout fields, tracking credentials, or audit payloads through retailer routes or analytics. Do not expose public object-store reads or log cart credentials, tracking credentials, or confirmation replay material.

### ARD-SEC-002 — Simulated Checkout and Data Minimization

- **Related Requirements:** PRD-FR-008, PRD-FR-009, PRD-FR-011, PRD-NFR-002

The implementation must:

- Label simulated order and tracking flows and request fictional customer and delivery information only. Validate approved fictional checkout inputs; test data and required fields are TBD under ARC-OQ-008.
- Protect participant records and exports, exclude identifiers and input payloads from telemetry, and enforce verified closeout and restore controls in ARD-DEC-007.

The implementation must not:

- Collect payment credentials or real email for access or tracking, contact a payment or fulfillment service, or retain participant-linked pilot results after closeout except in access-restricted backups awaiting approved expiry.

### ARD-SEC-003 — Software Supply Chain and Audit

- **Related Requirements:** PRD-FR-010, PRD-FR-011, PRD-NFR-001, PRD-NFR-002

The implementation must:

- Record public retailer catalog, price, inventory, and order changes in restricted PostgreSQL audit storage for selective recovery. Preserve old and new statuses and the reason for any status correction. Record the change without assigning a user identity to an anonymous edit.
- Scan release candidates for dependency and application security findings, block unresolved Critical and High findings, and produce an SBOM for each candidate.

The implementation must not:

- Store credentials, contact details, or fictional checkout payloads in audit events or copy participant-linked administrative events into general operational telemetry.

### Security Controls

- **Authentication:** No shopper or retailer-tool application sign-in. The anonymous cart credential scopes only cart and exact submission replay operations; the private tracking credential scopes only its order.
- **Authorization:** Anonymous access to storefront and retailer tools; server-side proof for private order reads and cart access. Retain restricted operational access for audit, recovery, backups, and purge. The object store is private to the service.
- **Secrets Management:** Store runtime credentials and signing or encryption secrets in the managed platform’s approved secret store; isolate by environment and rotate under Retail IT policy. Tooling and rotation ownership TBD — ARC-OQ-002.
- **Encryption:** TLS for browser, service, and provider connections. Encrypt PostgreSQL, private objects, and backups at rest with retailer-approved managed encryption. Key configuration TBD — ARC-OQ-002.
- **Audit Logging:** Restricted, append-oriented PostgreSQL audit records; only authorized reviewers may read them. Run deletion through the approved purge process. Do not include raw credentials or full request bodies.
- **Dependency/CVE Scanning:** Block unresolved Critical and High findings in dependency and application scans; tools and severity source TBD — ARC-OQ-009.
- **SBOM:** Required for each release candidate; format and generator TBD — ARC-OQ-009.

## 11. Reliability, Performance, and Scalability

### ARD-OPS-001 — Interactive Latency and Concurrency

- **Target:** Agreed latency percentile and ceiling for catalog, comparison and checkout, sustained at the agreed concurrent-user level and within the agreed error ceiling. Numeric targets, traffic mix, and representative data volume are TBD — ARC-OQ-004; approval is required before the pilot URL is shared.
- **Validation Method:** Run staging load tests against the agreed mix, including image access and admin activity. Report latency distributions, concurrency, and errors against the signed thresholds. Monitor application, database, and private-media bottlenecks.

### ARD-OPS-002 — Recovery and Restore Isolation

- **Target:** Recover within an agreed numeric restore-time objective, TBD — ARC-OQ-004. No restored copy containing already-purged records may serve traffic before purge verification. Backup recovery-point policy is TBD — ARC-OQ-006.
- **Validation Method:** Time a staging restore from a representative synthetic backup through validation and readiness. Verify order and stock consistency and exercise the restore safeguard using synthetic participant records.

### ARD-OPS-003 — Checkout Correctness Under Contention

- **Target:** At most one successful order for the last available unit; at most one order and stock decrement for the same successful submission; no order or stock mutation on decline or stock rejection.
- **Validation Method:** Use PostgreSQL integration tests with parallel requests and controlled stock fixtures. Replay a committed request after an interrupted response and verify it returns the same private confirmation only within the original cart and submission scope. Retry a decline and verify all-or-nothing behavior for a multi-item failed placement.

### ARD-OPS-004 — Responsive Pilot Flows

- **Target:** All agreed core flow checks pass on the agreed phone and desktop layouts and with keyboard-only navigation; exact matrix and any formal accessibility standard TBD — ARC-OQ-004.
- **Validation Method:** Complete browse, compare, cart, checkout and tracking scenarios on the agreed matrix. Verify visible focus, recoverable validation errors, and identifiable specification labels in a scrolling comparison table.

### ARD-OPS-005 — Selective Recovery from Public Edits

- **Target:** Reverse affected retailer edits without removing valid orders, invalidating their private links, or losing legitimate stock changes (ARD-DEC-009).
- **Validation Method:** In staging, apply catalog, stock, and status edits around a valid checkout, then use the audit to recover affected data. Verify stock reflects the valid purchase and legitimate adjustments; confirm the order snapshot and tracking link still work and that status corrections retain their reasons.

## 12. Observability

- **Logging:** Send structured, redacted logs to EXT-003. Record route templates, request correlation, safe results, and failure categories. Keep admin audit records in PostgreSQL, not the telemetry stream.
- **Metrics:** Track latency, request and error rates, simulated declines and stock conflicts separately from application failures, database contention and saturation, and dependency availability.
- **Tracing:** Send redacted request traces to EXT-003. Correlate application, database, and provider timings using safe metadata; exclude raw queries containing values, provider payloads, and request bodies.
- **Alerting:** Alert Operations to unexpected server errors, latency breaches, database saturation, and backup or purge failures. Use aggregate retailer mutation activity to help detect disruption. Thresholds and routing are TBD — ARC-OQ-004 and ARC-OQ-006.
- **Sensitive Data Restrictions:** Exclude participant emails, cart cookies, tracking credentials, idempotency keys, raw query strings or dynamic identifiers, fictional delivery details, order payloads, and correction text. Do not capture tracking pages or credential headers in client diagnostics. Verify redaction across application, edge, error, and provider logs before the pilot. Use aggregate metrics without participant-level dimensions.

## 13. Deployment Architecture

- **Environments:** Local development, isolated staging with synthetic data, and isolated pilot. Use separate data stores, object buckets or equivalent namespaces, and credentials for staging and pilot. Do not copy pilot participant data to local or staging.
- **Deployment Model:** One modular FastAPI deployment and React assets under the same HTTPS origin on a managed application platform in a retailer-owned account. Connect privately to managed PostgreSQL and private object storage. Provider and sizing TBD — ARC-OQ-002.
- **Configuration Management:** Version non-secret environment definitions and inject environment-specific settings and secrets at runtime; keep credentials out of artifacts and source. Validate storage connectivity, anonymous cart cookie settings, public retailer routes, and private tracking routing in staging. Do not provision sign-in email or application identity-provider bindings.
- **Rollback:** Retain the previous deployable artifact and confirm it works with the current schema during the rollback window. Rehearse application rollback and smoke-test anonymous storefront and retailer access, checkout, and private tracking after reversal. Do not put a prior sign-in build or any build that fails the public/private response boundary back into public service; if no compatible artifact is available, keep the pilot offline until a compatible release is available. Do not use database restore as routine release rollback. Window and artifact retention TBD — ARC-OQ-002.
- **Infrastructure as Code:** Use version-controlled definitions for managed environments, service identity and network bindings, storage privacy, telemetry, and backup settings. Tool selection TBD — ARC-OQ-002.

## 14. Testing Architecture

Required test levels:

- **Unit tests** — Compatibility rules and missing data, comparison limits, money calculations, simulated outcome handling, and status transition validation.
- **Integration tests** — Real PostgreSQL transactions, parallel last-unit purchases, cart-scoped replay after commit, decline and retry, catalog removal with order history preserved, status correction and audit consistency, selective recovery after public edits, and closeout purge.
- **Contract tests** — REST schemas, cart scope and private tracking error semantics, public retailer order field allowlists on reads and writes, and app-mediated media delivery without sign-in.
- **End-to-end tests** — Fresh-browser access to storefront and retailer tools without sign-in; selection, successful and declined checkout, confirmation, reopening a saved tracking link in another browser, catalog and order updates, and accessible phone, desktop, and keyboard flows. If wishlist ships, verify same-browser retention, no cross-browser synchronization, and preservation of unavailable items.
- **Security tests** — Verify legacy sign-in routes no longer provide sign-in; public order IDs alone and missing, invalid, or mismatched tracking credentials do not disclose private fields; valid links work without a cart cookie; cart credentials do not grant general order access; and retailer responses never contain private fields or links. Verify request-forgery protections, private storage, telemetry redaction, and that removed orders and links do not reappear after restore.
- **Performance tests, where applicable** — Staging load and timed restore exercises under ARD-OPS-001 and ARD-OPS-002.

Minimum quality expectations:

- **Coverage Threshold:** At least 80% line coverage on new or changed application code. Passing anonymous access, private tracking isolation, checkout concurrency and retry, and participant-data cleanup scenarios are separately mandatory.
- **Blocking Security Severity:** No unresolved Critical or High dependency or application security findings. Produce an SBOM per release candidate.
- **Required Build/Lint Checks:** Both React and FastAPI application builds and all repository-supported lint and type checks pass; exact commands and coverage reporting details TBD — ARC-OQ-009.

## 15. Architecture Constraints

- ARC-CON-001 — Use React for the frontend and FastAPI for the backend, as specified in Section 5.
- ARC-CON-002 — Pilot storefront and retailer tools are open to anyone with the storefront URL, without account, sign-in, or invite checks. Use simulated payment and order statuses; no real card or other payment credentials, payment processing, or fulfillment (CON-001).
- ARC-CON-003 — Do not collect real participant email for pilot access or tracking. Use fictional customer and delivery data for checkout. Purge participant-linked data after evaluation and retain only de-identified aggregate participant results, subject to restricted backup expiry and verified pre-service purge on restore (CON-002).
- ARC-CON-004 — Use retailer-curated data managed in LapKart; no live retail-system integrations or historical order migration (CON-003).
- ARC-CON-005 — Order total is product prices less any enabled discounts. No tax or delivery fees are calculated (CON-004).
- ARC-CON-006 — Plan release around demonstrated pilot readiness; no fixed deadline, budget cap, or additional mandated technology is known (CON-005).
- ARC-CON-007 — Same-origin managed deployment in a retailer-owned account, PostgreSQL as the transactional authority, private media storage, and isolated synthetic staging (ARD-DEC-001, ARD-DEC-002, ARD-DEC-004, ARD-DEC-006).

## 16. Risks and Trade-offs

| ID | Risk/Trade-off | Impact | Mitigation |
|---|---|---|---|
| ARC-RISK-001 | Stale or incomplete specifications undermine compatibility results. | Incorrect advice or too few useful matches for evaluation. | Review catalog and rule examples together; suppress unverifiable matches and test known fit, non-fit, and missing-data cases. |
| ARC-RISK-002 | Stock contention or ambiguous retries create duplicate or partial placements. | Invalid inventory, order history, and pilot results. | Use the placement transaction, successful submission uniqueness, controlled inventory updates, and targeted concurrency tests. |
| ARC-RISK-004 | An export, provider log, or restore reintroduces participant data. | Closeout and privacy failure. | Inventory copies before launch, verify purge and expiry, and block restored copies from traffic until the safeguard passes. |
| ARC-RISK-005 | App-mediated image delivery shares resources with checkout; uploads are available without sign-in. | Heavy image traffic or uploads could degrade shopping or order placement. | Include images in staging load tests, enforce upload limits, and use telemetry to size the deployment. |
| ARC-RISK-006 | Anyone with pilot access can change products, prices, stock, and simulated order statuses; anonymous actions lack person-level attribution. | Disrupted catalog, misleading tracking, or invalid evaluation sessions. | Verify the reviewed task catalog and stock before evaluation, record recoverable changes, and rehearse selective correction without undoing valid purchases (ARD-DEC-009). |
| ARC-RISK-007 | A saved private tracking link is lost, shared, or captured by diagnostics. | A shopper can lose access, or another link holder can view fictional checkout details until cleanup. | Tell shoppers to save the link and keep it private. Keep credentials out of public responses, logs, caches, and referrers. Verify that cleanup invalidates saved links; no replacement flow is provided. |

## 17. Open Architecture Questions

| ID | Question | Owner | Status | Decision/Due Date |
|---|---|---|---|---|
| ARC-OQ-001 | What document version, named owners, contributors, review dates, and repository paths should be recorded? | Solution Architect and Engineering Lead | Open | TBD |
| ARC-OQ-002 | Which provider, region, service tiers, PostgreSQL version, secret and key configuration, object limits, infrastructure-as-code tool, and rollback window are approved? | Retailer Cloud Operations | Open | TBD; before pilot provisioning or release rehearsal as applicable |
| ARC-OQ-004 | What numeric latency, concurrency, error and restore-time targets, test workloads, alert thresholds, and browser, device and accessibility matrix are required? | Pilot Lead, QA Lead and Retailer Cloud Operations | Open | TBD; agree before staging validation, verify before sharing the pilot URL |
| ARC-OQ-005 | Which pilot products, currency, normalized fields, extra facets, offers, and compatibility rules are approved, and who publishes rule changes? Versioned application rules are the proposed default (assumption). | Retail Merchandising Lead | Open | TBD; before catalog validation |
| ARC-OQ-006 | Who authorizes and verifies closeout? Confirm classifications, retailer privacy obligations, retention and purge scope across active stores, logs, exports, audit, images and backups, plus backup frequency, recovery-point policy, expiry, and verification procedures. Include any legacy sign-in data only if present and align image and audit retention with selective recovery. | Retail Privacy Lead and Retailer Cloud Operations | Open | TBD; approve policy before sharing the pilot URL and verify at closeout |
| ARC-OQ-007 | Do wishlist, frequently bought together, bundle discounts, or sales analytics enter the pilot? If included, what approved evidence, offer policy, ranking definition, and low-stock threshold apply? Must-only is the architectural planning baseline (assumption). | Product Owner and Retail Operations Lead | Open | TBD; before optional implementation |
| ARC-OQ-008 | What fictional checkout fields and fixtures are approved, and where will evaluation records be held? Confirm cohort, scenarios, evidence capture, aggregation, and handoff to the purge inventory. Retailer-controlled evaluation outside LapKart is the proposed default (assumption). | Pilot Lead and Retail Privacy Lead | Open | TBD; before participant onboarding |
| ARC-OQ-009 | What repository build, lint, type, coverage, scan, and SBOM commands and reporting formats implement the agreed release gates? Confirm severity source and diff coverage calculation. | Engineering Lead and Security Reviewer | Open | TBD; before release candidate assessment |
| ARC-OQ-010 | What anonymous cart cookie and inactivity retention settings support return visits and uncertain submission retries, and what traffic limits protect the public pilot without adding an access gate? This does not change tracking-link validity. | Engineering Lead and Security Reviewer | Open | TBD; before public pilot validation |
| ARC-OQ-011 | Who approves selective recovery actions and decides whether disrupted evaluation sessions are rerun or excluded? How is the incident handed off between the Pilot Lead and Retailer Cloud Operations (OQ-010)? | Pilot Lead and Retailer Cloud Operations | Open | TBD; before the recovery rehearsal |

## 18. Feature Mapping

| Feature | Relevant Components | Decision IDs | Interface IDs | Security IDs |
|---|---|---|---|---|
| FEAT-001 — Pilot Access | COMP-001, COMP-003, COMP-005, COMP-007 | ARD-DEC-001, ARD-DEC-003, ARD-DEC-007 | ARD-API-002, ARD-API-004, ARD-API-006 | ARD-SEC-001, ARD-SEC-002 |
| FEAT-002 — Storefront and Discovery | COMP-001, COMP-003 | ARD-DEC-001, ARD-DEC-004, ARD-DEC-005 | ARD-API-002 | ARD-SEC-001 |
| FEAT-003 — Comparison and Recommendations | COMP-001, COMP-003, COMP-004 | ARD-DEC-005 | ARD-API-002, ARD-API-003 | ARD-SEC-001 |
| FEAT-004 — Cart and Checkout | COMP-001, COMP-005, COMP-006 | ARD-DEC-002, ARD-DEC-007, ARD-DEC-008 | ARD-API-004 | ARD-SEC-001, ARD-SEC-002 |
| FEAT-005 — Order Confirmation and Tracking | COMP-001, COMP-005, COMP-006, COMP-007 | ARD-DEC-002, ARD-DEC-003, ARD-DEC-007 | ARD-API-004, ARD-API-005, ARD-API-006 | ARD-SEC-001, ARD-SEC-002, ARD-SEC-003 |
| FEAT-006 — Admin Operations | COMP-001, COMP-003, COMP-006, COMP-007 | ARD-DEC-002, ARD-DEC-003, ARD-DEC-004, ARD-DEC-006, ARD-DEC-009 | ARD-API-006 | ARD-SEC-001, ARD-SEC-002, ARD-SEC-003 |
| FEAT-007 — Wishlist (deferrable) | COMP-001, COMP-005 | ARD-DEC-002, ARD-DEC-007 | ARD-API-004, ARD-API-007 | ARD-SEC-001, ARD-SEC-002 |

If frequently bought together or bundle discounts are selected, extend ARD-API-003 or ARD-API-004, respectively. Sales analytics, if selected, extend the admin interface in ARD-API-006 and use simulated order snapshots and pilot stock; analytics definitions remain open in ARC-OQ-007.

## 19. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Solution Architect | TBD — ARC-OQ-001 | Pending | TBD — ARC-OQ-001 |
| Security Reviewer | TBD — ARC-OQ-001 | Pending | TBD — ARC-OQ-001 |
| Engineering Lead | TBD — ARC-OQ-001 | Pending | TBD — ARC-OQ-001 |