import type { MediaAssetDto } from '@orven/sdk';
import { useCallback, useState, type SubmitEvent } from 'react';
import { describeError, useApi } from '../../lib/api';
import { mediaScopeChoices, moveItem, type MediaScope } from '../../lib/content';
import { formatBytes } from '../../lib/format';
import { useOrganizations } from '../../lib/organization';
import { useAsync } from '../../lib/use-async';
import { Alert, Button, Dialog, Field, Loading } from '../ui';

interface MediaValue {
  id: string;
  alt?: string;
}

function asMedia(value: unknown): MediaValue[] {
  const items = Array.isArray(value) ? (value as unknown[]) : value === undefined ? [] : [value];
  return items.filter(
    (item): item is MediaValue =>
      item !== null && typeof item === 'object' && typeof (item as MediaValue).id === 'string',
  );
}

export function MediaThumbnail(props: { asset: MediaAssetDto | undefined; label?: string }) {
  const api = useApi();
  const { asset } = props;
  if (!asset) return <span className="media-thumb media-thumb--missing">Missing</span>;
  if (asset.contentType.startsWith('image/')) {
    return (
      <img
        className="media-thumb"
        src={api.resolveUrl(asset.url)}
        alt={props.label ?? asset.alt ?? ''}
        loading="lazy"
      />
    );
  }
  return <span className="media-thumb media-thumb--file">{asset.fileName}</span>;
}

/** Upload form used by the media library page and the picker dialog. */
export function MediaUploadForm(props: {
  organizationId: string;
  onUploaded: (asset: MediaAssetDto) => void;
  /** Fixed target (e.g. the edited entry's scope). Without it the form offers a choice. */
  scope?: MediaScope | undefined;
}) {
  const api = useApi();
  const loadChoices = useCallback(async () => {
    const [brands, locations] = await Promise.all([
      api.brands.list(props.organizationId, { limit: 200 }),
      api.locations.list(props.organizationId, { limit: 200 }),
    ]);
    return mediaScopeChoices(brands.data, locations.data);
  }, [api, props.organizationId]);
  const choices = useAsync(props.scope ? null : loadChoices);
  const [choice, setChoice] = useState('organization');
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [inputKey, setInputKey] = useState(0);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const target = props.scope ??
        choices.data?.find((candidate) => candidate.value === choice)?.scope ?? {
          brandId: null,
          locationId: null,
        };
      const asset = await api.media.upload(props.organizationId, { file, alt, ...target });
      setFile(null);
      setAlt('');
      setInputKey((value) => value + 1);
      props.onUploaded(asset);
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="form media-upload" onSubmit={(event) => void submit(event)}>
      {error !== null && <Alert tone="error">{describeError(error)}</Alert>}
      {/* Mirrors MEDIA_LIMITS in @orven/content; SVG is refused by the server (ADM-06). */}
      <Field label="File" hint="Images (JPEG, PNG, WebP, GIF, AVIF) or PDF, up to 10 MB">
        <input
          key={inputKey}
          className="input input--file"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/avif,application/pdf"
          required
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </Field>
      <Field label="Alternative text" hint="Describe the image for screen readers">
        <input className="input" value={alt} onChange={(event) => setAlt(event.target.value)} />
      </Field>
      {props.scope ? (
        <p className="field__hint">
          {props.scope.locationId
            ? 'Saved to the location of this entry.'
            : props.scope.brandId
              ? 'Saved to the brand of this entry.'
              : 'Saved for the whole organization.'}
        </p>
      ) : (
        <Field label="Belongs to" hint="Who can see and use the file">
          <select
            className="select"
            value={choice}
            onChange={(event) => setChoice(event.target.value)}
          >
            {(choices.data ?? mediaScopeChoices([], [])).map((candidate) => (
              <option key={candidate.value} value={candidate.value}>
                {candidate.label}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Button type="submit" variant="secondary" disabled={!file || busy}>
        {busy ? 'Uploading…' : 'Upload'}
      </Button>
    </form>
  );
}

export function useMediaLibrary(organizationId: string, enabled = true) {
  const api = useApi();
  const load = useCallback(
    async () => (await api.media.list(organizationId, { limit: 200 })).data,
    [api, organizationId],
  );
  return useAsync(enabled ? load : null);
}

/** Media field: shows the selection and opens the library dialog to choose or upload. */
export function MediaPicker(props: {
  label: string;
  organizationId: string;
  /** Scope of the edited entry; uploads from the picker go there. */
  scope?: MediaScope | undefined;
  multiple: boolean;
  maxItems?: number | undefined;
  value: unknown;
  onChange: (value: MediaValue | MediaValue[] | undefined) => void;
  disabled?: boolean;
}) {
  const { can } = useOrganizations();
  const [open, setOpen] = useState(false);
  const disabled = props.disabled === true;
  const selected = asMedia(props.value);
  // Load the library only when something is selected (thumbnails) or the dialog is open.
  const library = useMediaLibrary(props.organizationId, open || selected.length > 0);
  const assets = library.data ?? [];
  const find = (id: string) => assets.find((asset) => asset.id === id);
  const full = props.maxItems !== undefined && selected.length >= props.maxItems;

  const update = (next: MediaValue[]) => {
    if (props.multiple) props.onChange(next.length === 0 ? undefined : next);
    else props.onChange(next[0]);
  };

  const choose = (asset: MediaAssetDto) => {
    if (!props.multiple) {
      update([{ id: asset.id }]);
      setOpen(false);
      return;
    }
    if (selected.some((item) => item.id === asset.id)) {
      update(selected.filter((item) => item.id !== asset.id));
    } else if (!full) {
      update([...selected, { id: asset.id }]);
    }
  };

  return (
    <div className="media-picker">
      {selected.length === 0 ? (
        <p className="muted">No media selected.</p>
      ) : (
        <ul className="media-picker__selection">
          {selected.map((item, index) => {
            const asset = find(item.id);
            const name = asset?.fileName ?? 'Unavailable file';
            return (
              <li key={item.id} className="media-picker__item">
                <MediaThumbnail asset={asset} />
                <span className="media-picker__name">{name}</span>
                {props.multiple && (
                  <>
                    <Button
                      variant="ghost"
                      size="small"
                      aria-label={`Move ${name} up`}
                      disabled={disabled || index === 0}
                      onClick={() => update(moveItem(selected, index, index - 1))}
                    >
                      ↑
                    </Button>
                    <Button
                      variant="ghost"
                      size="small"
                      aria-label={`Move ${name} down`}
                      disabled={disabled || index === selected.length - 1}
                      onClick={() => update(moveItem(selected, index, index + 1))}
                    >
                      ↓
                    </Button>
                  </>
                )}
                <Button
                  variant="ghost"
                  size="small"
                  aria-label={`Remove ${name}`}
                  disabled={props.disabled}
                  onClick={() => update(selected.filter((other) => other.id !== item.id))}
                >
                  ×
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Button
        variant="secondary"
        size="small"
        disabled={props.disabled}
        onClick={() => setOpen(true)}
      >
        {props.multiple ? 'Choose media…' : selected.length > 0 ? 'Replace…' : 'Choose media…'}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Media library: ${props.label}`}
        description={
          props.multiple
            ? 'Select one or more files. Selected files are marked.'
            : 'Select a file to use it.'
        }
        footer={
          props.multiple ? (
            <Button onClick={() => setOpen(false)}>Done ({selected.length} selected)</Button>
          ) : undefined
        }
      >
        {library.error !== undefined && <Alert tone="error">{describeError(library.error)}</Alert>}
        {library.loading && assets.length === 0 ? (
          <Loading />
        ) : assets.length === 0 ? (
          <p className="muted">The media library is empty. Upload a file below.</p>
        ) : (
          <ul className="media-grid media-grid--picker">
            {assets.map((asset) => {
              const isSelected = selected.some((item) => item.id === asset.id);
              return (
                <li key={asset.id}>
                  <button
                    type="button"
                    className={`media-tile${isSelected ? ' media-tile--selected' : ''}`}
                    aria-pressed={props.multiple ? isSelected : undefined}
                    disabled={props.multiple && !isSelected && full}
                    onClick={() => choose(asset)}
                  >
                    <MediaThumbnail asset={asset} label="" />
                    <span className="media-tile__name">
                      {props.multiple ? (isSelected ? 'Selected: ' : 'Select ') : 'Use '}
                      {asset.fileName}
                    </span>
                    <span className="media-tile__meta">{formatBytes(asset.sizeBytes)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {can('media:write') && (
          <section className="dialog__section">
            <h3 className="dialog__subtitle">Upload a new file</h3>
            <MediaUploadForm
              organizationId={props.organizationId}
              scope={props.scope}
              onUploaded={(asset) => {
                library.reload();
                choose(asset);
              }}
            />
          </section>
        )}
      </Dialog>
    </div>
  );
}
