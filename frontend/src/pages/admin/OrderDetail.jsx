import { useRef, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import { getOrder, updateOrder, useAdminAction, useAdminRead } from '../../api/admin.js';
import AsyncState, { Button, LiveStatus } from '../../components/AsyncState.jsx';
import OrderReceipt from '../../components/OrderReceipt.jsx';

const nextStatus = { Placed: 'Packed', Packed: 'Shipped', Shipped: 'Delivered' };
const statuses = [...Object.keys(nextStatus), 'Delivered'];
const reasons = [
  'Corrected a simulated scan',
  'Reversed a premature update',
  'Reconciled a missed status update',
];

function CorrectionField({ name, label, value, options, placeholder, error, onChange }) {
  const id = `correction-${name}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select name={name} id={id} required value={value} onChange={onChange}
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => <option key={option}>{option}</option>)}
      </select>
      {error && <p id={`${id}-error`} className="field-error" role="alert">{error}</p>}
    </div>
  );
}

function CorrectionHistory({ history }) {
  return (
    <section className="card admin-stack" aria-labelledby="correction-history-title">
      <h2 id="correction-history-title">Recorded corrections</h2>
      {history.length ? (
        <ul className="admin-list" role="list">
          {history.map((entry) => (
            <li key={entry.id}>
              <div>
                <strong>{entry.old_status} → {entry.new_status}</strong>
                <p>{entry.reason}</p>
                <p className="muted">
                  {entry.actor} · <time dateTime={entry.occurred_at}>
                    {new Date(entry.occurred_at).toLocaleString()}
                  </time>
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : <p>No corrections recorded.</p>}
    </section>
  );
}

function OrderControls({ initialOrder, csrfToken }) {
  const [order, setOrder] = useState(initialOrder);
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [conflict, setConflict] = useState(null);
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const statusHeading = useRef(null);
  const { pending, run } = useAdminAction();
  const next = nextStatus[order.status];
  const blocked = pending || Boolean(conflict);
  const targets = statuses.filter((status) => status !== order.status);
  if (target === order.status) {
    targets.push(target);
  }

  function update(values) {
    setFailure('');
    setNotice('');
    run((signal) => updateOrder(order, values, csrfToken, signal), (saved) => {
      setOrder(saved);
      if (values.mode === 'correction') {
        setTarget('');
        setReason('');
      }
      setNotice(values.mode === 'correction' ? 'Correction recorded.' : 'Simulated status updated.');
      statusHeading.current?.focus();
    }, (error) => {
      if (error.status === 409) {
        setConflict({});
        return;
      }
      setFailure('Could not update the simulated status. Review the selection and try again.');
    });
  }

  function correct(event) {
    event.preventDefault();
    if (blocked) return;
    const { elements } = event.currentTarget;
    const issues = {};
    if (!statuses.includes(target) || target === order.status) {
      issues.target = 'Choose a status different from the current status.';
    }
    if (!reasons.includes(reason)) {
      issues.reason = 'Choose an operational reason for this correction.';
    }
    setErrors(issues);
    const firstInvalid = Object.keys(issues)[0];
    if (firstInvalid) {
      elements.namedItem(firstInvalid)?.focus();
      return;
    }
    update({ target_status: target, mode: 'correction', reason });
  }

  function refresh() {
    run((signal) => getOrder(order.id, { signal }), (latest) => {
      setConflict({ latest });
    }, () => setConflict({ error: 'Could not refresh the order. Try again.' }));
  }

  function acceptLatest() {
    const { latest } = conflict;
    setOrder(latest);
    setConflict(null);
    setErrors(target === latest.status
      ? { target: 'Your selected status is now current. Choose a different status.' } : {});
    setNotice('Latest status loaded. Review your correction before submitting.');
    statusHeading.current?.focus();
  }

  return (
    <>
      <section className="card admin-stack" aria-labelledby="current-status-title">
        <h2 id="current-status-title" tabIndex={-1} ref={statusHeading}>Current status: {order.status}</h2>
        {pending && <LiveStatus>Working on the simulated order…</LiveStatus>}
        {notice && <LiveStatus tone="success">{notice}</LiveStatus>}
        {failure && <p className="field-error" role="alert">{failure}</p>}
        {conflict && (
          <div className="admin-stack admin-review">
            <p role="alert">The status changed. Your correction draft is kept. Refresh and review before updating.</p>
            {conflict.error && <p role="alert">{conflict.error}</p>}
            {conflict.latest ? (
              <>
                <p>Latest status: <strong>{conflict.latest.status}</strong> (revision {conflict.latest.status_version}).</p>
                <Button variant="secondary" onClick={acceptLatest}>I have reviewed the latest status</Button>
              </>
            ) : <Button variant="secondary" disabled={pending} onClick={refresh}>Refresh order</Button>}
          </div>
        )}
        {next ? (
          <Button disabled={blocked} onClick={() => update({ target_status: next, mode: 'advance' })}>
            Mark as {next}
          </Button>
        ) : <p>Delivered is the final simulated status. No further forward steps are available.</p>}
      </section>
      <form className="card admin-stack" onSubmit={correct} noValidate aria-labelledby="correct-title">
        <h2 id="correct-title">Correct simulated status</h2>
        <p className="muted">Choose the correct status and record why it needs to change.</p>
        <fieldset className="admin-stack admin-control-fields" disabled={pending} aria-label="Correction details">
          <CorrectionField name="target" label="Target status" value={target} options={targets}
            placeholder="Choose a status" error={errors.target}
            onChange={(event) => { setTarget(event.target.value); setErrors({ ...errors, target: undefined }); }}
          />
          <CorrectionField name="reason" label="Correction reason" value={reason} options={reasons}
            placeholder="Choose a reason" error={errors.reason}
            onChange={(event) => { setReason(event.target.value); setErrors({ ...errors, reason: undefined }); }}
          />
        </fieldset>
        <Button type="submit" disabled={blocked}>Record correction</Button>
      </form>
      <CorrectionHistory history={order.correction_history} />
      <OrderReceipt order={order} />
    </>
  );
}

function OrderContent({ id, csrfToken }) {
  const { data, state, retry } = useAdminRead(getOrder, id);
  if (state === 'success') {
    return <OrderControls initialOrder={data} csrfToken={csrfToken} />;
  }
  return <AsyncState state={state === 'missing' ? 'empty' : state} onRetry={retry}
    loadingMessage="Loading simulated order…" emptyMessage="This simulated order is unavailable."
    errorMessage="Could not load the simulated order."
  />;
}

export default function OrderDetail() {
  const { id } = useParams();
  const { csrfToken } = useOutletContext();
  return (
    <div className="admin-stack admin-editor">
      <Link className="admin-back" to="/admin">Back to dashboard</Link>
      <section className="intro" aria-labelledby="page-title">
        <p className="eyebrow">Staff order controls</p>
        <h1 id="page-title" tabIndex={-1}>Simulated order {id}</h1>
        <p>No payment or shipment takes place.</p>
      </section>
      <OrderContent key={id} id={id} csrfToken={csrfToken} />
    </div>
  );
}
