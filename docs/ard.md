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

LapKart is a same-origin React application backed by one modular FastAPI deployment and PostgreSQL. It supports an invited retail pilot, not a live commerce channel. PostgreSQL holds the curated catalog, persistent shopper carts, pilot stock, and simulated orders. Order placement and stock decrement commit together. Private managed object storage holds product images; LapKart checks the session before serving them.

Shoppers authenticate with single-use email links issued by LapKart. Administrators authenticate through the retailer’s identity provider with MFA and must belong to the retailer-managed LapKart admin group. The pilot runs on a managed cloud application platform in a retailer-owned account, isolated from staging. The design prioritizes verified compatibility, order and role isolation, reliable simulated checkout, and verifiable participant-data removal. No real payment, fulfillment, or live retail integration is part of the architecture.

## 2. Architecture Drivers

- PRD-FR-001 and PRD-NFR-001 — Admit invited shoppers, preserve identity across visits, and isolate each shopper’s orders and all admin functions.
- PRD-FR-002, PRD-FR-003, and PRD-FR-004 — Support curated merchandising, catalog detail, availability, and specification-based discovery.
- PRD-FR-005 and PRD-FR-006 — Compare up to three laptops using consistent fields and recommend accessories only when all required rule inputs support the match.
- PRD-FR-007, PRD-FR-008, and PRD-FR-009 — Maintain accurate cart totals, place simulated orders atomically, and preserve order details after catalog changes.
- PRD-FR-010 and PRD-FR-011 — Let authorized staff manage pilot products, stock, pricing, and simulated order progress with attributable corrections.
- PRD-NFR-002 — Use real email only for pilot access; remove participant-linked data after evaluation and retain only de-identified aggregate results from participant data.
- PRD-NFR-003 — Keep core shopper flows usable on representative phone and desktop layouts and with keyboard-only navigation.
- CON-001 through CON-005 — Invite-only pilot, no real payment or fulfillment, fictional checkout data, retailer-curated data without live integrations, no taxes or delivery fees, and readiness-based release planning.

## 3. Architecture Principles

1. Make PostgreSQL authoritative for order placement and pilot stock. Treat browser state, quotes, and displayed availability as non-authoritative.
2. Enforce identity, ownership, and privileged access on the server. Prefer no recommendation over an unverified compatibility claim.
3. Reuse established repository and platform patterns where appropriate.
4. Keep presentation, orchestration, domain, integration, and persistence concerns separated.
5. Minimize participant data throughout collection, operational telemetry, evaluation, and recovery.

## 4. System Context

### 4.1 Actors

- **Invited shopper** — Signs in, browses, compares, selects accessories, and places and tracks their own simulated orders.
- **Retail administrator** — Maintains curated products, images, prices, and stock; views simulated orders and updates their statuses.
- **Retail IT and operations** — Manage admin group membership, operate retailer-owned environments, and execute recovery and closeout procedures. Invite ownership is TBD in ARC-OQ-003.
- **Pilot evaluator** — Runs the unassisted selection exercise and produces de-identified aggregate results. No evaluator application role is assumed; see ARC-OQ-008.

### 4.2 External Systems

| ID | System | Purpose | Interface | Owner |
|---|---|---|---|---|
| EXT-001 | Retailer-approved email delivery service | Deliver personal shopper sign-in links | Provider-supported send interface; protocol TBD — ARC-OQ-003 | Retail IT; service operated by selected provider |
| EXT-002 | Retailer identity provider | Authenticate administrators with MFA and supply admin group membership and revocation information | Secure federation and membership-change interface; protocol TBD — ARC-OQ-003 | Retail IT |
| EXT-003 | Managed application platform and telemetry | Host environments and receive redacted logs, metrics, and traces | Managed deployment and telemetry interfaces; provider TBD — ARC-OQ-002 | Retailer Cloud Operations; platform operated by selected provider |
| EXT-004 | Private managed object storage | Store retailer-managed product image bytes | Private object API; provider TBD — ARC-OQ-002 | Retailer Cloud Operations |

The payment simulator is internal. LapKart has no payment processor, carrier, tax service, or live retail catalog or inventory interface.

## 5. Technology Stack

| Layer | Technology | Version/Constraint | Rationale |
|---|---|---|---|
| Frontend | React | Use the repository-supported React stack | Standard frontend technology stack for generated applications. |
| Backend | FastAPI | Use the repository-supported FastAPI stack | Standard backend API technology stack for generated applications. |
| Data | PostgreSQL | Provider-supported version TBD — ARC-OQ-002; single transactional system of record | Makes atomic placement, stock enforcement, and purchase snapshots possible in one database. |
| Image storage | Private managed object storage | Provider TBD — ARC-OQ-002; no anonymous reads | Keeps image bytes out of PostgreSQL and enforces pilot access through LapKart. |
| Hosting | Managed cloud application platform | Retailer-owned account, provider TBD — ARC-OQ-002 | Reduces infrastructure administration while retaining retailer control of access and environments. |

## 6. Logical Architecture

### 6.1 Components

FastAPI components are modules of the same backend, not independently deployed services. Repository path assignments are TBD under ARC-OQ-001.

#### COMP-001 — React Storefront and Admin Interface

- **Responsibility:** Render responsive shopper and admin workflows, including the laptop comparison table and simulated checkout.
- **Inputs:** User actions, authenticated API responses, and image responses.
- **Outputs:** Same-origin requests and accessible product, form, confirmation, and tracking views.
- **Dependencies:** COMP-002 through COMP-007 over their exposed interfaces.
- **Repository Area:** TBD — ARC-OQ-001.

#### COMP-002 — Pilot Access

- **Responsibility:** Enforce the invite roster, issue and verify single-use shopper links, federate admin sign-in, and manage sessions and revocation.
- **Inputs:** Shopper sign-in requests and link credentials; identity provider authentication and group information.
- **Outputs:** Verified shopper or admin identity, server-managed session, or access denial.
- **Dependencies:** PostgreSQL, EXT-001, EXT-002.
- **Repository Area:** TBD — ARC-OQ-001.

#### COMP-003 — Catalog and Media

- **Responsibility:** Serve curated home content, laptop and accessory listings, search, filters, product detail, and authorized images.
- **Inputs:** Search and filter values, product identifiers, image references, and authorized catalog mutations from COMP-007.
- **Outputs:** Paginated results (assumption), normalized specifications, prices, availability, and image bytes.
- **Dependencies:** PostgreSQL, COMP-002, EXT-004.
- **Repository Area:** TBD — ARC-OQ-001.

#### COMP-004 — Comparison and Compatibility

- **Responsibility:** Align laptop fields, enforce the comparison limit, and evaluate retailer-reviewed compatibility rules.
- **Inputs:** Laptop identifiers, current published specifications, accessory records, and approved rules.
- **Outputs:** Comparable rows, verified accessory matches with their basis, or no verified matches.
- **Dependencies:** COMP-003 and PostgreSQL.
- **Repository Area:** TBD — ARC-OQ-001.

#### COMP-005 — Cart and Simulated Checkout

- **Responsibility:** Persist shopper carts, calculate quotes, run success or decline simulations, and coordinate atomic order placement and stock updates.
- **Inputs:** Authenticated shopper identity, item quantities, fictional checkout details, selected simulation outcome, and submission identity.
- **Outputs:** Cart totals, validation and retryable business errors, or a committed order reference.
- **Dependencies:** COMP-002, COMP-003, COMP-006, PostgreSQL.
- **Repository Area:** TBD — ARC-OQ-001.

#### COMP-006 — Orders and Tracking

- **Responsibility:** Persist order snapshots and current status, serve owner-scoped history, and enforce legal status changes and corrections.
- **Inputs:** Committed order data from checkout; order reads and authorized status commands.
- **Outputs:** Unique order IDs, confirmation and tracking details, and recorded status transitions.
- **Dependencies:** COMP-002, COMP-007 for admin entry points, PostgreSQL.
- **Repository Area:** TBD — ARC-OQ-001.

#### COMP-007 — Admin Operations and Audit

- **Responsibility:** Provide privileged catalog, inventory, order, and audit interfaces. Expose analytics only if that deferrable feature is selected.
- **Inputs:** Authorized product and image changes, stock and pricing adjustments, order status commands, and correction reasons.
- **Outputs:** Updated product and order state and access-restricted audit records.
- **Dependencies:** COMP-002, COMP-003, COMP-006, PostgreSQL, EXT-004 through the media adapter.
- **Repository Area:** TBD — ARC-OQ-001.

### 6.2 Data Flow

1. A shopper requests access. COMP-002 checks the invite roster and sends a personal link through EXT-001. Verification consumes the credential once and establishes a server-managed session. Administrators instead complete MFA with EXT-002; COMP-002 verifies group membership before establishing an admin session.
2. React requests catalog data and media on the same origin. COMP-003 reads current catalog information from PostgreSQL and streams images from private storage only after authorizing the request. COMP-004 uses the same catalog fields for comparison and evaluates approved rules against known inputs; incomplete inputs do not yield verified matches.
3. A shopper edits their persisted cart and reviews a server-calculated quote. COMP-005 revalidates the cart, price, availability, and quote on submission. A decline leaves cart, stock, and orders unchanged. On success, PostgreSQL commits stock decrement, the order and its purchase snapshots, the successful submission identity, and the cart update together. Confirmation follows commit.
4. COMP-006 scopes shopper history and detail to the session owner. COMP-007 applies admin authorization, then records successful changes with the relevant audit event. Tracking reads the latest committed status when reopened or refreshed.
5. The hosting platform receives redacted operational telemetry, not admin audit payloads. After evaluation, operations execute and verify participant-data purge and backup controls under ARD-DEC-007.

## 7. Architecture Decisions

### ARD-DEC-001 — Same-Origin Modular Application

- **Status:** Accepted
- **Related Requirements:** PRD-FR-001, PRD-FR-002, PRD-NFR-001, PRD-NFR-003

**Decision**

Deploy a React storefront and admin interface and one modular FastAPI backend behind a common HTTPS origin. Route API and authenticated media requests to FastAPI. Use secure server-managed session cookies.

**Rationale**

A single deployment boundary fits the pilot and avoids cross-origin credential configuration and distributed service coordination.

**Consequences**

- Modules share a release lifecycle; application boundaries remain explicit. Cookie-authenticated mutations require request-forgery protection.

**Alternatives Considered**

- Separate storefront/admin backends, service-per-domain deployment, and cross-origin clients add infrastructure and access-control complexity without a pilot need.

### ARD-DEC-002 — PostgreSQL for Transactional Commerce State

- **Status:** Accepted
- **Related Requirements:** PRD-FR-007, PRD-FR-008, PRD-FR-009, PRD-FR-010, PRD-FR-011

**Decision**

Use PostgreSQL as the transactional system of record and persist one cart per pilot shopper identity. Use a database-enforced unique submission key scoped to the shopper for successful orders. In the placement transaction, check for a prior success, serialize inventory changes with row locks or equivalent conditional writes, and commit the order, stock, cart update, and submission outcome together. Preserve immutable purchase-time line descriptions, quantities, prices, and final totals. Store money as integer minor units with a currency code (assumption; currency TBD). For admin status updates, check the expected current status and record the transition in the same transaction; ordinary progression is one step, and corrections require a reason.

**Rationale**

One transaction prevents partial placements and overselling and lets a shopper recover a committed result after a lost response. Purchase snapshots allow catalog changes without rewriting history.

**Consequences**

- Checkout and admin stock updates must share database concurrency controls. A stale quote requires review before placement; a standard status update based on stale state must be retried from the latest state.

**Alternatives Considered**

- MySQL and single-instance SQLite were considered; PostgreSQL was selected for transactional concurrency and managed deployment. Session or browser carts would not provide the selected cross-device behavior.

### ARD-DEC-003 — Separate Shopper and Admin Authentication

- **Status:** Accepted
- **Related Requirements:** PRD-FR-001, PRD-FR-009, PRD-FR-010, PRD-FR-011, PRD-NFR-001, PRD-NFR-002

**Decision**

LapKart verifies single-use shopper credentials delivered by an approved email service. Admins authenticate with the retailer identity provider and MFA, must belong to the retailer-managed LapKart admin group, and lose active LapKart sessions on revocation.

**Rationale**

The invite roster governs shopper eligibility while the retailer retains control of workforce identities and privileged access.

**Consequences**

- The admin integration must provide a tested revocation path. LapKart must not rely indefinitely on a group claim cached at sign-in. Normal sign-out and administrative revocation invalidate server-side sessions.

**Alternatives Considered**

- A shared managed identity service or app-managed admin accounts were not selected; retailer MFA and group management stay with retail IT. A separate application admin allowlist would duplicate entitlement administration.

### ARD-DEC-004 — Private Product Media

- **Status:** Accepted
- **Related Requirements:** PRD-FR-003, PRD-FR-010, PRD-NFR-001

**Decision**

Store media bytes in private managed object storage and object references in PostgreSQL. Require a valid LapKart session and access to the associated listing before serving images; unlisted media is available only in authorized admin workflows.

**Rationale**

The object store handles image bytes without opening a public path into the pilot catalog.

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

Use local development, separate synthetic-data staging, and an isolated pilot on a managed platform in the retailer’s account. Provision managed environments from version-controlled infrastructure as code, retain the prior deployable artifact, and keep schema changes backward-compatible during the rollback window. Send redacted logs, metrics, and request traces to the platform; keep restricted admin audit records in PostgreSQL. Agree numeric latency, concurrency, and recovery targets and validate them through staging load and restore exercises before issuing invitations.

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

After evaluation sign-off, purge participant-linked active records and exports. Include invites, sessions, access emails, carts, orders and related history, any wishlist data, and participant-level evaluation artifacts. Remove participant-linked audit or log content if present. Check provider-held access data such as email delivery records under the approved retention policy. Restrict legacy backup access until expiry. Any restore containing purged data must remain isolated, repeat the purge as applicable, and pass verification before serving traffic. Retain only de-identified aggregate results from participant data.

**Rationale**

Active-store deletion alone cannot prevent an older backup from reintroducing removed records.

**Consequences**

- Maintain a store and export inventory, closure marker, restore runbook, and evidence of purge and backup expiry; closeout evidence must not retain participant identifiers. The backup exception is temporary, access-restricted, and not a source for retained participant data.

**Alternatives Considered**

- Independently deletable backups and key retirement were not selected; the chosen model relies on managed expiry plus a restore gate.

### ARD-DEC-008 — Pilot Release Gates

- **Status:** Accepted
- **Related Requirements:** PRD-FR-008, PRD-NFR-001, PRD-NFR-002, PRD-NFR-003

**Decision**

Require both application builds and repository-supported lint and type checks to pass. Require at least 80% line coverage for new or changed application code and passing access isolation, checkout concurrency and retry, and participant cleanup tests. Block unresolved Critical and High dependency or application security findings, and produce an SBOM for each release candidate.

**Rationale**

The gate combines measurable coverage with direct evidence for the pilot’s highest-risk behavior.

**Consequences**

- Review release evidence against the exact candidate. Coverage cannot substitute for a required scenario or security check.

**Alternatives Considered**

- Whole-application coverage could obscure gaps in changed code; no coverage threshold and a Critical-only block provide weaker release checks.

## 8. API and Integration Architecture

The routes below are proposed contracts (assumption), not existing endpoints. The React client and FastAPI share one origin. Use JSON for commerce resources and FastAPI OpenAPI for the REST contract. Share a safe error envelope with an error code, message, applicable field/item references, and correlation ID; do not disclose other users’ resource existence or credentials. Reject expired sessions and return an access denial for unauthorized admin requests. Protect cookie-authenticated state changes against request forgery.

### ARD-API-001 — Shopper and Admin Access

- **Type:** REST
- **Operation/Topic:** `POST /api/v1/access/shopper/link`, `GET /api/v1/access/shopper/link`, `POST /api/v1/access/shopper/redeem`, `GET /api/v1/access/admin/sign-in`, `GET /api/v1/access/admin/callback`, `POST /api/v1/access/sign-out`
- **Provider:** COMP-002, with EXT-001 and EXT-002 adapters.
- **Consumers:** COMP-001, shopper browser and retailer identity provider during redirects.
- **Authentication:** Invite eligibility and single-use link proof for shoppers; validated identity provider federation, MFA, and group for admins; session for sign-out.
- **Versioning:** `/api/v1` for LapKart routes; provider contracts TBD — ARC-OQ-003.

**Request/Input Contract**

Invited email and one-time credential for shopper access; authenticated federation response and membership data for admin access. Link landing does not consume the credential until deliberate redemption (assumption).

**Response/Output Contract**

Generic request acknowledgement, verified session cookie on success, and redirect to a same-origin page without credentials in the resulting URL.

**Error Handling**

Do not distinguish invited from uninvited addresses in public responses. Reject expired or consumed links and unverified or unauthorized admin sign-ins. Apply abuse limits and allow eligible shoppers to request a fresh link.

### ARD-API-002 — Catalog and Authorized Media

- **Type:** REST
- **Operation/Topic:** `GET /api/v1/home`, `GET /api/v1/products`, `GET /api/v1/products/{id}`, `GET /api/v1/products/{id}/images/{imageId}`
- **Provider:** COMP-003.
- **Consumers:** COMP-001.
- **Authentication:** Valid pilot session with listing access.
- **Versioning:** `/api/v1`.

**Request/Input Contract**

Search text, supported typed facets including brand, price, processor, RAM and storage, category, and product or image identifiers.

**Response/Output Contract**

Curated home sections, matching catalog records, current availability and product details, or authorized image bytes and content type. Images must not be served via a publicly readable origin or shared public cache.

**Error Handling**

Reject invalid filter values; represent no matches as a successful empty result. Return not found for removed or inaccessible listings and images.

### ARD-API-003 — Comparison and Compatibility

- **Type:** REST
- **Operation/Topic:** `GET /api/v1/compare`, `GET /api/v1/products/{id}/compatible-accessories`
- **Provider:** COMP-004.
- **Consumers:** COMP-001.
- **Authentication:** Valid pilot session.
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
- **Authentication:** Shopper session; derive cart and order owner from session.
- **Versioning:** `/api/v1`.

**Request/Input Contract**

Product ID and positive quantity for cart updates; checkout submission carries reviewed quote or cart revision, fictional details, simulated outcome, and an `Idempotency-Key`. Do not accept client totals or payment credentials.

**Response/Output Contract**

Server-calculated product, quantity, price, and discount breakdown and total. Show that no tax or delivery fees are calculated. A committed placement returns a unique order ID and Placed status.

**Error Handling**

Return field-level validation and item-specific stock conflicts; reject stale quotes and require review of recalculated totals. Declines do not reserve or change stock and allow an intentional retry with a new key. Replaying a committed key with the same request returns the same order even if the cart has since changed; conflicting reuse is rejected. Retry an uncertain submission with its original key. No rejected or declined submission produces a partial order or stock change.

### ARD-API-005 — Shopper Orders

- **Type:** REST
- **Operation/Topic:** `GET /api/v1/orders`, `GET /api/v1/orders/{id}`
- **Provider:** COMP-006.
- **Consumers:** COMP-001.
- **Authentication:** Shopper session and ownership check on every read.
- **Versioning:** `/api/v1`.

**Request/Input Contract**

Order ID for detail; owner derived from the session for both listing and detail.

**Response/Output Contract**

Owned order summaries and detail containing ID, purchase snapshots, quantities, final total, fictional delivery details, and current simulated status.

**Error Handling**

Return the same not-found behavior for unknown and non-owned orders. Safe reads can be retried.

### ARD-API-006 — Admin Catalog and Orders

- **Type:** REST
- **Operation/Topic:** `GET/POST /api/v1/admin/products`, `PATCH/DELETE /api/v1/admin/products/{id}`, `POST /api/v1/admin/products/{id}/images`, `GET /api/v1/admin/orders`, `GET /api/v1/admin/orders/{id}`, `PATCH /api/v1/admin/orders/{id}/status`
- **Provider:** COMP-007, collaborating with COMP-003 and COMP-006.
- **Consumers:** COMP-001 admin interface.
- **Authentication:** Valid admin session backed by MFA and active group access.
- **Versioning:** `/api/v1`.

**Request/Input Contract**

Validated product, price, stock, specification and image inputs; status change with expected current state and a correction reason when applicable.

**Response/Output Contract**

Saved catalog or order state and actionable validation errors. Persist old and new status and correction reason in the restricted audit record; do not expose admin-only audit data through shopper tracking.

**Error Handling**

Reject invalid prices or stock, unauthorized requests, disallowed transitions, missing correction reasons, and stale edits where a concurrent change would be overwritten. Removing a product unpublishes it without altering order snapshots.

### ARD-API-007 — Optional Wishlist

- **Type:** REST
- **Operation/Topic:** `GET /api/v1/wishlist`, `PUT/DELETE /api/v1/wishlist/items/{productId}`, `POST /api/v1/wishlist/items/{productId}/move-to-cart`
- **Provider:** COMP-005 if selected (assumption).
- **Consumers:** COMP-001.
- **Authentication:** Shopper session and owner scoping.
- **Versioning:** `/api/v1`; activate only if selected under ARC-OQ-007.

**Request/Input Contract**

Product ID and operation; shopper identity from the session.

**Response/Output Contract**

Saved items or the updated cart and wishlist. Move is atomic across the two collections.

**Error Handling**

If unavailable or the move would exceed stock, keep the saved item and explain why. A repeated move against an already removed entry does not add another cart unit.

## 9. Data Architecture

Classifications below are proposed (assumption) pending retailer review in ARC-OQ-006. No protected catalog or participant record is public. The closeout rule applies to participant-linked records wherever duplicated, not only to primary tables.

### DATA-001 — Pilot Identity, Invites, and Sessions

- **Purpose:** Invite eligibility, email-link redemption, sessions, and stable shopper ownership. The retailer identity provider is authoritative for admin identity and membership.
- **System of Record:** PostgreSQL for LapKart access records; EXT-002 for workforce identity and group.
- **Classification:** Restricted.
- **Retention:** Expire link and session credentials under ARC-OQ-003; purge participant access records at evaluated closeout under ARD-DEC-007.
- **Key Relationships:** Opaque shopper ID owns DATA-004 and DATA-005. Access email is not copied into commerce records.

### DATA-002 — Curated Catalog, Merchandising, Rules, and Pilot Stock

- **Purpose:** Store laptop and accessory listings, normalized specifications, prices, image references, merchandising, on-hand pilot stock, and the approved ruleset basis.
- **System of Record:** PostgreSQL for catalog and inventory. Proposed rule authority is a versioned application ruleset reviewed by the retailer; publication workflow TBD — ARC-OQ-005.
- **Classification:** Internal.
- **Retention:** Operational retention and removed-listing policy TBD — ARC-OQ-006. Removed listings do not appear in shopper reads.
- **Key Relationships:** Products referenced by DATA-003, DATA-004, and DATA-005; historical order values are independent snapshots.

### DATA-003 — Product Image Objects

- **Purpose:** Store retailer-managed media used in home, list, and detail views.
- **System of Record:** EXT-004 for image bytes, PostgreSQL for image-to-product associations.
- **Classification:** Internal.
- **Retention:** Orphan and version retention TBD — ARC-OQ-006.
- **Key Relationships:** Object keys map to DATA-002 and are not public URLs.

### DATA-004 — Shopper Cart and Optional Wishlist

- **Purpose:** Persist cart contents across sessions and devices and hold saved items if wishlist ships.
- **System of Record:** PostgreSQL.
- **Classification:** Confidential.
- **Retention:** Purge participant-linked records at evaluated closeout under ARD-DEC-007.
- **Key Relationships:** Owned by DATA-001, references DATA-002; cart quantities do not reserve stock.

### DATA-005 — Simulated Orders and Submission Records

- **Purpose:** Store order identity, ownership, fictional checkout details, purchase snapshots, current status, and successful submission identity.
- **System of Record:** PostgreSQL.
- **Classification:** Restricted.
- **Retention:** Purge participant-linked orders, snapshots, and submission records at evaluated closeout.
- **Key Relationships:** Shopper in DATA-001; optional product references to DATA-002; order changes recorded in DATA-006. Catalog removal cannot erase or rewrite purchase snapshots.

### DATA-006 — Administrative Audit Records

- **Purpose:** Record successful privileged changes with actor, action, time, affected resource, relevant before/after values, and reason where required.
- **System of Record:** PostgreSQL, restricted separately from operational telemetry.
- **Classification:** Restricted.
- **Retention:** Purge participant-linked records or references at evaluated closeout. Remaining nonparticipant audit retention TBD — ARC-OQ-006.
- **Key Relationships:** Actor keyed to retailer admin identity; affected catalog or order records. Free-text reasons must not contain participant or delivery details.

### DATA-007 — Pilot Evaluation Records

- **Purpose:** Evaluate unassisted selection separately from checkout and retain de-identified aggregate results.
- **System of Record:** Retailer-controlled evaluation store, TBD — ARC-OQ-008. No application-level participant analytics is assumed.
- **Classification:** Restricted before aggregation; Internal for approved de-identified aggregates.
- **Retention:** Delete participant-level records and exports after evaluation; retain only approved de-identified results under ARC-OQ-006.
- **Key Relationships:** Any temporary participant linkage used by evaluators is removed; retained results cannot link back to orders or sign-in identities.

### Data Migration

- **Required:** No historical migration.
- **Approach:** Seed validated, retailer-curated pilot catalog data, image references, and pilot stock; load invites via an approved provisioning process. Keep staging synthetic. Use versioned schema migrations for application changes, not historical order imports.

## 10. Security Architecture

### ARD-SEC-001 — Authenticated Access and Ownership

- **Related Requirements:** PRD-FR-001, PRD-FR-009, PRD-FR-010, PRD-FR-011, PRD-NFR-001

The implementation must:

- Verify the active roster for shopper access, generate unguessable credentials and store only their verifiers, and atomically consume each link at most once.
- Validate the admin federation response, MFA, and group entitlement. Invalidate admin sessions when group access is revoked. Deny privileged access if authorization cannot be verified under the approved revocation policy.
- Use opaque, server-managed session cookies with `Secure`, `HttpOnly`, and a `SameSite` policy compatible with the verified sign-in flow; rotate session identity after sign-in, enforce expiry, and protect state-changing requests against forgery.
- Authorize protected requests at the server, including resource ownership and private media access. Use least-privilege application, storage, operations, and audit access.

The implementation must not:

- Trust browser roles, owner IDs, or possession of an order ID as authorization; expose public registration, public image objects, or shared caching of authenticated responses; or log session, sign-in, or federation secrets.

### ARD-SEC-002 — Simulated Checkout and Data Minimization

- **Related Requirements:** PRD-FR-008, PRD-FR-009, PRD-FR-011, PRD-NFR-002

The implementation must:

- Label simulated order and tracking flows, request fictional customer and delivery information only, and keep real emails confined to access operations. Validate approved fictional checkout inputs; test data and required fields are TBD under ARC-OQ-008.
- Protect participant records and exports, exclude identifiers and input payloads from telemetry, and enforce verified closeout and restore controls in ARD-DEC-007.

The implementation must not:

- Collect payment credentials, contact a payment or fulfillment service, prefill checkout with sign-in email, or retain participant-linked pilot results after closeout except in access-restricted backups awaiting approved expiry.

### ARD-SEC-003 — Software Supply Chain and Audit

- **Related Requirements:** PRD-FR-010, PRD-FR-011, PRD-NFR-001, PRD-NFR-002

The implementation must:

- Record privileged catalog, price, inventory, and order changes in restricted PostgreSQL audit storage. Preserve old and new statuses and the reason for any status correction.
- Scan release candidates for dependency and application security findings, block unresolved Critical and High findings, and produce an SBOM for each candidate.

The implementation must not:

- Store credentials, contact details, or fictional checkout payloads in audit events or copy participant-linked administrative events into general operational telemetry.

### Security Controls

- **Authentication:** Single-use shopper links issued and verified by LapKart; retailer identity provider with MFA for admin; secure server-managed sessions. Timings and provider contract TBD — ARC-OQ-003.
- **Authorization:** Active invite or admin group, server-side roles and ownership, session invalidation on removal, private media access, and access-restricted operational procedures.
- **Secrets Management:** Store runtime credentials and signing or encryption secrets in the managed platform’s approved secret store; isolate by environment and rotate under Retail IT policy. Tooling and rotation ownership TBD — ARC-OQ-002 and ARC-OQ-003.
- **Encryption:** TLS for browser, service, and provider connections. Encrypt PostgreSQL, private objects, and backups at rest with retailer-approved managed encryption. Key configuration TBD — ARC-OQ-002.
- **Audit Logging:** Restricted, append-oriented PostgreSQL audit records; only authorized reviewers may read them. Run deletion through the approved purge process. Do not include raw credentials or full request bodies.
- **Dependency/CVE Scanning:** Block unresolved Critical and High findings in dependency and application scans; tools and severity source TBD — ARC-OQ-009.
- **SBOM:** Required for each release candidate; format and generator TBD — ARC-OQ-009.

## 11. Reliability, Performance, and Scalability

### ARD-OPS-001 — Interactive Latency and Concurrency

- **Target:** Agreed latency percentile and ceiling for catalog, comparison and checkout, sustained at the agreed concurrent-user level and within the agreed error ceiling. Numeric targets, traffic mix, and representative data volume are TBD — ARC-OQ-004; approval is required before invitations.
- **Validation Method:** Run staging load tests against the agreed mix, including image access and admin activity. Report latency distributions, concurrency, and errors against the signed thresholds. Monitor application, database, and private-media bottlenecks.

### ARD-OPS-002 — Recovery and Restore Isolation

- **Target:** Recover within an agreed numeric restore-time objective, TBD — ARC-OQ-004. No restored copy containing already-purged records may serve traffic before purge verification. Backup recovery-point policy is TBD — ARC-OQ-006.
- **Validation Method:** Time a staging restore from a representative synthetic backup through validation and readiness. Verify order and stock consistency and exercise the restore safeguard using synthetic participant records.

### ARD-OPS-003 — Checkout Correctness Under Contention

- **Target:** At most one successful order for the last available unit; at most one order and stock decrement for the same successful submission; no order or stock mutation on decline or stock rejection.
- **Validation Method:** Use PostgreSQL integration tests with parallel requests and controlled stock fixtures. Replay a committed request after an interrupted response, retry a decline, and verify all-or-nothing behavior for a multi-item failed placement.

### ARD-OPS-004 — Responsive Pilot Flows

- **Target:** All agreed core flow checks pass on the agreed phone and desktop layouts and with keyboard-only navigation; exact matrix and any formal accessibility standard TBD — ARC-OQ-004.
- **Validation Method:** Complete browse, compare, cart, checkout and tracking scenarios on the agreed matrix. Verify visible focus, recoverable validation errors, and identifiable specification labels in a scrolling comparison table.

## 12. Observability

- **Logging:** Send structured, redacted logs to EXT-003. Record route templates, request correlation, safe results, and failure categories. Keep admin audit records in PostgreSQL, not the telemetry stream.
- **Metrics:** Track latency, request and error rates, simulated declines and stock conflicts separately from application failures, database contention and saturation, and dependency availability.
- **Tracing:** Send redacted request traces to EXT-003. Correlate application, database, and provider timings using safe metadata; exclude raw queries containing values, provider payloads, and request bodies.
- **Alerting:** Alert Operations to unexpected server errors, latency breaches, database saturation, and sign-in provider, backup, or purge failures. Thresholds and routing are TBD — ARC-OQ-004 and ARC-OQ-006.
- **Sensitive Data Restrictions:** Exclude access emails, authentication secrets, raw query strings or dynamic identifiers, fictional delivery details, order payloads, and correction text. Verify redaction across application, edge, error, and provider logs before the pilot. Use aggregate metrics without participant-level dimensions.

## 13. Deployment Architecture

- **Environments:** Local development, isolated staging with synthetic data, and isolated pilot. Use separate data stores, object buckets or equivalent namespaces, credentials, and identity/email configuration for staging and pilot. Do not copy pilot participant data to local or staging.
- **Deployment Model:** One modular FastAPI deployment and React assets under the same HTTPS origin on a managed application platform in a retailer-owned account. Connect privately to managed PostgreSQL and private object storage. Provider and sizing TBD — ARC-OQ-002.
- **Configuration Management:** Version non-secret environment definitions and inject environment-specific settings and secrets at runtime; keep credentials out of artifacts and source. Validate provider connectivity, cookie settings, and protected routing in staging.
- **Rollback:** Retain the previous deployable artifact and confirm it works with the current schema during the rollback window. Rehearse application rollback and smoke-test sign-in, catalog and checkout after reversal. Do not use database restore as routine release rollback. Window and artifact retention TBD — ARC-OQ-002.
- **Infrastructure as Code:** Use version-controlled definitions for managed environments, identity and network bindings, storage privacy, telemetry, and backup settings. Tool selection TBD — ARC-OQ-002.

## 14. Testing Architecture

Required test levels:

- **Unit tests** — Compatibility rules and missing data, comparison limits, money calculations, simulated outcome handling, and status transition validation.
- **Integration tests** — Real PostgreSQL transactions, parallel last-unit purchases, replay after commit, decline and retry, catalog removal with order history preserved, status correction and audit consistency, role/session revocation, and closeout purge.
- **Contract tests** — REST schemas, ownership and error semantics, supported provider adapters for email, admin federation and revocation, and authenticated media delivery.
- **End-to-end tests** — Invited sign-in through selection, successful and declined checkout, confirmation and tracking, admin catalog and order updates, and accessible phone, desktop, and keyboard flows.
- **Security tests** — Verify signed-out and uninvited denial, one-time credential use, privilege and cross-shopper isolation, request-forgery protections, private media access, telemetry redaction, and no participant-data reappearance after restore.
- **Performance tests, where applicable** — Staging load and timed restore exercises under ARD-OPS-001 and ARD-OPS-002.

Minimum quality expectations:

- **Coverage Threshold:** At least 80% line coverage on new or changed application code. Passing access isolation, checkout concurrency and retry, and participant-data cleanup scenarios are separately mandatory.
- **Blocking Security Severity:** No unresolved Critical or High dependency or application security findings. Produce an SBOM per release candidate.
- **Required Build/Lint Checks:** Both React and FastAPI application builds and all repository-supported lint and type checks pass; exact commands and coverage reporting details TBD — ARC-OQ-009.

## 15. Architecture Constraints

- ARC-CON-001 — Use React for the frontend and FastAPI for the backend, as specified in Section 5.
- ARC-CON-002 — Invite-only pilot with simulated payment and simulated order statuses; no real card or other payment credentials, payment processing, or fulfillment (CON-001).
- ARC-CON-003 — Use participant email only for pilot access and fictional customer and delivery data for checkout. Purge participant-linked data after evaluation and retain only de-identified aggregate participant results, subject to restricted backup expiry and verified pre-service purge on restore (CON-002).
- ARC-CON-004 — Use retailer-curated data managed in LapKart; no live retail-system integrations or historical order migration (CON-003).
- ARC-CON-005 — Order total is product prices less any enabled discounts. No tax or delivery fees are calculated (CON-004).
- ARC-CON-006 — Plan release around demonstrated pilot readiness; no fixed deadline, budget cap, or additional mandated technology is known (CON-005).
- ARC-CON-007 — Same-origin managed deployment in a retailer-owned account, PostgreSQL as the transactional authority, private media, and isolated synthetic staging (ARD-DEC-001, ARD-DEC-002, ARD-DEC-004, ARD-DEC-006).

## 16. Risks and Trade-offs

| ID | Risk/Trade-off | Impact | Mitigation |
|---|---|---|---|
| ARC-RISK-001 | Stale or incomplete specifications undermine compatibility results. | Incorrect advice or too few useful matches for evaluation. | Review catalog and rule examples together; suppress unverifiable matches and test known fit, non-fit, and missing-data cases. |
| ARC-RISK-002 | Stock contention or ambiguous retries create duplicate or partial placements. | Invalid inventory, order history, and pilot results. | Use the placement transaction, successful submission uniqueness, controlled inventory updates, and targeted concurrency tests. |
| ARC-RISK-003 | Email delivery or slow group revocation compromises access readiness. | Participants cannot enter, or former admins retain access. | Exercise provider delivery and membership changes in staging; require a verified revocation path before invitations. |
| ARC-RISK-004 | An export, provider log, or restore reintroduces participant data. | Closeout and privacy failure. | Inventory copies before launch, verify purge and expiry, and block restored copies from traffic until the safeguard passes. |
| ARC-RISK-005 | Authenticated image delivery shares resources with checkout. | Large image traffic could degrade shopping or order placement. | Include images in staging load tests, enforce upload limits, and use telemetry to size the deployment. |

## 17. Open Architecture Questions

| ID | Question | Owner | Status | Decision/Due Date |
|---|---|---|---|---|
| ARC-OQ-001 | What document version, named owners, contributors, review dates, and repository paths should be recorded? | Solution Architect and Engineering Lead | Open | TBD |
| ARC-OQ-002 | Which provider, region, service tiers, PostgreSQL version, secret and key configuration, object limits, infrastructure-as-code tool, and rollback window are approved? | Retailer Cloud Operations | Open | TBD; before pilot provisioning or release rehearsal as applicable |
| ARC-OQ-003 | Which providers and protocols support email delivery and admin federation? Who owns invites, what are link/session expiry and abuse limits, and how quickly and by what mechanism must shopper or group revocation invalidate sessions? | Retail IT Lead and Security Reviewer | Open | TBD; before access integration sign-off |
| ARC-OQ-004 | What numeric latency, concurrency, error and restore-time targets, test workloads, alert thresholds, and browser, device and accessibility matrix are required? | Pilot Lead, QA Lead and Retailer Cloud Operations | Open | TBD; agree before staging validation, verify before invitations |
| ARC-OQ-005 | Which pilot products, currency, normalized fields, extra facets, offers, and compatibility rules are approved, and who publishes rule changes? Versioned application rules are the proposed default (assumption). | Retail Merchandising Lead | Open | TBD; before catalog validation |
| ARC-OQ-006 | Who authorizes and verifies closeout? Confirm classifications, retailer privacy obligations, retention and purge scope across active stores, logs, email provider data, exports, audit, images and backups, plus backup frequency, recovery-point policy, expiry, and verification procedures. | Retail Privacy Lead and Retailer Cloud Operations | Open | TBD; approve policy before invitations and verify at closeout |
| ARC-OQ-007 | Do wishlist, frequently bought together, bundle discounts, or sales analytics enter the pilot? If included, what approved evidence, offer policy, ranking definition, and low-stock threshold apply? Must-only is the architectural planning baseline (assumption). | Product Owner and Retail Operations Lead | Open | TBD; before optional implementation |
| ARC-OQ-008 | What fictional checkout fields and fixtures are approved, and where will evaluation records be held? Confirm cohort, scenarios, evidence capture, aggregation, and handoff to the purge inventory. Retailer-controlled evaluation outside LapKart is the proposed default (assumption). | Pilot Lead and Retail Privacy Lead | Open | TBD; before participant onboarding |
| ARC-OQ-009 | What repository build, lint, type, coverage, scan, and SBOM commands and reporting formats implement the agreed release gates? Confirm severity source and diff coverage calculation. | Engineering Lead and Security Reviewer | Open | TBD; before release candidate assessment |

## 18. Feature Mapping

| Feature | Relevant Components | Decision IDs | Interface IDs | Security IDs |
|---|---|---|---|---|
| FEAT-001 — Pilot Access | COMP-001, COMP-002 | ARD-DEC-001, ARD-DEC-003, ARD-DEC-007 | ARD-API-001 | ARD-SEC-001, ARD-SEC-002 |
| FEAT-002 — Storefront and Discovery | COMP-001, COMP-003 | ARD-DEC-001, ARD-DEC-004, ARD-DEC-005 | ARD-API-002 | ARD-SEC-001 |
| FEAT-003 — Comparison and Recommendations | COMP-001, COMP-003, COMP-004 | ARD-DEC-005 | ARD-API-002, ARD-API-003 | ARD-SEC-001 |
| FEAT-004 — Cart and Checkout | COMP-001, COMP-005, COMP-006 | ARD-DEC-002, ARD-DEC-007, ARD-DEC-008 | ARD-API-004 | ARD-SEC-001, ARD-SEC-002 |
| FEAT-005 — Order Confirmation and Tracking | COMP-001, COMP-006, COMP-007 | ARD-DEC-002, ARD-DEC-003, ARD-DEC-007 | ARD-API-005, ARD-API-006 | ARD-SEC-001, ARD-SEC-002, ARD-SEC-003 |
| FEAT-006 — Admin Operations | COMP-001, COMP-002, COMP-003, COMP-006, COMP-007 | ARD-DEC-002, ARD-DEC-003, ARD-DEC-004, ARD-DEC-006 | ARD-API-001, ARD-API-006 | ARD-SEC-001, ARD-SEC-002, ARD-SEC-003 |
| FEAT-007 — Wishlist (deferrable) | COMP-001, COMP-005 | ARD-DEC-002, ARD-DEC-007 | ARD-API-007 | ARD-SEC-001, ARD-SEC-002 |

If frequently bought together or bundle discounts are selected, extend ARD-API-003 or ARD-API-004, respectively. Sales analytics, if selected, extend the admin interface in ARD-API-006 and use simulated order snapshots and pilot stock; analytics definitions remain open in ARC-OQ-007.

## 19. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Solution Architect | TBD — ARC-OQ-001 | Pending | TBD — ARC-OQ-001 |
| Security Reviewer | TBD — ARC-OQ-001 | Pending | TBD — ARC-OQ-001 |
| Engineering Lead | TBD — ARC-OQ-001 | Pending | TBD — ARC-OQ-001 |