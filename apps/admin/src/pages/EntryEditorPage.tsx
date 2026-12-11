import type {
  ContentEntryDto,
  ContentSchemaDto,
  ContentTypeDto,
  FieldDefinitionDto,
  JsonObject,
  OrganizationDto,
} from '@orven/sdk';
import { useCallback, useEffect, useState, type SubmitEvent } from 'react';
import { FieldEditor, FieldsEditor, type EditorContext } from '../components/content/FieldEditor';
import { RequireOrganization, RequirePermission } from '../components/Guards';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Link,
  Loading,
  PageHeader,
  StatusBadge,
  TabPanel,
  Tabs,
} from '../components/ui';
import { describeError, isStaleRevision, problemIssues, useApi, type FieldIssue } from '../lib/api';
import { describeIssuePath, templatesFor } from '../lib/content';
import { useContentSchema } from '../lib/content-data';
import { formatDateTime } from '../lib/format';
import { useOrganizations } from '../lib/organization';
import { navigate } from '../lib/router';
import { useAsync } from '../lib/use-async';

interface Draft {
  title: string;
  slug: string | null;
  template: string | null;
  data: JsonObject;
}

const toDraft = (entry: ContentEntryDto): Draft => ({
  title: entry.title,
  slug: entry.slug,
  template: entry.template,
  data: entry.data,
});

const isSeoField = (field: FieldDefinitionDto) =>
  field.type === 'component' && field.component === 'seo';

type Tab = 'content' | 'seo' | 'versions' | 'json';
type Notice = { tone: 'success' | 'error' | 'info'; text: string } | null;

function VersionList(props: {
  organizationId: string;
  entry: ContentEntryDto;
  dirty: boolean;
  canRestore: boolean;
  onRestored: (entry: ContentEntryDto) => void;
}) {
  const api = useApi();
  const { entry } = props;
  const load = useCallback(
    () => api.content.entries.versions(props.organizationId, entry.id),
    // Reload when a new revision was published.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- publishedRevision is the trigger
    [api, props.organizationId, entry.id, entry.publishedRevision],
  );
  const { data, error, loading } = useAsync(load);
  const [restoreError, setRestoreError] = useState<unknown>(null);

  const restore = async (revision: number) => {
    if (props.dirty && !globalThis.confirm('Restoring replaces your unsaved changes. Continue?')) {
      return;
    }
    setRestoreError(null);
    try {
      props.onRestored(await api.content.entries.restore(props.organizationId, entry.id, revision));
    } catch (caught) {
      setRestoreError(caught);
    }
  };

  if (error !== undefined) return <Alert tone="error">{describeError(error)}</Alert>;
  if (loading && !data) return <Loading />;
  if (!data || data.data.length === 0) {
    return <p className="muted">No published versions yet. Every publish creates one.</p>;
  }
  return (
    <>
      {restoreError !== null && <Alert tone="error">{describeError(restoreError)}</Alert>}
      <p className="muted">
        Restoring copies a published version into the draft. Publish again to make it live.
      </p>
      <table className="table">
        <thead>
          <tr>
            <th>Revision</th>
            <th>Title</th>
            <th>Published</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {data.data.map((version) => (
            <tr key={version.id}>
              <td>
                #{version.revision}
                {version.revision === entry.publishedRevision && (
                  <span className="badge badge--success">Live</span>
                )}
              </td>
              <td>{version.title}</td>
              <td className="muted">{formatDateTime(version.publishedAt)}</td>
              <td>
                <Button
                  variant="secondary"
                  size="small"
                  disabled={!props.canRestore}
                  aria-label={`Restore revision ${String(version.revision)}`}
                  onClick={() => void restore(version.revision)}
                >
                  Restore
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function JsonView(props: {
  data: JsonObject;
  disabled: boolean;
  onApply: (data: JsonObject) => void;
}) {
  const [text, setText] = useState(() => JSON.stringify(props.data, null, 2));
  const [error, setError] = useState<string | null>(null);
  const apply = (event: SubmitEvent) => {
    event.preventDefault();
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setError('The content must be a JSON object.');
        return;
      }
      setError(null);
      props.onApply(parsed as JsonObject);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Invalid JSON');
    }
  };
  return (
    <form className="form" onSubmit={apply}>
      <Alert tone="info">
        For developers: the raw draft data as stored by the server. Prefer the form editor; changes
        here are validated by the server when you save.
      </Alert>
      {error && <Alert tone="error">{error}</Alert>}
      <Field label="Draft data (JSON)">
        <textarea
          className="textarea mono json-editor"
          spellCheck={false}
          value={text}
          disabled={props.disabled}
          onChange={(event) => setText(event.target.value)}
        />
      </Field>
      <div className="form__actions">
        <Button type="submit" variant="secondary" disabled={props.disabled}>
          Apply to form
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setText(JSON.stringify(props.data, null, 2));
            setError(null);
          }}
        >
          Reset
        </Button>
      </div>
    </form>
  );
}

function EntryEditor(props: {
  organization: OrganizationDto;
  schema: ContentSchemaDto;
  contentType: ContentTypeDto;
  initial: ContentEntryDto;
  onReload: () => void;
}) {
  const api = useApi();
  const { canAt } = useOrganizations();
  const { organization, schema, contentType } = props;
  const [entry, setEntry] = useState(props.initial);
  // Permissions at this entry's scope, as reported by the server (ADM-01).
  const can = (permission: string) =>
    canAt(permission, { brandId: entry.brandId, locationId: entry.locationId });
  const [draft, setDraft] = useState<Draft>(() => toDraft(props.initial));
  const [saved, setSaved] = useState<Draft>(() => toDraft(props.initial));
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const [notice, setNotice] = useState<Notice>(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('content');
  const [jsonKey, setJsonKey] = useState(0);
  const [previewLink, setPreviewLink] = useState<string | null>(null);

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const canEdit = can('content:update');
  const canPublish = can('content:publish');
  const templates = templatesFor(schema, contentType);
  const template = schema.templates.find((candidate) => candidate.name === draft.template);
  const seoFields = contentType.fields.filter(isSeoField);
  const mainFields = contentType.fields.filter((field) => !isSeoField(field));

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    globalThis.addEventListener('beforeunload', warn);
    return () => globalThis.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const context: EditorContext = {
    schema,
    organizationId: organization.id,
    can,
    template,
    issues,
    scope: { brandId: entry.brandId, locationId: entry.locationId },
  };

  const accept = (next: ContentEntryDto) => {
    setEntry(next);
    setDraft(toDraft(next));
    setSaved(toDraft(next));
    setJsonKey((value) => value + 1);
  };

  const fail = (error: unknown, action: string) => {
    if (isStaleRevision(error)) {
      setConflict(true);
      setNotice(null);
      return;
    }
    setIssues(problemIssues(error));
    setNotice({
      tone: 'error',
      text: `${action} failed: ${describeError(error).split(' · ')[0] ?? ''}`,
    });
  };

  /** Saves the draft if it has changes; returns the current server entry or null on failure. */
  const save = async (): Promise<ContentEntryDto | null> => {
    if (!dirty) return entry;
    const next = await api.content.entries.update(organization.id, entry.id, {
      revision: entry.revision,
      title: draft.title,
      ...(contentType.kind === 'collection' && { slug: draft.slug }),
      ...(templates.length > 0 && { template: draft.template }),
      data: draft.data,
    });
    accept(next);
    return next;
  };

  const run = async (action: string, task: () => Promise<string | null>) => {
    setBusy(action);
    setNotice(null);
    setIssues([]);
    try {
      const message = await task();
      if (message) setNotice({ tone: 'success', text: message });
    } catch (error) {
      fail(error, action);
    } finally {
      setBusy(null);
    }
  };

  const onSave = () =>
    run('Save', async () => {
      if (!dirty) return 'No changes to save.';
      await save();
      return 'Draft saved.';
    });

  const onPublish = () =>
    run('Publish', async () => {
      const current = await save();
      if (!current) return null;
      accept(
        await api.content.entries.publish(organization.id, current.id, {
          revision: current.revision,
        }),
      );
      return 'Published. The page is now delivered to your website.';
    });

  const onUnpublish = () =>
    run('Unpublish', async () => {
      accept(await api.content.entries.unpublish(organization.id, entry.id));
      return 'Unpublished. The page is no longer delivered; the draft is kept.';
    });

  const onPreview = () => {
    // Open the tab synchronously (popup blockers), then point it at the signed link.
    const preview = globalThis.open('', '_blank');
    if (preview) preview.opener = null;
    void run('Preview', async () => {
      try {
        const current = await save();
        if (!current) return null;
        const token = await api.content.entries.previewToken(organization.id, current.id);
        const url = api.resolveUrl(token.url);
        setPreviewLink(url);
        if (preview) {
          preview.location.href = url;
          return dirty
            ? 'Draft saved and preview opened in a new tab.'
            : 'Preview opened in a new tab.';
        }
        return 'Preview link created (your browser blocked the new tab).';
      } catch (error) {
        preview?.close();
        throw error;
      }
    });
  };

  const onDelete = () => {
    if (
      !globalThis.confirm(`Delete "${entry.title}" and all its versions? This cannot be undone.`)
    ) {
      return;
    }
    void run('Delete', async () => {
      await api.content.entries.delete(organization.id, entry.id);
      navigate(`/content/${contentType.name}`);
      return null;
    });
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: 'content', label: 'Content' },
    ...(seoFields.length > 0 ? [{ id: 'seo' as const, label: 'SEO' }] : []),
    { id: 'versions', label: 'Versions' },
    { id: 'json', label: 'Advanced: JSON' },
  ];
  const editable = canEdit && busy === null && !conflict;
  const updateData = (data: JsonObject) => setDraft((current) => ({ ...current, data }));
  const idPrefix = `entry-${entry.id}`;

  return (
    <>
      <PageHeader
        title={draft.title || 'Untitled'}
        breadcrumb={
          <>
            <Link to="/content">Content</Link> ›{' '}
            <Link to={`/content/${contentType.name}`}>
              {contentType.pluralLabel ?? contentType.label}
            </Link>
          </>
        }
        description={
          <>
            <StatusBadge status={entry.status} changed={entry.hasUnpublishedChanges} />{' '}
            {dirty && <span className="badge badge--warning">Unsaved changes</span>}{' '}
            <span className="muted">
              {entry.locale} · revision {entry.revision}
              {entry.publishedAt ? ` · published ${formatDateTime(entry.publishedAt)}` : ''}
            </span>
          </>
        }
        actions={
          <div className="toolbar" role="toolbar" aria-label="Entry actions">
            <Button
              variant="secondary"
              disabled={!editable || !dirty}
              onClick={() => void onSave()}
            >
              {busy === 'Save' ? 'Saving…' : 'Save draft'}
            </Button>
            {contentType.preview && (
              <Button variant="secondary" disabled={busy !== null || conflict} onClick={onPreview}>
                {busy === 'Preview' ? 'Opening…' : 'Preview'}
              </Button>
            )}
            {entry.status === 'published' && (
              <Button
                variant="secondary"
                disabled={!canPublish || busy !== null || conflict}
                onClick={() => void onUnpublish()}
              >
                Unpublish
              </Button>
            )}
            <Button
              disabled={
                !canPublish ||
                busy !== null ||
                conflict ||
                (entry.status === 'published' && !entry.hasUnpublishedChanges && !dirty)
              }
              onClick={() => void onPublish()}
            >
              {busy === 'Publish' ? 'Publishing…' : 'Publish'}
            </Button>
          </div>
        }
      />

      {conflict && (
        <Alert
          tone="warning"
          title="This entry was changed elsewhere"
          actions={<Button onClick={props.onReload}>Reload latest version</Button>}
        >
          Someone (or another tab) saved a newer revision while you were editing. Your changes were
          not saved. Reload to continue with the latest version – copy anything you want to keep
          first (for example from the Advanced: JSON tab).
        </Alert>
      )}
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {previewLink && notice?.text.startsWith('Preview link') && (
        <p>
          <a href={previewLink} target="_blank" rel="noopener noreferrer">
            Open preview
          </a>
        </p>
      )}
      {issues.length > 0 && (
        <Alert tone="error" title="Please fix the following">
          <ul className="issue-list">
            {issues.map((issue) => (
              <li key={`${issue.path.join('.')}:${issue.message}`}>
                <strong>
                  {describeIssuePath(issue.path, schema, contentType.fields, draft.data)}
                </strong>
                : {issue.message}
              </li>
            ))}
          </ul>
        </Alert>
      )}

      <div className="editor">
        <div className="editor__main">
          <Tabs
            label="Editor sections"
            tabs={tabs}
            selected={tab}
            onSelect={setTab}
            idPrefix={idPrefix}
          />
          {tab === 'content' && (
            <TabPanel idPrefix={idPrefix} id="content">
              <Card>
                <FieldsEditor
                  fields={mainFields}
                  value={draft.data}
                  onChange={updateData}
                  context={context}
                  path={[]}
                  disabled={!editable}
                />
              </Card>
            </TabPanel>
          )}
          {tab === 'seo' && (
            <TabPanel idPrefix={idPrefix} id="seo">
              <Card>
                {seoFields.map((field) => (
                  <FieldEditor
                    key={field.name}
                    field={field}
                    value={draft.data[field.name]}
                    onChange={(value) =>
                      updateData(
                        value === undefined
                          ? Object.fromEntries(
                              Object.entries(draft.data).filter(([key]) => key !== field.name),
                            )
                          : { ...draft.data, [field.name]: value as JsonObject },
                      )
                    }
                    context={context}
                    path={[field.name]}
                    disabled={!editable}
                    expanded
                  />
                ))}
              </Card>
            </TabPanel>
          )}
          {tab === 'versions' && (
            <TabPanel idPrefix={idPrefix} id="versions">
              <Card flush>
                <div className="card__body">
                  <VersionList
                    organizationId={organization.id}
                    entry={entry}
                    dirty={dirty}
                    canRestore={canEdit && !conflict}
                    onRestored={(next) => {
                      accept(next);
                      setNotice({
                        tone: 'success',
                        text: 'Version restored into the draft. Publish to make it live.',
                      });
                    }}
                  />
                </div>
              </Card>
            </TabPanel>
          )}
          {tab === 'json' && (
            <TabPanel idPrefix={idPrefix} id="json">
              <Card>
                <JsonView
                  key={jsonKey}
                  data={draft.data}
                  disabled={!editable}
                  onApply={(data) => {
                    updateData(data);
                    setNotice({ tone: 'info', text: 'JSON applied to the form. Save to keep it.' });
                  }}
                />
              </Card>
            </TabPanel>
          )}
        </div>

        <aside className="editor__side" aria-label="Entry settings">
          <Card title="Entry">
            <div className="form">
              <Field label="Title" required>
                <input
                  className="input"
                  required
                  maxLength={300}
                  value={draft.title}
                  disabled={!editable}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                />
              </Field>
              {contentType.kind === 'collection' && (
                <Field label="Slug" required hint="Changing it changes the public URL">
                  <input
                    className="input mono-input"
                    required
                    value={draft.slug ?? ''}
                    disabled={!editable}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        slug: event.target.value === '' ? null : event.target.value,
                      })
                    }
                  />
                </Field>
              )}
              {templates.length > 0 && (
                <Field label="Template" hint={template?.description}>
                  <select
                    className="select"
                    value={draft.template ?? ''}
                    disabled={!editable}
                    onChange={(event) =>
                      setDraft({ ...draft, template: event.target.value || null })
                    }
                  >
                    {templates.map((candidate) => (
                      <option key={candidate.name} value={candidate.name}>
                        {candidate.label}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <dl className="summary summary--compact">
                <dt>Locale</dt>
                <dd>{entry.locale}</dd>
                <dt>Scope</dt>
                <dd>{entry.locationId ? 'Location' : entry.brandId ? 'Brand' : 'Organization'}</dd>
                <dt>Last saved</dt>
                <dd>{formatDateTime(entry.updatedAt)}</dd>
              </dl>
            </div>
          </Card>
          <Card title="Danger zone">
            <Button
              variant="danger"
              // Deleting a published entry takes it offline: the server also requires
              // content:publish then (ADM-04).
              disabled={
                !can('content:delete') ||
                (entry.publishedRevision !== null && !canPublish) ||
                busy !== null
              }
              onClick={onDelete}
            >
              Delete entry
            </Button>
          </Card>
        </aside>
      </div>
    </>
  );
}

function EntryLoader(props: { organization: OrganizationDto; type: string; entryId: string }) {
  const api = useApi();
  const schema = useContentSchema();
  const load = useCallback(
    () => api.content.entries.get(props.organization.id, props.entryId),
    [api, props.organization.id, props.entryId],
  );
  const { data: entry, error, loading, reload } = useAsync(load);
  const [generation, setGeneration] = useState(0);

  if (schema.error !== undefined) return <Alert tone="error">{describeError(schema.error)}</Alert>;
  if (error !== undefined) return <Alert tone="error">{describeError(error)}</Alert>;
  if (!schema.data || !entry || loading) return <Loading label="Loading entry…" />;
  const contentType = schema.data.contentTypes.find(
    (candidate) => candidate.name === entry.contentType,
  );
  if (!contentType) {
    return (
      <Card>
        <EmptyState title="Unknown content type">
          This entry uses the content type “{entry.contentType}”, which is not registered.
        </EmptyState>
      </Card>
    );
  }
  return (
    <EntryEditor
      key={`${entry.id}:${String(generation)}`}
      organization={props.organization}
      schema={schema.data}
      contentType={contentType}
      initial={entry}
      onReload={() => {
        setGeneration((value) => value + 1);
        reload();
      }}
    />
  );
}

export function EntryEditorPage(props: { params: Record<string, string> }) {
  const { type = '', entryId = '' } = props.params;
  return (
    <RequireOrganization>
      {(organization) => (
        <RequirePermission permission="content:read">
          <EntryLoader organization={organization} type={type} entryId={entryId} />
        </RequirePermission>
      )}
    </RequireOrganization>
  );
}
