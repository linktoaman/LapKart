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

The initial revision establishes history without adding domain tables. Keep
revisions static and reversible, add names to check constraints, and review
both directions before applying a schema change. To use autogeneration once
models exist, import them into `migrations/env.py` so they populate
`Base.metadata` before generating the revision. Migrations do not run on API
startup. The managed provider, release gates, and rollback procedure remain
subject to architecture approval; the examples above are local commands.

Use `UnitOfWork` for writes; let exceptions propagate out of it to roll back
and raise `ApiError` for public failures. Optional fields/items should only
contain explicitly safe references. For same-origin frontend integration,
proxy `/api` to FastAPI in Vite development and route `/api` to FastAPI on the
same HTTPS origin as the built frontend in managed environments.
