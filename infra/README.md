# Managed environment handoff

This directory describes the handoff, not deployable IaC. Retailer Cloud
Operations must approve the provider, account, region, tiers, PostgreSQL
version, IaC tool, object limits, key settings and rollback window under
ARC-OQ-002 before provisioning or rehearsal as applicable. Record named owners
and reviewers under ARC-OQ-001. See the [ARD](../docs/ard.md) and
[pilot release checklist](../docs/pilot-release.md).

## Provisioning and configuration

1. Hand off version-controlled, non-secret definitions and per-environment
   inputs for compute and routing, network and identity bindings, PostgreSQL,
   private objects, telemetry and backups. Record the IaC revision, approved
   apply procedure and owner, and where restricted plan/apply evidence is held.
2. Provision isolated staging and pilot in retailer-owned infrastructure, each
   with its own PostgreSQL database, private object bucket or equivalent isolated
   namespace and separate service credentials. Verify staging service identities
   cannot access pilot resources. Stage with synthetic records and media only;
   never copy pilot participant data there. Start the public pilot with
   approved catalog inputs, not legacy identities or commerce records.
3. Serve React assets and FastAPI over the same HTTPS origin in each managed
   environment and connect privately to managed PostgreSQL and private object
   storage. Set `DATABASE_MODE=managed` and inject the environment's PostgreSQL
   `DATABASE_URL` at runtime. Local SQLite and the Vite proxy are not managed
   settings. Verify HTTPS routing, no-sign-in entry and private data boundaries.
   No email worker, IdP adapter or legacy `ACCESS_` configuration is needed.
   Use `/api/health` for process liveness, not database or storage readiness.
4. Use approved secret storage and rotation procedures for runtime credentials
   and signing/encryption secrets. Version only non-secret config and secret
   references; do not place secret values in source, the frontend bundle,
   release artifacts or evidence. Use TLS for service connections and
   approved encryption at rest for PostgreSQL, objects and backups. Verify
   least-privilege grants for runtime, migration, backup/restore, deployment and
   audit identities; document review and rotation owners.

## Migration and rollback rehearsal

- Record the current and target Alembic revisions, candidate and previous
  artifact identifiers, migration owner, approved rollback triggers and
  window, and the backup/recovery procedure. Rehearse the upgrade against
  representative synthetic staging data and validate schema and data before
  promotion. Verify rollback artifact compatibility with the current schema.
- Rehearse rollback in staging. A retained artifact can serve the public pilot
  only if it passes no-sign-in and private-boundary checks on the current
  schema; otherwise keep the pilot offline. Record revisions, results, timings
  and reviewer sign-off. Do not use a database restore for routine application
  rollback. Rehearse timed restore and pre-service purge verification separately
  in an isolated environment.
- Share the public URL only after staging readiness and all Must checks in the
  release checklist pass on the exact candidate. Recruitment does not grant
  application access.

## Selective recovery rehearsal

- Arrange approved, least-privilege offline audit and correction access for
  the named Cloud Operations operator. Use isolated managed staging PostgreSQL
  and private objects, with synthetic catalog and checkout data only. Confirm
  media object and association evidence retention under ARC-OQ-006 and verify
  application-only image delivery after recovery.
- Use the [restricted recovery runbook](../docs/pilot-selective-recovery.md)
  for the approval handoff, concurrent checkout and recovery evidence, and
  the Pilot Lead's evaluation handoff under ARC-OQ-011. This is separate from
  release rollback or backup restore and has no public recovery endpoint.
- Route approved aggregate public mutation alerts to Operations without
  participant-level dimensions or audit payloads. Confirm public traffic
  limits under ARC-OQ-010 without adding an access gate.
