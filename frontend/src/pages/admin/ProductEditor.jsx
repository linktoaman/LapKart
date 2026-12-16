import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  getProduct, getProductEditor, productImagePath, saveProduct, unpublishProduct, uploadImage,
  useAdminAction, useAdminRead,
} from '../../api/admin.js';
import AsyncState, { Button, Field, LiveStatus } from '../../components/AsyncState.jsx';

const maxInteger = 2147483647;
const identity = [
  { name: 'name', label: 'Listing name', limit: 256, required: true },
  { name: 'brand', label: 'Brand', limit: 128 },
  { name: 'model', label: 'Model', limit: 128 },
  { name: 'category', label: 'Category', limit: 128 },
  { name: 'description', label: 'Description', limit: 4000 },
];
const priceAndStock = [
  { name: 'currency', label: 'Currency', hint: 'Three-letter code, such as USD.', required: true },
  { name: 'price_minor', label: 'Price (minor units)', required: true, kind: 'integer',
    hint: 'Use the smallest unit of the currency. For USD, enter 1299 for $12.99.' },
  { name: 'stock', label: 'Stock quantity', required: true, kind: 'integer', max: maxInteger },
];
const specLabels = {
  processor: 'Processor',
  ram_gb: 'RAM (GB)',
  storage_gb: 'Storage (GB)',
  screen_inches: 'Screen size (inches)',
  width_mm: 'Width (mm)',
  depth_mm: 'Depth (mm)',
  thickness_mm: 'Thickness (mm)',
  capabilities: 'Ports and capabilities',
  max_screen_inches: 'Maximum screen size (inches)',
  max_width_mm: 'Maximum width (mm)',
  max_depth_mm: 'Maximum depth (mm)',
  max_thickness_mm: 'Maximum thickness (mm)',
  required_capabilities: 'Required ports and capabilities',
};
const nonPrintable = /[\p{C}\p{Z}]/u;

function printable(value) {
  return !nonPrintable.test(value.replaceAll(' ', ''));
}

function formValue(product, name) {
  const value = product?.[name] ?? product?.specs?.[name];
  if (Array.isArray(value)) {
    return value.join('\n');
  }
  return String(value ?? (name === 'stock' ? 0 : ''));
}

function tokenHint({ max_items: maxItems, limit }) {
  return `Enter up to ${maxItems} labels, one per line, with up to ${limit} printable characters each. Commas stay part of the label.`;
}

function invalidField(field, code) {
  if (code === 'required') return `Enter ${field.label.toLowerCase()}.`;
  if (field.kind === 'tokens') return tokenHint(field);
  if (field.name === 'currency') return 'Enter a three-letter currency code.';
  if (field.kind === 'integer') {
    const { min = 0, max = Number.MAX_SAFE_INTEGER } = field;
    return `Enter a whole number from ${min} to ${max}.`;
  }
  if (field.kind === 'measurement') {
    return `Enter a measurement greater than ${field.min}, or leave it blank.`;
  }
  if (field.kind === 'text') return `Use up to ${field.limit} printable characters.`;
  return `Use at most ${field.limit} characters without null characters.`;
}

function parseField(field, raw) {
  const value = raw.trim();
  const reject = () => ({ error: invalidField(field) });
  if (!value) {
    return field.required ? { error: `Enter ${field.label.toLowerCase()}.` } : { value: null };
  }
  if (field.name === 'currency') {
    return /^[A-Za-z]{3}$/.test(value)
      ? { value: value.toUpperCase() } : reject();
  }
  if (field.kind === 'integer') {
    const { min = 0, max = Number.MAX_SAFE_INTEGER } = field;
    const number = Number(value);
    return /^\d+$/.test(value) && number >= min && number <= max
      ? { value: number } : reject();
  }
  if (field.kind === 'measurement') {
    const number = Number(value);
    const decimal = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
    return decimal.test(value) && number > field.min && Number.isFinite(number)
      ? { value: number } : reject();
  }
  if (field.kind === 'tokens') {
    const tokens = value.split('\n').map((token) => token.trim()).filter(Boolean);
    if (tokens.length > field.max_items
      || tokens.some((token) => Array.from(token).length > field.limit || !printable(token))) {
      return reject();
    }
    return { value: tokens.length ? tokens : null };
  }
  if (Array.from(value).length > field.limit || value.includes('\u0000')
    || (field.kind === 'text' && !printable(value))) {
    return reject();
  }
  return { value };
}

function ProductFields({ fields, valueFor, errors, onChange }) {
  const inputModes = { integer: 'numeric', measurement: 'decimal' };
  return fields.map((field) => (
    <Field key={field.name} name={field.name} label={field.label} hint={field.hint}
      as={field.kind === 'tokens' ? 'textarea' : 'input'}
      inputMode={inputModes[field.kind]}
      value={valueFor(field.name)} error={errors[field.name]} required={field.required}
      onChange={(event) => onChange(field.name, event.target.value)}
    />
  ));
}

function UnpublishDialog({ listing, trigger, onConfirm, dialog }) {
  function cancel(event) {
    event.preventDefault();
    dialog.current.close();
    trigger.current?.focus();
  }

  return (
    <dialog ref={dialog} className="card admin-dialog" aria-labelledby="unpublish-title"
      aria-describedby="unpublish-description" onCancel={cancel}
    >
      <div className="admin-stack">
        <h2 id="unpublish-title">Unpublish {listing.name}?</h2>
        <p id="unpublish-description">
          Shoppers will no longer see this listing. Existing simulated orders and their history
          are preserved.
        </p>
        <div className="admin-actions">
          <Button variant="secondary" onClick={cancel}>
            Cancel
          </Button>
          <Button onClick={onConfirm}>Confirm unpublish</Button>
        </div>
      </div>
    </dialog>
  );
}

function ImageForm({ listing, blocked, pending, feedback, onUpload }) {
  const image = listing.images[0];
  const [altDraft, setAltDraft] = useState(null);
  const alt = altDraft ?? image?.alt ?? '';
  const [error, setError] = useState('');
  const [failedImage, setFailedImage] = useState(null);
  const previewFailed = image && failedImage === image.id;

  function submit(event) {
    event.preventDefault();
    if (blocked) return;
    const { elements } = event.currentTarget;
    const input = elements.namedItem('image');
    const altInput = elements.namedItem('alt');
    const file = input.files[0];
    if (!file?.size) {
      input.focus();
      setError('image');
      return;
    }
    if (!alt.trim() || alt.trim().length > 256 || !printable(alt.trim())) {
      altInput.focus();
      setError('alt');
      return;
    }
    setError('');
    onUpload(file, alt.trim());
  }

  return (
    <form className="card admin-stack" noValidate onSubmit={submit}>
      <h2>Listing image</h2>
      {image && !previewFailed && (
        <img className="admin-image" src={productImagePath(listing.id, image.id)} alt={image.alt}
          onError={() => setFailedImage(image.id)}
        />
      )}
      {previewFailed && <p role="status">The current image could not be displayed.</p>}
      <p className="muted">
        Choose a still product image. The service checks the approved format and upload limits.
        {image && ' Uploading replaces the primary image.'}
      </p>
      <Field type="file" name="image" label="Image file" required disabled={pending}
        error={error === 'image' ? 'Choose a nonempty image file.' : undefined}
        onChange={() => setError('')}
      />
      <Field name="alt" label="Image alternative text" required value={alt} disabled={pending}
        hint="Describe what the image shows in 256 characters or fewer."
        error={error === 'alt' ? 'Enter 1 to 256 printable characters.' : undefined}
        onChange={(event) => { setAltDraft(event.target.value); setError(''); }}
      />
      {feedback?.error && <p className="field-error" role="alert">{feedback.error}</p>}
      {feedback?.success && <LiveStatus tone="success">{feedback.success}</LiveStatus>}
      <Button type="submit" disabled={blocked}>{image ? 'Replace image' : 'Upload image'}</Button>
    </form>
  );
}

function ListingForm({ initialListing, specFieldsByType, type, created }) {
  const [listing, setListing] = useState(initialListing);
  const [draft, setDraft] = useState({});
  const [publish, setPublish] = useState(false);
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState(created ? 'Listing created.' : '');
  const [failure, setFailure] = useState('');
  const [imageFeedback, setImageFeedback] = useState(null);
  const [uploadCount, setUploadCount] = useState(0);
  const [conflict, setConflict] = useState(null);
  const [focusTarget, setFocusTarget] = useState(null);
  const { pending, run } = useAdminAction();
  const dialog = useRef(null);
  const unpublishButton = useRef(null);
  const form = useRef(null);
  const failureMessage = useRef(null);
  const conflictHeading = useRef(null);
  const navigate = useNavigate();
  const kind = listing?.type ?? type;
  const specFields = specFieldsByType[kind].map((field) => ({
    ...field,
    label: specLabels[field.name] ?? field.name.replaceAll('_', ' '),
    hint: field.kind === 'tokens' ? tokenHint(field) : undefined,
  }));
  const fields = [...identity, ...specFields, ...priceAndStock];
  const blocked = pending || Boolean(conflict);

  useEffect(() => {
    if (pending || !focusTarget) return;
    if (focusTarget.field) {
      form.current?.elements.namedItem(focusTarget.field)?.focus();
    } else if (focusTarget.conflict) {
      conflictHeading.current?.focus();
    } else {
      failureMessage.current?.focus();
    }
  }, [pending, focusTarget]);

  function valueFor(name) {
    return draft[name] ?? formValue(listing, name);
  }

  function edit(name, value) {
    setDraft((previous) => ({ ...previous, [name]: value }));
    setErrors((previous) => ({ ...previous, [name]: undefined }));
  }

  function begin(action, success, onError) {
    setFailure('');
    setImageFeedback(null);
    setNotice('');
    setFocusTarget(null);
    run(action, success, (error) => {
      if (listing && error.status === 409) {
        setConflict({});
        setFocusTarget({ conflict: true });
      } else if (error.code === 'invalid_origin') {
        setFailure('Open the retailer tools directly on this site to update the listing.');
        setFocusTarget({});
      } else {
        onError(error);
      }
    });
  }

  function save(event) {
    event.preventDefault();
    if (blocked) return;
    const { elements } = event.currentTarget;
    const issues = {};
    const payload = listing
      ? { expected_version: listing.version }
      : { type: kind, published: publish };
    const specs = {};
    fields.forEach((field) => {
      const { name } = field;
      if (listing && valueFor(name) === formValue(listing, name)) {
        return;
      }
      const result = parseField(field, valueFor(name));
      if (result.error) {
        issues[name] = result.error;
      } else if (specFields.includes(field)) {
        specs[name] = result.value;
      } else {
        payload[name] = result.value;
      }
    });
    setErrors(issues);
    const firstInvalid = Object.keys(issues)[0];
    if (firstInvalid) {
      elements.namedItem(firstInvalid)?.focus();
      return;
    }
    if (Object.keys(specs).length) {
      payload.specs = specs;
    }
    if (listing && !listing.published && publish) {
      payload.published = true;
    }
    if (listing && Object.keys(payload).length === 1) {
      setFailure('');
      setNotice('No changes to save.');
      return;
    }
    begin((signal) => saveProduct(listing?.id, payload, signal), (saved) => {
      if (!listing) {
        navigate(`/admin/products/${encodeURIComponent(saved.id)}`, {
          replace: true, state: { created: true },
        });
        return;
      }
      setListing(saved);
      setDraft({});
      setPublish(false);
      setNotice('Listing saved.');
    }, (error) => {
      const rejected = {};
      if (error.status === 422 && error.fields) {
        fields.forEach((field) => {
          const path = specFields.includes(field) ? `specs.${field.name}` : field.name;
          const code = error.fields[path];
          if (typeof code === 'string') {
            rejected[field.name] = invalidField(field, code);
          }
        });
      }
      const [firstRejected] = Object.keys(rejected);
      if (firstRejected) {
        setErrors(rejected);
        setFocusTarget({ field: firstRejected });
      } else {
        setFailure('Could not save the listing. Review the listing and try again.');
        setFocusTarget({});
      }
    });
  }

  function unpublish() {
    dialog.current.close();
    form.current?.focus();
    begin((signal) => unpublishProduct(listing, signal), (saved) => {
      setListing(saved);
      setNotice('Listing unpublished. Simulated order history was preserved.');
      form.current?.focus();
    }, () => {
      setFailure('Could not unpublish the listing. Try again.');
      setFocusTarget({});
    });
  }

  function upload(file, alt) {
    begin((signal) => uploadImage(listing, file, alt, signal), (saved) => {
      setListing(saved);
      setImageFeedback({ success: 'Listing image saved.' });
      setUploadCount((previous) => previous + 1);
    }, (error) => {
      let message = 'Could not upload the image. Try again.';
      if (error.code === 'image_too_large') {
        message = 'This image exceeds the approved limits. Try a smaller image.';
      } else if (error.status === 422) {
        message = 'The image was rejected. Check the file and alternative text.';
      } else if (error.status === 503) {
        message = 'Image uploads are unavailable. Ask the pilot administrator or try again later.';
      }
      setImageFeedback({ error: message });
    });
  }

  function fetchLatest() {
    setFocusTarget(null);
    run((signal) => getProduct(listing.id, { signal }), (latest) => {
      setConflict(latest ? { latest } : { error: 'The listing is no longer available.' });
    }, () => setConflict({ error: 'Could not load the latest listing. Try again.' }));
  }

  function acceptLatest() {
    const { latest } = conflict;
    if (latest.type !== listing.type) {
      setDraft({});
      setPublish(false);
      setErrors({});
    } else {
      setDraft(Object.fromEntries(Object.entries(draft).filter(([name, value]) => (
        value !== formValue(listing, name)
      ))));
    }
    setListing(latest);
    setConflict(null);
    setNotice('Latest listing loaded. Review the form before saving.');
    form.current?.focus();
  }

  const latest = conflict?.latest;
  const changedFields = latest
    ? fields.filter(({ name }) => formValue(latest, name) !== formValue(listing, name)) : [];

  return (
    <>
      {notice && <LiveStatus tone="success">{notice}</LiveStatus>}
      {failure && <p role="alert" className="field-error" ref={failureMessage} tabIndex={-1}>{failure}</p>}
      {pending && <LiveStatus>Working on the listing…</LiveStatus>}
      {conflict && (
        <section className="card admin-stack" aria-labelledby="listing-conflict">
          <h2 id="listing-conflict" ref={conflictHeading} tabIndex={-1}>Listing changed</h2>
          <p role="alert">Your draft is still here. Refresh and review before trying again.</p>
          {conflict.error && <p role="alert">{conflict.error}</p>}
          {latest ? (
            <>
              <p>Current listing: {latest.type}, {latest.published ? 'published' : 'unpublished'},
                {' '}{latest.stock} in stock, {latest.images.length} attached images.</p>
              {latest.images[0]?.id !== listing.images[0]?.id && (
                <p>The primary image changed. Review it before uploading a replacement.</p>
              )}
              {changedFields.length > 0 && (
                <ul>
                  {changedFields.map(({ name, label }) => (
                    <li key={name}>{label}: {formValue(latest, name) || 'Unknown'}</li>
                  ))}
                </ul>
              )}
              <Button variant="secondary" onClick={acceptLatest}>
                {latest.type === listing.type ? 'Use latest version and keep my edits' : 'Use latest version and discard edits'}
              </Button>
            </>
          ) : <Button variant="secondary" disabled={pending} onClick={fetchLatest}>Refresh listing</Button>}
        </section>
      )}
      <form className="card admin-stack" onSubmit={save} noValidate ref={form} tabIndex={-1}>
        <fieldset className="admin-stack" disabled={pending}>
          <legend>Identity and category</legend>
          <p>Product type: {kind}</p>
          <ProductFields fields={identity} valueFor={valueFor} errors={errors} onChange={edit} />
        </fieldset>
        <fieldset className="admin-stack" disabled={pending}>
          <legend>{kind === 'laptop' ? 'Laptop specifications and fit' : 'Accessory fit and requirements'}</legend>
          <p className="muted">Leave unknown specifications blank. Do not infer compatibility from missing specifications.</p>
          <ProductFields fields={specFields} valueFor={valueFor} errors={errors} onChange={edit} />
        </fieldset>
        <fieldset className="admin-stack" disabled={pending}>
          <legend>Price and stock</legend>
          <ProductFields fields={priceAndStock} valueFor={valueFor} errors={errors} onChange={edit} />
        </fieldset>
        {!listing?.published && (
          <label className="admin-check">
            <input type="checkbox" checked={publish} disabled={pending}
              onChange={(event) => setPublish(event.target.checked)} />
            Publish to the pilot catalog
          </label>
        )}
        <div className="admin-actions">
          <Button type="submit" disabled={blocked}>{listing ? 'Save changes' : 'Create listing'}</Button>
          {listing?.published && (
            <Button ref={unpublishButton} variant="secondary" disabled={blocked}
              onClick={() => dialog.current.showModal()}
            >
              Unpublish
            </Button>
          )}
        </div>
      </form>
      {listing ? (
        <ImageForm key={uploadCount} listing={listing} blocked={blocked}
          pending={pending} feedback={imageFeedback} onUpload={upload}
        />
      ) : (
        <section className="card admin-stack">
          <h2>Listing image</h2>
          <p>Save the listing first to upload an image.</p>
        </section>
      )}
      {listing?.published && (
        <UnpublishDialog listing={listing} dialog={dialog} trigger={unpublishButton}
          onConfirm={unpublish}
        />
      )}
    </>
  );
}

function EditorContent({ id, type, created }) {
  const { data, state, retry } = useAdminRead(getProductEditor, id);
  if (state === 'success') {
    return <ListingForm initialListing={data.listing} specFieldsByType={data.specFields}
      type={type} created={created}
    />;
  }
  return <AsyncState state={state === 'missing' ? 'empty' : state} onRetry={retry}
    loadingMessage="Loading listing…" emptyMessage="This listing is unavailable."
    errorMessage="Could not load the listing."
  />;
}

export default function ProductEditor() {
  const { id } = useParams();
  const { search, state } = useLocation();
  const type = new URLSearchParams(search).get('type') === 'accessory' ? 'accessory' : 'laptop';
  return (
    <div className="admin-stack admin-editor">
      <Link className="admin-back" to="/admin">Back to dashboard</Link>
      <section className="intro" aria-labelledby="page-title">
        <p className="eyebrow">Pilot catalog and stock</p>
        <h1 id="page-title" tabIndex={-1}>{id ? 'Edit listing' : `Add ${type}`}</h1>
      </section>
      <EditorContent key={id ? `edit:${id}` : `new:${type}`} id={id ?? null} type={type}
        created={state?.created}
      />
    </div>
  );
}
