# Backend preview and migrations

Run these commands from `backend/` in a Python 3.11+ environment:

```sh
pip install -r requirements.txt
uvicorn api.main:app --no-access-log
```

`GET /api/health` returns `{"status":"ok"}` without a database connection.
Register feature routers on `api_v1` before constructing the app. API docs
are disabled by default; set `API_DOCS_ENABLED=true` to expose `/api/docs`
and `/api/openapi.json` in development.

Set `DATABASE_MODE=managed` in shared, staging, and pilot environments.
In this mode, API startup and Alembic require `DATABASE_URL` to be a
PostgreSQL URL that names a database. Supply credentials and any
provider-approved TLS settings through the runtime environment.
For local development, tests, and previews, `DATABASE_MODE` defaults to
`local`. If `DATABASE_URL` is omitted or blank in local mode, the API and
Alembic automatically use `backend/lapkart.db`. Do not commit credentials
or database files.

```sh
alembic upgrade head
alembic revision -m "describe schema change"
alembic downgrade -1
```

The initial revision establishes history; `001_access` adds pilot access
tables from `001_access.sql` and depends on that baseline. The next revision
adds staff revocation versions and the delivery outbox. `002_catalog` adds
catalog and private image references. Keep revisions static and reversible,
name check constraints, and review both directions before applying a schema
change. Import new model tables into `migrations/env.py` for autogeneration.
Migrations do not run on API startup. The managed provider, release gates,
and rollback procedure remain subject to architecture approval; the examples
above are local commands.

Use `UnitOfWork` for writes; let exceptions propagate out of it to roll back
and raise `ApiError` for public failures. Optional fields/items should only
contain explicitly safe references. For same-origin frontend integration,
proxy `/api` to FastAPI in Vite development and route `/api` to FastAPI on the
same HTTPS origin as the built frontend in managed environments.

## Cart and checkout review

Apply `alembic upgrade head` to install `003_cart` and `004_orders` before
using checkout. Cart quantities never reserve stock. Unavailable lines
stay in the cart but do not count toward the subtotal. Stock conflicts use
the shared error envelope; `allowed_quantity` and `available_quantity` are
decimal strings. The cart currency is null when no listed lines remain.
Quotes use the same breakdown, with zero discounts and no tax or delivery
fees. A fresh quote replaces the shopper's last review.

`POST /api/v1/checkout/orders` requires a shopper session, `X-CSRF-Token`, and
`Idempotency-Key`. Send `quote_reference`, `simulated_outcome` (`success` or
`decline`), and `fictional_details` (`customer_name`, `street`, `city`, and
`postal_code`). These fields are preview-only scaffolding pending OQ-007 and
ARC-OQ-008. Never send real addresses or payment credentials.

A successful placement returns HTTP 201 with `order_id` and status `Placed`.
Retry an uncertain submission with the original key and unchanged request.
Failures distinguish `invalid_details`, `stale_quote`, `stock_conflict`,
`simulated_decline`, and `idempotency_key_conflict`. After a decline, use a
new key for an intentional retry. After a stale quote, review a new quote.

Catalog writers that touch multiple product rows must use `lock_products`
to acquire locks in the same ascending order as placement. Built-in closeout
purges the order snapshots and successful keys along with carts and quotes.

## Catalog and private media

Apply `alembic upgrade head` and load only approved retailer data before
enabling the storefront. Draft products and offers default to unpublished;
unpublish a listing to remove it from storefront responses and image reads.
An offer may have ordered product links or standalone curated details. Linked
offers without published products are not shown. Do not advertise any pilot
discount that checkout does not apply.

Catalog imports must write `brand_search`, `model_search`, `name_search`,
`category_search`, and `processor_search` alongside their source fields.
Use `api.catalog.models.product_values` for inserts and partial updates of
catalog text; it strips whitespace and applies Unicode case folding, using
an empty search value for null text. SQLAlchemy inserts supply omitted
search values automatically for regular bound product fields.

For pilot closeout, explicitly include the reviewed retailer catalog tables
in `non_participant_tables`: `catalog_product`, `catalog_image`,
`catalog_popular_brand`, `catalog_offer`, and `catalog_offer_product`.
Keep participant data out of these tables and their media objects.

For local preview, set `MEDIA_LOCAL_ROOT` to an absolute, private directory
containing curated image files, outside the public frontend. With uploads
disabled it can be read-only. Store only relative object keys and MIME types in
`catalog_image`; visitors receive only same-origin image routes. In managed
deployments, inject the approved private object-store adapter through
`create_app(media_storage=...)`. The application verifies the stored image
type against the bytes before streaming and does not redirect to the store.

## Admin writes and media lifecycle

Run `alembic upgrade head` before using the admin API. All admin routes
require a current staff entitlement; mutations also require `X-CSRF-Token`.
Product PATCH and DELETE accept JSON `expected_version` from the saved
listing. DELETE unpublishes; it does not erase receipts or detach images.
PATCH `image_ids` is the complete ordered set of attached images to keep
(`[]` detaches all). Status edits use `expected_status` and should send
`expected_status_version` from the order detail as well. A previously visited
status requires its version so a stale edit cannot pass after a correction
returns to that stage. For corrections use a short operational reason, never
participant or contact details. Refresh and review the current data on 409.

Uploads are disabled unless `MEDIA_UPLOAD_POLICY` supplies the approved
`formats` (a nonempty subset of `PNG`, `JPEG`, and `WEBP`), `max_bytes`, and
`max_pixels`. Do not enable them in the pilot before ARC-OQ-002 and ARC-OQ-006
are resolved. The upload endpoint accepts raw raster bytes and query fields
`expected_version`, `alt`, and optional `replace_image_id`. Send metadata
without participant information and do not collect query strings or request
bodies in logs. The service bounds input and sanitized output, rejects
animated files, and stores re-encoded pixels without source metadata. The
managed adapter must implement `WritableMediaStorage.put` with complete,
read-after-write objects in an approved private bucket. Scope its permissions
to reading approved keys and writing the reserved `admin/` prefix; only a
separate lifecycle operator needs deletion privileges. For local uploads,
make the equivalent private directory writable by the API account.

Object writes precede database association. Invalid uploads and storage
errors leave existing associations intact; ambiguous storage or database
failures, replacements, and detachments may leave unreferenced private bytes.
Do not delete objects in the request path. Under the approved retention
window, isolate and drain media-serving requests and writers, inventory
objects in the reserved `admin/` prefix and local staging debris, and compare
with all committed `catalog_image.storage_key` rows, including unpublished
listings. Recheck before deleting only confirmed unreferenced objects. Handle
object versions and backups under ARC-OQ-006, and keep curated objects outside
this cleanup. Do not log object inventories as operational telemetry.

Order-linked records in `admin_audit` are automatically included in primary
closeout before deleting orders. Catalog audit records are retained separately
under the approved policy; they must not contain participant data. Restrict
audit DB reads and reserve audit deletion privileges for the closeout role.

## Historical access schema

Applied access migrations remain in the revision chain. Their tables support
historical cleanup and isolated rehearsals only; they do not enable sign-in.
Do not provision invites, run a delivery worker or wire access providers for
preview, staging or the public pilot. Do not import old identities or commerce
records into the public pilot.

## Anonymous commerce

Revision `006_anonymous_commerce` adds empty `anonymous_*` commerce tables.
SQLAlchemy preview metadata uses the same tables. Use a fresh database for
the public pilot and seed only separately approved catalog and opening stock;
do not seed from a historical database, restore, or account export. On a
historical database the revision leaves account rows and their foreign keys
untouched. Keep that database access-restricted for approved closeout and
never connect it to the public deployment. Downgrading drops only anonymous
commerce data; it does not convert records into account data.

The cart uses the host-only, Secure, HttpOnly `__Host-lapkart-cart` cookie.
The database stores only its verifier. Without a valid credential, cart
reads and changes return `409 cart_bootstrap_required` without setting a
cookie. Storefront clients acquire a same-origin Web Lock, recheck the cart,
and call `POST /api/v1/cart/bootstrap` only if it is still needed. Keep the
lock until the response has set the cookie. Send mutations from the
storefront origin, including in previews; use HTTPS for browser verification.
A reverse
proxy must preserve the public host and supply the scheme through trusted
proxy configuration. `LAPKART_CART_COOKIE_MAX_AGE_SECONDS` and
`LAPKART_CART_INACTIVITY_SECONDS` provisionally default to seven days for
development. Configure both before public pilot validation under ARC-OQ-010,
including the expected uncertain-submission retry window and traffic limits.
Expiration invalidates cart access, not order tracking; it does not purge
rows. Approved closeout inventories the entire anonymous schema when present
and deletes its dependent rows before orders and carts. Archive schemas that
predate anonymous commerce can still be closed out without those tables.

The placement handoff is `anonymous_order` and `anonymous_order_submission`.
Persist a verifier bound to the order, never the raw tracking secret. Store
only authenticated ciphertext (including any key identifier and nonce the
writer needs) in `confirmation_ciphertext`, using a separate managed secret
and binding the ciphertext to the exact cart, key, request, and order. The
new storage does not activate the retired account placement or history APIs.

The migrated access-retirement check uses SQLite by default. To include real
PostgreSQL, set `ACCESS_TEST_POSTGRES_URL` to a disposable database with
permission to create and drop schemas. The test owns its temporary schema.

The checkout contention and rollback tests require real PostgreSQL. Set
`CHECKOUT_TEST_POSTGRES_URL` (or reuse `ACCESS_TEST_POSTGRES_URL`) to include
them in `pytest` discovery. Run `pytest tests/test_checkout_postgres.py` to
check them on their own. Each case migrates and drops its own schema; without
a test database URL, ordinary test discovery does not include these cases.
