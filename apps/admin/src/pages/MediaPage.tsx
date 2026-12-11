import type { MediaAssetDto, OrganizationDto } from '@orven/sdk';
import { useState, type SubmitEvent } from 'react';
import {
  MediaThumbnail,
  MediaUploadForm,
  useMediaLibrary,
} from '../components/content/MediaPicker';
import { RequireOrganization, RequirePermission } from '../components/Guards';
import { Alert, Button, Card, EmptyState, Loading, PageHeader } from '../components/ui';
import { describeError, useApi } from '../lib/api';
import { mediaScopeLabel } from '../lib/content';
import { formatBytes, formatDate } from '../lib/format';
import { useOrganizations } from '../lib/organization';

function MediaItem(props: {
  organizationId: string;
  asset: MediaAssetDto;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const api = useApi();
  const { asset } = props;
  const [alt, setAlt] = useState(asset.alt ?? '');
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const altId = `alt-${asset.id}`;

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    setError(null);
    setSaved(false);
    try {
      await api.media.update(props.organizationId, asset.id, {
        alt: alt.trim() === '' ? null : alt.trim(),
      });
      setSaved(true);
    } catch (caught) {
      setError(caught);
    }
  };

  const remove = async () => {
    if (
      !globalThis.confirm(
        `Delete "${asset.fileName}"? Content that uses it will no longer show it.`,
      )
    ) {
      return;
    }
    try {
      await api.media.delete(props.organizationId, asset.id);
      props.onChanged();
    } catch (caught) {
      setError(caught);
    }
  };

  return (
    <li className="media-card">
      <MediaThumbnail asset={asset} />
      <div className="media-card__body">
        <strong className="media-card__name">{asset.fileName}</strong>
        <span className="muted">
          {mediaScopeLabel(asset)} · {formatBytes(asset.sizeBytes)} · {formatDate(asset.createdAt)}
        </span>
        {error !== null && <Alert tone="error">{describeError(error)}</Alert>}
        <form className="media-card__form" onSubmit={(event) => void save(event)}>
          <label className="field" htmlFor={altId}>
            <span className="field__label">Alternative text for {asset.fileName}</span>
          </label>
          <input
            id={altId}
            className="input"
            value={alt}
            maxLength={300}
            disabled={!props.canWrite}
            onChange={(event) => {
              setAlt(event.target.value);
              setSaved(false);
            }}
          />
          <div className="form__actions">
            <Button type="submit" variant="secondary" size="small" disabled={!props.canWrite}>
              {saved ? 'Saved' : 'Save alt text'}
            </Button>
            <Button
              variant="ghost"
              size="small"
              disabled={!props.canWrite}
              aria-label={`Delete ${asset.fileName}`}
              onClick={() => void remove()}
            >
              Delete
            </Button>
          </div>
        </form>
      </div>
    </li>
  );
}

function MediaView(props: { organization: OrganizationDto }) {
  const { can, canAt } = useOrganizations();
  const library = useMediaLibrary(props.organization.id);
  const canWrite = can('media:write');
  const assets = library.data ?? [];
  return (
    <div className="grid grid--two">
      <Card title={`Library (${String(assets.length)})`}>
        {library.error !== undefined && <Alert tone="error">{describeError(library.error)}</Alert>}
        {library.loading && assets.length === 0 ? (
          <Loading />
        ) : assets.length === 0 ? (
          <EmptyState title="No media yet">Upload images to use them in your pages.</EmptyState>
        ) : (
          <ul className="media-grid">
            {assets.map((asset) => (
              <MediaItem
                key={asset.id}
                organizationId={props.organization.id}
                asset={asset}
                canWrite={canAt('media:write', asset)}
                onChanged={library.reload}
              />
            ))}
          </ul>
        )}
      </Card>
      <Card title="Upload">
        {canWrite ? (
          <MediaUploadForm organizationId={props.organization.id} onUploaded={library.reload} />
        ) : (
          <p className="muted">Your role cannot upload media.</p>
        )}
      </Card>
    </div>
  );
}

export function MediaPage() {
  return (
    <>
      <PageHeader
        title="Media"
        description="Images and documents for your pages. Add alternative text for accessibility."
      />
      <RequireOrganization>
        {(organization) => (
          <RequirePermission permission="media:read">
            <MediaView organization={organization} />
          </RequirePermission>
        )}
      </RequireOrganization>
    </>
  );
}
