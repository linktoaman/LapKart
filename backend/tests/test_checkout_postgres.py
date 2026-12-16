"""Exercise checkout against migrated PostgreSQL, never SQLite.

Set CHECKOUT_TEST_POSTGRES_URL (or ACCESS_TEST_POSTGRES_URL) to a test
database where the role can create schemas. Each case drops its own schema.
"""

import asyncio
import logging
import os
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AsyncExitStack
from dataclasses import dataclass
from hashlib import sha256
from unittest import TestCase
from urllib.parse import urlsplit
from uuid import uuid4

import pytest
import pytest_asyncio
from alembic import command
from alembic.config import Config
from cryptography.fernet import Fernet
from fastapi import Request
from httpx import ASGITransport, AsyncClient, ReadError, Response
from pydantic import SecretStr
from sqlalchemy import func, insert, select, text, update
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.schema import CreateSchema, DropSchema

from api.admin.audit import require_actor
from api.cart.credential import CART_COOKIE
from api.cart.models import anonymous_cart as cart
from api.cart.models import anonymous_cart_item as cart_item
from api.catalog.models import product
from api.config import BACKEND_ROOT, Settings
from api.db import build_engine, unit_of_work
from api.main import create_app
from api.orders.models import anonymous_order as orders
from api.orders.models import anonymous_order_line as order_line
from api.orders.models import anonymous_order_submission as order_submission

_CHECK = TestCase()
_CHECKOUT = "/api/v1/checkout"
_ITEMS = "/api/v1/cart/items"
_ORIGIN = "https://testserver"
_DETAILS = {
    "customer_name": "Fictional Traverse",
    "street": "72 Imaginary Parade",
    "city": "Pretend Valley",
    "postal_code": "ZZ000",
}


@dataclass(frozen=True)
class _State:
    counts: tuple[int, int, int]
    stock: dict[str, int]
    cart_headers: dict[str, tuple[int, str | None]]
    cart_items: dict[str, dict[str, int]]


@dataclass(frozen=True)
class _BrowserCart:
    owner: str
    client: AsyncClient
    quote: dict

    async def submit(
        self, key: str = "checkout-test-key", **changes,
    ) -> Response:
        """Submit an approved review or override fields for an error case."""
        body = {
            "quote_reference": self.quote["quote_reference"],
            "fictional_details": _DETAILS,
            "simulated_outcome": "success",
            **changes,
        }
        return await self.client.post(
            f"{_CHECKOUT}/orders", json=body,
            headers={"Idempotency-Key": key},
        )


@dataclass(frozen=True)
class _Checkout:
    transport: ASGITransport
    sessions: async_sessionmaker[AsyncSession]
    clients: AsyncExitStack
    application_name: str

    async def prepare(self, **quantities: int) -> _BrowserCart:
        """Bootstrap a distinct browser cart and review it through HTTP."""
        client = await self.clients.enter_async_context(AsyncClient(
            transport=self.transport, base_url=_ORIGIN,
            headers={"Origin": _ORIGIN},
        ))
        (await client.post("/api/v1/cart/bootstrap")).raise_for_status()
        secret_hash = sha256(client.cookies[CART_COOKIE].encode()).hexdigest()
        async with self.sessions() as database:
            owner = (await database.execute(select(cart.c.id).where(
                cart.c.credential_hash == secret_hash,
            ))).scalar_one()
        for product_id, quantity in quantities.items():
            response = await client.put(
                f"{_ITEMS}/{product_id}", json={"quantity": quantity},
            )
            response.raise_for_status()
        quote = await client.post(f"{_CHECKOUT}/quote", json={})
        quote.raise_for_status()
        return _BrowserCart(owner, client, quote.json())

    async def snapshot(self) -> _State:
        """Read committed order, stock and cart rows outside the request."""
        async with self.sessions() as database:
            counts = [
                await database.scalar(select(func.count()).select_from(table))
                for table in (orders, order_line, order_submission)
            ]
            stock = dict((await database.execute(
                select(product.c.id, product.c.stock)
            )).tuples().all())
            headers = {
                owner: (revision, currency)
                for owner, revision, currency in (await database.execute(
                    select(cart.c.id, cart.c.revision, cart.c.currency)
                )).tuples()
            }
            items: dict[str, dict[str, int]] = {owner: {} for owner in headers}
            for owner, product_id, quantity in (await database.execute(
                select(cart_item)
            )).tuples():
                items[owner][product_id] = quantity
        return _State(tuple(counts), stock, headers, items)

    async def race(
        self, lock, *submissions: Callable[[], Awaitable[Response]],
    ) -> list[Response]:
        """Release a held row only once PostgreSQL sees both requests wait."""
        waiting = text(
            "SELECT count(*) FROM pg_stat_activity "
            "WHERE application_name = :application_name "
            "AND cardinality(pg_blocking_pids(pid)) > 0"
        )
        async with (
            asyncio.TaskGroup() as tasks,
            self.sessions.begin() as blocker,
        ):
            await blocker.execute(lock.with_for_update())
            contenders = [
                tasks.create_task(submit()) for submit in submissions
            ]
            async with asyncio.timeout(8):
                while True:
                    async with self.sessions() as observer:
                        count = await observer.scalar(waiting, {
                            "application_name": self.application_name,
                        })
                    if count == len(contenders):
                        break
                    await asyncio.sleep(0.025)
        return [contender.result() for contender in contenders]


def _upgrade(connection: Connection) -> None:
    config = Config(toml_file=BACKEND_ROOT / "pyproject.toml")
    config.attributes["connection"] = connection
    command.upgrade(config, "head")


@pytest_asyncio.fixture
async def checkout(monkeypatch) -> AsyncIterator[_Checkout]:
    """Provide a private migrated schema and independent HTTP transactions."""
    raw_url = (os.getenv("CHECKOUT_TEST_POSTGRES_URL") or "").strip()
    raw_url = raw_url or (os.getenv("ACCESS_TEST_POSTGRES_URL") or "").strip()
    if not raw_url:
        pytest.skip("Set CHECKOUT_TEST_POSTGRES_URL to exercise PostgreSQL.")
    monkeypatch.setenv(
        "LAPKART_CHECKOUT_REPLAY_KEY", Fernet.generate_key().decode(),
    )
    runtime = Settings(
        database_mode="managed", database_url=SecretStr(raw_url),
    )
    url = runtime.database_dsn()
    schema = f"checkout_test_{uuid4().hex}"
    options = url.query.get("options", "")
    scoped = url.update_query_dict({
        "options": f"{options} -csearch_path={schema} -clock_timeout=12000",
        "application_name": schema,
    })
    settings = Settings(database_mode="managed", database_url=SecretStr(
        scoped.render_as_string(hide_password=False),
    ))
    admin_engine = build_engine(runtime)
    try:
        async with admin_engine.begin() as connection:
            await connection.execute(CreateSchema(schema))
        try:
            engine = build_engine(settings)
            try:
                async with engine.begin() as connection:
                    await connection.run_sync(_upgrade)
            finally:
                await engine.dispose()

            app = create_app(settings)
            async with (
                app.router.lifespan_context(app), AsyncExitStack() as clients,
            ):
                sessions = app.state.session_factory
                async with sessions.begin() as database:
                    await database.execute(insert(product), [
                        {"id": "laptop", "name": "Laptop", "type": "laptop",
                         "stock": 3, "price_minor": 90_000, "currency": "USD",
                         "published": True},
                        {"id": "mouse", "name": "Mouse", "type": "accessory",
                         "stock": 1, "price_minor": 2500, "currency": "USD",
                         "published": True},
                    ])
                yield _Checkout(ASGITransport(app=app), sessions, clients,
                                schema)
        finally:
            async with admin_engine.begin() as connection:
                await connection.execute(DropSchema(schema, cascade=True))
    finally:
        await admin_engine.dispose()


def _error(response: Response, code: str, status: int = 409) -> dict:
    _CHECK.assertEqual(response.status_code, status, response.text)
    body = response.json()
    _CHECK.assertEqual(body["code"], code)
    return body


def _expect_placement(
    before: _State, after: _State, owner: str, quantities: dict[str, int],
) -> None:
    _CHECK.assertEqual(before.counts, (0, 0, 0))
    _CHECK.assertEqual(after.counts, (1, len(quantities), 1))
    expected_stock = {
        item: stock - quantities.get(item, 0)
        for item, stock in before.stock.items()
    }
    _CHECK.assertEqual(after.stock, expected_stock)
    _CHECK.assertEqual(before.cart_items[owner], quantities)
    _CHECK.assertEqual(after.cart_items, {**before.cart_items, owner: {}})
    revision, _ = before.cart_headers[owner]
    _CHECK.assertEqual(
        after.cart_headers,
        {**before.cart_headers, owner: (revision + 1, None)},
    )


@pytest.mark.asyncio
async def test_decline_then_success_preserves_review_until_placed(checkout):
    """FEAT-004 TASK-002 AC-002: check decline and retry state and totals."""
    shopper = await checkout.prepare(laptop=2, mouse=1)
    before = await checkout.snapshot()
    _CHECK.assertEqual(before.counts, (0, 0, 0))
    _CHECK.assertEqual(before.stock, {"laptop": 3, "mouse": 1})
    _CHECK.assertEqual(
        before.cart_items,
        {shopper.owner: {"laptop": 2, "mouse": 1}},
    )

    _error(await shopper.submit("declined-key", simulated_outcome="decline"),
           "simulated_decline")
    _CHECK.assertEqual(await checkout.snapshot(), before)

    placed = await shopper.submit()
    _CHECK.assertEqual(placed.status_code, 201)
    _CHECK.assertEqual(placed.json()["status"], "Placed")
    _expect_placement(before, await checkout.snapshot(), shopper.owner,
                      {"laptop": 2, "mouse": 1})
    async with checkout.sessions() as database:
        saved = (await database.execute(select(orders))).one()
        lines = (await database.execute(select(order_line))).all()
    _CHECK.assertEqual(saved.id, placed.json()["order_id"])
    _CHECK.assertEqual(saved.cart_id, shopper.owner)
    _CHECK.assertEqual(saved.status, "Placed")
    _CHECK.assertEqual(
        (saved.subtotal_minor, saved.discount_minor, saved.total_minor),
        (182_500, 0, 182_500),
    )
    _CHECK.assertEqual(saved.total_minor, shopper.quote["total_minor"])
    snapshots = {
        line.product_id: (line.quantity, line.unit_price_minor)
        for line in lines
    }
    _CHECK.assertEqual(snapshots, {"laptop": (2, 90_000), "mouse": (1, 2500)})


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["price", "stock", "unpublished"])
async def test_one_changed_line_rejects_entire_order(checkout, case):
    """FEAT-004 TASK-002 AC-002: check all lines after catalog conflict."""
    shopper = await checkout.prepare(laptop=2, mouse=1)
    changes, code, issue = {
        "price": ({"price_minor": 2800}, "stale_quote", "review_required"),
        "stock": ({"stock": 0}, "stock_conflict", "insufficient_stock"),
        "unpublished": ({"published": False}, "stock_conflict",
                        "product_unavailable"),
    }[case]
    async with checkout.sessions.begin() as database:
        await database.execute(update(product).where(
            product.c.id == "mouse",
        ).values(**changes))
    before = await checkout.snapshot()
    _CHECK.assertEqual(before.counts, (0, 0, 0))
    _CHECK.assertEqual(
        before.stock,
        {"laptop": 3, "mouse": changes.get("stock", 1)},
    )
    _CHECK.assertEqual(
        before.cart_items,
        {shopper.owner: {"laptop": 2, "mouse": 1}},
    )

    conflict = _error(await shopper.submit(), code)
    conflicting_items = [
        (item["product_id"], item["issue"]) for item in conflict["items"]
    ]
    _CHECK.assertEqual(conflicting_items, [("mouse", issue)])
    _CHECK.assertEqual(await checkout.snapshot(), before)


@pytest.mark.asyncio
async def test_stock_write_failure_rolls_back_multiline_order(checkout):
    """FEAT-004 TASK-002 AC-002: roll back a completed stock write.

    A sequence records the injected failure even after rollback.
    """
    shopper = await checkout.prepare(laptop=2, mouse=1)
    async with checkout.sessions.begin() as database:
        await database.execute(text("CREATE SEQUENCE test_stock_failure"))
        await database.execute(text("""
            CREATE FUNCTION fail_after_stock_writes() RETURNS trigger
            LANGUAGE plpgsql AS $$
            BEGIN
                IF (SELECT stock FROM catalog_product WHERE id = 'laptop') = 1
                    AND (SELECT stock FROM catalog_product
                         WHERE id = 'mouse') = 0
                THEN
                    PERFORM nextval('test_stock_failure');
                    RAISE EXCEPTION 'Injected checkout stock write failure';
                END IF;
                RETURN NEW;
            END;
            $$
        """))
        await database.execute(text(
            "CREATE TRIGGER test_fail_stock AFTER UPDATE OF stock "
            "ON catalog_product FOR EACH ROW "
            "EXECUTE FUNCTION fail_after_stock_writes()"
        ))
    before = await checkout.snapshot()
    _CHECK.assertEqual(before.counts, (0, 0, 0))
    _CHECK.assertEqual(before.stock, {"laptop": 3, "mouse": 1})
    _CHECK.assertEqual(
        before.cart_items, {shopper.owner: {"laptop": 2, "mouse": 1}},
    )
    _error(await shopper.submit(), "internal_error", 500)
    async with checkout.sessions() as database:
        fault_fired = await database.scalar(text(
            "SELECT is_called FROM test_stock_failure"
        ))
    _CHECK.assertIs(fault_fired, True)
    _CHECK.assertEqual(await checkout.snapshot(), before)

    async with checkout.sessions.begin() as database:
        await database.execute(text(
            "DROP TRIGGER test_fail_stock ON catalog_product"
        ))
    placed = await shopper.submit()
    _CHECK.assertEqual(placed.status_code, 201)
    _expect_placement(before, await checkout.snapshot(), shopper.owner,
                      {"laptop": 2, "mouse": 1})


@pytest.mark.asyncio
async def test_parallel_shoppers_contend_for_the_last_unit(checkout):
    """FEAT-004 TASK-002 AC-002: check the winner and losing cart."""
    first = await checkout.prepare(mouse=1)
    second = await checkout.prepare(mouse=1)
    before = await checkout.snapshot()
    _CHECK.assertEqual(before.counts, (0, 0, 0))
    _CHECK.assertEqual(before.stock, {"laptop": 3, "mouse": 1})
    _CHECK.assertEqual(
        before.cart_items,
        {first.owner: {"mouse": 1}, second.owner: {"mouse": 1}},
    )

    responses = await checkout.race(
        select(product.c.id).where(product.c.id == "mouse"),
        first.submit, second.submit,
    )
    _CHECK.assertEqual(
        sorted(response.status_code for response in responses),
        [201, 409],
    )
    winner, placed = next(
        (shopper, response)
        for shopper, response in zip((first, second), responses)
        if response.status_code == 201
    )
    conflict = next(
        response for response in responses if response is not placed
    )
    _CHECK.assertEqual(
        _error(conflict, "stock_conflict")["items"],
        [{
            "product_id": "mouse", "issue": "insufficient_stock",
            "allowed_quantity": "0", "available_quantity": "0",
        }],
    )
    _expect_placement(before, await checkout.snapshot(), winner.owner,
                      {"mouse": 1})
    async with checkout.sessions() as database:
        order = (await database.execute(select(orders))).one()
    _CHECK.assertEqual(order.id, placed.json()["order_id"])
    _CHECK.assertEqual(order.cart_id, winner.owner)


@pytest.mark.asyncio
async def test_simultaneous_replay_and_conflicting_key(checkout):
    """FEAT-004 TASK-002 AC-002: compare same-key replay and conflict."""
    shopper = await checkout.prepare(mouse=1)
    before = await checkout.snapshot()
    _CHECK.assertEqual(before.counts, (0, 0, 0))
    _CHECK.assertEqual(before.stock, {"laptop": 3, "mouse": 1})

    first, replay = await checkout.race(
        select(cart.c.id).where(cart.c.id == shopper.owner),
        shopper.submit, shopper.submit,
    )
    _CHECK.assertEqual((first.status_code, replay.status_code), (201, 201))
    _CHECK.assertEqual(first.json(), replay.json())
    committed = await checkout.snapshot()
    _expect_placement(before, committed, shopper.owner, {"mouse": 1})

    _error(await shopper.submit(simulated_outcome="decline"),
           "idempotency_key_conflict")
    _CHECK.assertEqual(await checkout.snapshot(), committed)


@pytest.mark.asyncio
async def test_lost_response_replay_does_not_clear_new_cart(checkout):
    """FEAT-004 TASK-002 AC-002: lose the response after the commit."""
    shopper = await checkout.prepare(mouse=1)
    before = await checkout.snapshot()
    _CHECK.assertEqual(before.counts, (0, 0, 0))
    _CHECK.assertEqual(before.stock, {"laptop": 3, "mouse": 1})

    original_confirmation = None

    async def lose_response(response: Response) -> None:
        nonlocal original_confirmation
        _CHECK.assertEqual(response.status_code, 201)
        original_confirmation = await response.aread()
        raise ReadError("Simulated disconnect", request=response.request)

    hooks = shopper.client.event_hooks["response"]
    hooks.append(lose_response)
    try:
        with pytest.raises(ReadError, match="Simulated disconnect"):
            await shopper.submit()
    finally:
        hooks.remove(lose_response)
    _expect_placement(before, await checkout.snapshot(), shopper.owner,
                      {"mouse": 1})

    added = await shopper.client.put(f"{_ITEMS}/laptop", json={"quantity": 1})
    _CHECK.assertEqual(added.status_code, 200)
    after_add = await checkout.snapshot()
    _CHECK.assertEqual(after_add.cart_items, {shopper.owner: {"laptop": 1}})
    replay = await shopper.submit()
    _CHECK.assertEqual(replay.status_code, 201)
    _CHECK.assertEqual(replay.content, original_confirmation)
    _CHECK.assertEqual(await checkout.snapshot(), after_add)


@pytest.mark.asyncio
async def test_checkout_telemetry_excludes_input(checkout, caplog):
    """FEAT-004 TASK-002 AC-002: omit inputs on rejection and placement."""
    shopper = await checkout.prepare(mouse=1)
    before = await checkout.snapshot()
    _CHECK.assertEqual(before.counts, (0, 0, 0))
    _CHECK.assertEqual(before.stock, {"laptop": 3, "mouse": 1})
    key = "fictional-key-not-for-logs"
    marker = "unapproved-test-marker"
    caplog.clear()
    with caplog.at_level(logging.INFO):
        rejected = await shopper.submit(key, fictional_details={
            **_DETAILS, "unexpected_input": marker,
        })
        _error(rejected, "invalid_details", 422)
        _CHECK.assertEqual(await checkout.snapshot(), before)
        placed = await shopper.submit(key)
        _CHECK.assertEqual(placed.status_code, 201)
        replay = await shopper.submit(key)
        _CHECK.assertEqual(replay.content, placed.content)
    _expect_placement(before, await checkout.snapshot(), shopper.owner,
                      {"mouse": 1})
    link = urlsplit(placed.json()["tracking_link"])
    credential = link.fragment.removeprefix("credential=")
    for response in (rejected, placed, replay):
        _CHECK.assertIn(response.headers["X-Correlation-ID"], caplog.text)
    for value in (
        *_DETAILS.values(), key, marker, shopper.quote["quote_reference"],
        shopper.client.cookies[CART_COOKIE], credential,
    ):
        _CHECK.assertNotIn(value, caplog.text)
        _CHECK.assertNotIn(value, rejected.text)
    for response in (placed, replay):
        for value in (key, marker, shopper.quote["quote_reference"]):
            _CHECK.assertNotIn(value, response.text)


@pytest.mark.asyncio
async def test_checkout_commit_blocks_stale_admin_edit(checkout, monkeypatch):
    """FEAT-004 TASK-002 AC-002.

    Verify a real checkout row lock prevents a stale admin stock edit.
    """
    shopper = await checkout.prepare(laptop=1)
    product_state = select(product.c.stock, product.c.version).where(
        product.c.id == "laptop",
    )
    async with checkout.sessions() as database:
        original_stock, original_version = (
            await database.execute(product_state)
        ).one()

    release_commit = asyncio.Event()
    checkout_pid = asyncio.get_running_loop().create_future()

    async def pause_checkout_commit(request: Request):
        async with checkout.sessions.begin() as database:
            yield database
            if request.url.path == f"{_CHECKOUT}/orders":
                checkout_pid.set_result(
                    await database.scalar(select(func.pg_backend_pid())),
                )
                await release_commit.wait()

    async def staff_actor() -> str:
        return "synthetic-staff"

    overrides = checkout.transport.app.dependency_overrides
    monkeypatch.setitem(overrides, require_actor, staff_actor)
    monkeypatch.setitem(overrides, unit_of_work, pause_checkout_commit)
    waiting_on_checkout = text(
        "SELECT EXISTS (SELECT 1 FROM pg_stat_activity "
        "WHERE application_name = :application_name "
        "AND :checkout_pid = ANY(pg_blocking_pids(pid)))"
    )

    async with (
        AsyncClient(
            transport=checkout.transport, base_url="https://testserver",
        ) as staff,
        asyncio.timeout(10),
        asyncio.TaskGroup() as tasks,
    ):
        placement = tasks.create_task(shopper.submit())
        pid = await checkout_pid
        edit = tasks.create_task(staff.patch(
            "/api/v1/admin/products/laptop",
            json={"expected_version": original_version, "stock": 99},
        ))
        while not edit.done():
            async with checkout.sessions() as observer:
                blocked = await observer.scalar(waiting_on_checkout, {
                    "application_name": checkout.application_name,
                    "checkout_pid": pid,
                })
            if blocked:
                break
            await asyncio.sleep(0.025)
        else:
            _CHECK.fail("Admin edit completed without waiting for checkout.")
        release_commit.set()

    _CHECK.assertEqual(placement.result().status_code, 201)
    _error(edit.result(), "stale_product_version")
    async with checkout.sessions() as database:
        current_state = (await database.execute(product_state)).one()
    _CHECK.assertEqual(
        tuple(current_state), (original_stock - 1, original_version + 1),
    )


@pytest.mark.asyncio
async def test_absolute_stock_edit_racing_placement_cannot_lose_write(
    checkout, monkeypatch,
):
    """FEAT-004/TASK-002/AC-002: reject checkout behind a stock edit."""
    shopper = await checkout.prepare(laptop=1)
    before = await checkout.snapshot()
    product_version = select(product.c.version).where(
        product.c.id == "laptop",
    )
    async with checkout.sessions() as database:
        original_version = await database.scalar(product_version)

    release_commit = asyncio.Event()
    loop = asyncio.get_running_loop()
    edit_pid = loop.create_future()
    placement_pid = loop.create_future()
    edit_path = "/api/v1/admin/products/laptop"

    async def pause_edit_commit(
        request: Request,
    ) -> AsyncIterator[AsyncSession]:
        async with checkout.sessions.begin() as database:
            if request.url.path == f"{_CHECKOUT}/orders":
                placement_pid.set_result(
                    await database.scalar(select(func.pg_backend_pid())),
                )
            yield database
            if request.url.path == edit_path:
                edit_pid.set_result(
                    await database.scalar(select(func.pg_backend_pid())),
                )
                await release_commit.wait()

    async def staff_actor() -> str:
        return "synthetic-staff"

    overrides = checkout.transport.app.dependency_overrides
    monkeypatch.setitem(overrides, require_actor, staff_actor)
    monkeypatch.setitem(overrides, unit_of_work, pause_edit_commit)
    waiting_on_edit = text(
        "SELECT :edit_pid = ANY(pg_blocking_pids(:placement_pid))"
    )

    async with (
        AsyncClient(
            transport=checkout.transport, base_url="https://testserver",
        ) as staff,
        asyncio.timeout(10),
        asyncio.TaskGroup() as tasks,
    ):
        edit = tasks.create_task(staff.patch(edit_path, json={
            "expected_version": original_version, "stock": 0,
        }))
        blocker = await edit_pid
        placement = tasks.create_task(shopper.submit())
        contender = await placement_pid
        while not placement.done():
            async with checkout.sessions() as observer:
                blocked = await observer.scalar(waiting_on_edit, {
                    "edit_pid": blocker, "placement_pid": contender,
                })
            if blocked:
                break
            await asyncio.sleep(0.025)
        else:
            _CHECK.fail("Checkout completed without waiting for the edit.")
        release_commit.set()

    _CHECK.assertEqual(edit.result().status_code, 200, edit.result().text)
    _error(placement.result(), "stock_conflict")
    after = await checkout.snapshot()
    _CHECK.assertEqual(after.counts, before.counts)
    _CHECK.assertEqual(after.stock, {**before.stock, "laptop": 0})
    async with checkout.sessions() as database:
        _CHECK.assertEqual(
            await database.scalar(product_version), original_version + 1,
        )
