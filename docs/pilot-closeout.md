# Pilot closeout and restore runbook

Use this procedure after evaluation sign-off, not as a scheduled expiry job
or an HTTP endpoint. ARC-OQ-006/OQ-006 must assign the authorizer, operator,
independent verifier, backup policy, and retention deadlines before
invitations. ARC-OQ-008/OQ-001 must identify the evaluation store and approved
aggregate release rules. Role names below are proposed; record actual owners
and coverage in the approved operations inventory before use. Record PRD
OQ-009 as open product sign-off: ARD-DEC-003 keeps tracking links valid until
cleanup and provides no reissue for lost or shared links.

The isolated pilot environment is the purge boundary. Anonymous orders cannot
be assigned reliably to named participants, so purge all anonymous commerce
data in that environment. Never run this workflow on a shared environment or
try to identify pilot orders from a roster, email address, or tracking link.

## Inventory and acceptable evidence

| Store | Proposed owner | Deletion and independent evidence |
| --- | --- | --- |
| Isolated legacy access database, if present | Access owner / DB Ops | Purge invites (including email and normalized lookup), links, outbox, sessions, and federation state. Independently probe roster lookup, stale link redemption and session bootstrap, and verify no matching rows in the committed store. Retain pass/fail only. |
| Primary commerce database | Commerce owners / DB Ops | Purge all pilot carts, items, credential hashes and quotes; purge orders, line and delivery snapshots, order-bound tracking verifiers, submission keys and encrypted confirmation replay material, and linked status history. Include legacy cart and order rows only where present. Verify orders are absent from the committed store and staff read paths, and that saved links no longer resolve. Retain pass/fail only. |
| Restricted audit | Audit custodian | Delete participant- or order-linked audit rows, history, correction text, mirrors, and copies. Verify the audit read path and any separate audit sink no longer return them; keep only the fixed check outcome. |
| Email delivery provider, if present | Access owner / provider administrator | Remove isolated pilot recipients, messages, delivery events, queues, and suppression/tracking data in scope. Probe provider lookup and export paths under the approved policy; retain only a non-identifying outcome, not raw provider receipts. If there was no provider or no copy remains, independently verify that before skipping deletion. |
| Logs and traces | Platform observability owner | Inspect app, ingress, workers, hosted telemetry, and archived sinks; delete any participant-linked content. Re-query each sink independently, including delayed ingestion and archives; retain check outcome only. |
| Exports and copies | Export custodians / Privacy | Remove DB extracts, reports, downloads, review attachments, shared files, and participant-linked media or archived versions if present. Check object versions, trash, receiving systems and replicas; retain pass/fail only. |
| Evaluation artifacts | Pilot Lead / evaluation custodian | Remove participant-level notes, feedback, recordings, extracts and email/shopper/order linkage (including lookup keys and mapping files). Probe source and export paths independently and confirm only approved aggregates remain. |
| Backups and recovery copies | Cloud Operations | Restrict each pre-purge snapshot, point-in-time log, replica, and backup copy until approved expiry. Verify ACLs and expiry configuration, then verify removal/unavailability after expiry. Retain a restricted copy-level ledger and export only the fixed disposition. |

## Run closeout

1. Obtain authorized evaluation sign-off and Privacy approval of the aggregate
   release. Retain only de-identified aggregates with approved grouping and
   small-cell suppression, no row-level records or lookup keys. Reconcile the
   inventoried stores with actual deployments and downstream copies. An absent
   store needs an independently checked not-applicable decision; a provider
   without a verified removal path is a blocker, not a pass.
2. Use a trusted operations entry point to call
   `api.access.closeout.run_closeout` from `backend/`. Supply the session
   factory built from the intended pilot's runtime settings, an approved
   `CloseoutControls` adapter and `evaluation_signed_off=True` only after
   checking the actual authorization. The library does not authenticate an
   operator or expose a route. Run one workflow at a time under the platform's
   operations lock. No managed provider or host adapter is assumed to exist.
3. The adapter takes the pilot off ingress and drains API requests, scheduled
   jobs, roster writers, and delivery workers (including in-flight sends).
   Keep them stopped on success or failure. `verify_pilot_boundary` must match
   the connected database and schema to the approved, isolated pilot or
   quarantined restore inventory before any destructive action. Do not infer
   that a database is isolated from matching table names or a local connection
   alone. Maintain a durable pilot-scoped closure marker in the control
   plane, outside application backups and
   rollback; ingress and restore automation must honor it. Do not interpret
   the marker as evidence of successful deletion. Restrict all pre-purge
   backups before deleting records; stop backup/export jobs that could copy
   uncleared data into an untracked destination.
4. Register every new participant-bearing SQL table as a `PurgeTarget` in
   `feature_targets` when its migration lands. Register children before
   parents (including restricted audit/history before orders), and never
   depend on an implicit cascade for coverage. A whole-table purge is suitable
   only for pilot-only tables. In a mixed table, supply a stable row-local
   predicate that still finds surviving rows after parent deletion; do not
   derive scope from a join to a table that will be emptied. Explicitly list
   reviewed unrelated tables in `non_participant_tables`. The workflow rejects
   an inventory mismatch in the active default schema. Inventory other
   schemas/databases, views/materialized views, caches and replicas separately;
   arrange deletion or independent absence checks in the matching store
   adapter. Use a DB principal that can see and remove all in-scope rows,
   including rows that application-level policies would hide.
5. The workflow commits legacy credential revocation where applicable, calls
   the external purge adapters, and deletes dependent primary rows before any
   invites. In a fresh transaction, it checks that pilot-only tables are empty
   and requires `CloseoutControls.verify_primary` to return `True` before
   issuing evidence.
   The verifier must check mixed-table scope independently of deletion
   filters and confirm deleted orders are absent through isolated commerce
   reads, including staff reads where applicable. Replay previously valid
   saved tracking links using the original order ID and credential against
   the isolated tracking read path; require the unavailable response, not a
   timeout, ingress rejection, or missing credential. Probe old legacy
   credentials only if applicable. Do not commit probe changes. Use
   restricted, temporary lookup material where necessary, with no request/SQL
   payload logging, and remove it before publishing evidence. Use independent
   retrieval probes for external stores too. Keep registered primary audit
   rows in the primary transaction; the audit adapter covers off-database
   copies and read checks. Adapters should translate expected provider
   failures into `CloseoutError`; do not publish raw adapter diagnostics.
6. Keep only fixed outcome fields from `CloseoutEvidence`, with approved
   operational sign-off in the control plane. Never attach emails, IDs, hashes,
   tokens, row counts that reveal individuals, raw queries, provider payloads,
   or exception traces. Any error means closeout is not verified: preserve
   isolation, investigate in the restricted operations channel, and repeat.
   Deletion steps and adapter operations must be safe to retry.

## Backup expiry and restored copies

- In the restricted backup inventory, record copy reference, custodian, access
  restriction, approved expiry, next verification date, and eventual expiry
  outcome. Allow scoped recovery operators only; no routine analytics, exports
  or service access. Confirm inaccessible/expired copies independently at the
  deadline, including any derived copies; alert Privacy and Cloud Operations on
  overdue or unverifiable entries. `restricted_pending_expiry` is not proof of
  expiry. The verifier returns `expired_or_absent` only after confirming no
  in-scope copies remain. Fail verification for any unrestricted or overdue copy.
- Restore into a quarantined destination without ingress, outbound delivery,
  or background writers. Confirm the original closure marker in the separate
  control plane; if missing or unavailable, keep the restore isolated and
  escalate. Point the operator workflow at the isolated target with
  `restored=True` and rerun the purge and verification against that copy and
  any stores rehydrated with it. Do not create a new marker to bypass this check.
- Only an authorized operator may release a verified restored copy. Require
  `restored_copy_verified=True`, independent read-path and deployment readiness
  checks, and confirmation that the closure marker still blocks participant
  onboarding and delivery. The callable never changes ingress to serving mode.

## Synthetic rehearsal

From `backend/`, with the existing dependencies installed, run:

```sh
python -m api.access.closeout --synthetic
```

This uses in-memory SQLite and synthetic external stores, does not contact a
real provider, and copies the pre-purge rows to an independent database. It
checks that the same saved tracking link works before each purge and no longer
resolves afterward, and verifies that the removed order and its dependent data
are absent. It prints JSON containing only mode, fixed check names, backup
disposition, and restore verification status. A successful local rehearsal is
not managed pilot sign-off.

## Browser-local wishlist

If a pilot build enabled a browser-local wishlist, ask participants to remove
its saved items using the wishlist controls or clear site data for the pilot
origin in their browser settings. Repeat on each browser profile and device
used, and warn that clearing site data also clears other local data for that
origin. Server closeout does not erase anything from participant devices.
