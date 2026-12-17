# Pilot selective recovery — restricted Cloud Operations runbook

Use this procedure to reverse specific disruptive public retailer edits, not to
roll back a deployment or rewind PostgreSQL. Public writes are anonymous;
neither `/admin` nor a same-origin check grants recovery privileges. Read audit
and perform corrections only through approved, restricted operational access
to PostgreSQL and private media. Do not expose a recovery or audit API or use
the public retailer tools to apply recovery corrections.

## Approval and triage

1. Before rehearsal, resolve OQ-010 and ARC-OQ-011 jointly: record the named
   Pilot Lead, Cloud Operations operator, recovery approver, verifier and
   decision owner for disrupted evaluations, with handoff contacts. Confirm
   the staging infrastructure and object limits (ARC-OQ-002), approved media,
   audit and evidence retention/purge policy (ARC-OQ-006), and public traffic
   controls (ARC-OQ-010). Do not assume open decisions are approvals.
2. The Pilot Lead pauses affected evaluation tasks, reports the time window,
   symptoms and affected tasks to Cloud Operations, and opens a restricted
   incident record. If disruption continues or cannot be bounded, escalate
   through the approved response route before reopening evaluation. Do not
   add a participant sign-in gate or identify actors from anonymous writes.
3. Cloud Operations scopes the incident using restricted `admin_audit` events
   (resource, action, time, before/after values), current state, committed
   purchase lines and approved merchandising/adjustment records. For products,
   compare versions and account for gaps from checkout; for orders, inspect
   the status event chain as well as the current status/revision. Do not infer
   legitimacy from an anonymous event, timestamp or matching value alone.
   Record the proposed field-level corrections, corroborating evidence and
   expected versions for approval before writing. Keep order data, private
   links, object keys and detailed audit out of shared tickets and telemetry.

## Apply only approved corrections

- **Listings and media.** Compare each affected field and ordered image
  association against the incident event and intervening valid writes. Keep
  valid changes, even on the same listing; if a later valid write touched the
  same field, do not blindly restore the earlier value. Audit contains selected
  values and image IDs, not every text value or deleted image row. Obtain
  missing values from approved catalog inputs or restricted recovery evidence.
  Restore only verified image associations (ID, alt text, type, position and
  private object key) whose retained bytes are present and valid; confirm
  app-mediated serving without making storage public. Replacement may remove
  the association row while leaving its bytes. Keep required objects and
  association evidence only as approved under ARC-OQ-006; coordinate orphan
  cleanup with the recovery window and do not bypass purge obligations.
- **Stock.** Start from a verified pre-incident balance, subtract quantities
  from valid committed purchase lines, and apply independently confirmed
  valid adjustments in order. Exclude disruptive edits, not valid orders.
  Cross-check against current stock and the audit/version chain. A later
  absolute stock write is not necessarily a relative adjustment: verify its
  intended meaning with Merchandising rather than treating every before/after
  difference as a delta. Stop on incomplete evidence, count discrepancies or
  a negative result. Never copy the historical stock value back.
- **Concurrency.** In a short PostgreSQL transaction take the same product
  row locks as checkout (`FOR UPDATE`, ascending product ID for multiple
  rows), then re-read the relevant current state, committed purchases and
  adjustment events. Require the reviewed product version to match and bump
  it on success. Apply the checked stock correction to the locked current
  balance, update only approved listing fields/associations and write the
  offline audit with before/after values and incident reason in the same
  transaction. On a concurrent checkout, version conflict, changed evidence
  or failed audit, roll back and recompute/review before retrying; never reuse
  a stale proposed quantity. Use existing catalog validation and maintain
  derived fields if an approved correction affects them.
- **Status.** Lock the affected order and recheck its current status and
  revision from the status audit history. Preserve intervening valid status
  changes; when approved, change only the affected status and append an
  `offline` `correction` event with operator reference, before/after statuses
  and a non-sensitive incident reason in the same transaction. Do not delete,
  recreate or edit valid orders, line snapshots, totals, delivery details,
  tracking verifiers or placement replay records. Verify the original private
  link still opens the unchanged receipt with the corrected status.

## Managed staging rehearsal and return to evaluation

Use the release candidate, isolated managed PostgreSQL, approved private
storage and synthetic data only. Keep a restricted fixture manifest with the
reviewed listing and media association, opening balance, version and intended
adjustments. Run and record this sequence:

1. Start with a published listing at stock **10** and one approved image.
   As an anonymous retailer, change its price, set stock to **20** and replace
   the image. Preserve the original image bytes and association evidence.
2. Place a valid anonymous checkout for **2** units. Save the confirmation,
   private link and tracked receipt in restricted staging evidence. As an
   anonymous retailer, advance the order from `Placed` to `Packed` as the
   disruptive status edit. Make a separately documented legitimate **+3**
   restock (stock **21** after checkout), and a valid listing change such as a
   name edit. Record their intended effects independently of public audit.
3. First attempt a correction using a pre-checkout product version and verify
   it is rejected without writes or an audit correction. For PostgreSQL lock
   evidence, coordinate a checkout in a separate connection holding the same
   product lock while recovery attempts to acquire it. After it commits,
   ensure recovery detects the changed version and replans. Use the two-unit
   checkout above for this race or an isolated repeat to keep the expected
   stock arithmetic unambiguous. Apply the approved offline correction.
4. Verify price and original image are restored, the valid name is retained,
   and stock is **11** (`10 - 2 + 3`, not `10`). Check that the order remains
   committed once, the same private link returns the same immutable receipt
   with status `Placed`, and tracking without the link credential fails.
   Verify both correction audits and their reasons. Record candidate, fixture
   version, expected/observed outcomes and verifier sign-off without recording
   credentials in the release evidence. The local synthetic regression in
   `backend/tests/test_admin_mutations.py` is not managed staging evidence.
5. Before evaluation or a rerun, have Merchandising and the Pilot Lead verify
   the reviewed task catalog, app-served media, prices and reconciled stock.
   If recovery is incomplete or evidence conflicts, keep affected tasks paused
   and escalate to the recovery approver. Under ARC-OQ-011, the named decision
   owner records whether disrupted sessions are rerun or excluded, the reason
   and how the approved evaluation counts change. Store any session handling
   in the restricted evaluator store, not in LapKart; avoid double counting.

Watch aggregate public mutation counts/rates by route template or operation
and outcome, using the approved alert thresholds and Operations routing. Do
not export row-level audit or collect participant-level telemetry, identifiers,
payloads, raw paths, correction reasons or tracking credentials. This is
operational monitoring, not a decision on optional analytics.
