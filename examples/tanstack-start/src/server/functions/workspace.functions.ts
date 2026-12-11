import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import {
  ACTIVITY_ACTIONS,
  ACTIVITY_SUBJECTS,
  USER_ROLES,
  collectionInputSchema,
  taxonomyInputSchema,
  workspaceSettingsSchema,
} from '../../lib/domain';
import { createServiceContext } from '../context.server';
import { getDashboard, globalSearch } from '../services/dashboard.service';
import {
  deleteCollection,
  saveCollection,
  setCollectionEntries,
} from '../services/collections.service';
import { deleteTerm, saveTerm } from '../services/taxonomy.service';
import { changeUserRole, inviteUser } from '../services/people.service';
import {
  getNotifications,
  getWorkspaceSettings,
  markNotificationsRead,
  updateWorkspaceSettings,
} from '../services/settings.service';

export const getDashboardFn = createServerFn({ method: 'GET' }).handler(() =>
  getDashboard(createServiceContext()),
);

export const searchFn = createServerFn({ method: 'GET' })
  .validator(z.object({ q: z.string().max(200) }))
  .handler(({ data }) => globalSearch(createServiceContext(), data.q));

/* Collections */

export const listCollectionsFn = createServerFn({ method: 'GET' }).handler(() => {
  const ctx = createServiceContext();
  return ctx.repo.collections.list(ctx.workspace.id);
});

export const getCollectionFn = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.string().min(1) }))
  .handler(({ data }) => {
    const ctx = createServiceContext();
    return ctx.repo.collections.get(ctx.workspace.id, data.id);
  });

export const saveCollectionFn = createServerFn({ method: 'POST' })
  .validator(collectionInputSchema)
  .handler(({ data }) => saveCollection(createServiceContext(), data));

export const deleteCollectionFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1) }))
  .handler(({ data }) => deleteCollection(createServiceContext(), data.id));

export const setCollectionEntriesFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1), entryIds: z.array(z.string()).max(500) }))
  .handler(({ data }) => setCollectionEntries(createServiceContext(), data.id, data.entryIds));

/* Categories and tags */

const kindSchema = z.enum(['category', 'tag']);

export const listTermsFn = createServerFn({ method: 'GET' })
  .validator(z.object({ kind: kindSchema }))
  .handler(({ data }) => {
    const ctx = createServiceContext();
    return (data.kind === 'category' ? ctx.repo.categories : ctx.repo.tags).list(ctx.workspace.id);
  });

export const saveTermFn = createServerFn({ method: 'POST' })
  .validator(z.object({ kind: kindSchema, term: taxonomyInputSchema }))
  .handler(({ data }) => saveTerm(createServiceContext(), data.kind, data.term));

export const deleteTermFn = createServerFn({ method: 'POST' })
  .validator(z.object({ kind: kindSchema, id: z.string().min(1) }))
  .handler(({ data }) => deleteTerm(createServiceContext(), data.kind, data.id));

/* People */

export const listAuthorsFn = createServerFn({ method: 'GET' }).handler(() => {
  const ctx = createServiceContext();
  return ctx.repo.authors.list(ctx.workspace.id);
});

export const listUsersFn = createServerFn({ method: 'GET' }).handler(() =>
  createServiceContext().repo.users.list(),
);

export const inviteUserFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      name: z.string().trim().min(2, 'Use at least 2 characters.').max(80),
      email: z.email('Enter a valid email address.'),
      title: z.string().trim().max(80),
      role: z.enum(USER_ROLES),
    }),
  )
  .handler(({ data }) => inviteUser(createServiceContext(), data));

export const changeRoleFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1), role: z.enum(USER_ROLES) }))
  .handler(({ data }) => changeUserRole(createServiceContext(), data.id, data.role));

/* Activity and notifications */

export const activityPageFn = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      cursor: z.string().nullish(),
      limit: z.number().int().min(10).max(200).default(100),
      actions: z.array(z.enum(ACTIVITY_ACTIONS)).optional(),
      subjectTypes: z.array(z.enum(ACTIVITY_SUBJECTS)).optional(),
      actorId: z.string().optional(),
      q: z.string().max(200).optional(),
    }),
  )
  .handler(({ data }) => {
    const ctx = createServiceContext();
    return ctx.repo.activity.page(ctx.workspace.id, data);
  });

export const getNotificationsFn = createServerFn({ method: 'GET' }).handler(() =>
  getNotifications(createServiceContext()),
);

export const markNotificationsReadFn = createServerFn({ method: 'POST' }).handler(() =>
  markNotificationsRead(createServiceContext()),
);

/* Settings */

export const getSettingsFn = createServerFn({ method: 'GET' }).handler(() =>
  getWorkspaceSettings(createServiceContext()),
);

export const updateSettingsFn = createServerFn({ method: 'POST' })
  .validator(workspaceSettingsSchema)
  .handler(({ data }) => updateWorkspaceSettings(createServiceContext(), data));

export const resetDemoDataFn = createServerFn({ method: 'POST' })
  .validator(z.object({ confirm: z.literal('reset') }))
  .handler(async () => {
    const [{ getDatabase, resolveStorageRoot }, { seedDatabase }] = await Promise.all([
      import('../db/client.server'),
      import('../seed/seed.server'),
    ]);
    const { rm } = await import('node:fs/promises');
    const storageRoot = resolveStorageRoot();
    // Remove uploaded files too, so the library and the database agree after the reset.
    await rm(storageRoot, { recursive: true, force: true });
    return seedDatabase(getDatabase().db, { storageRoot });
  });
