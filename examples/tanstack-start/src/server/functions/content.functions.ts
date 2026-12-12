import { createServerFn } from '@tanstack/react-start';
import { notFound } from '@tanstack/react-router';
import { z } from 'zod';
import {
  bulkContentInputSchema,
  contentListSearchSchema,
  saveContentInputSchema,
  slugSchema,
} from '../../lib/domain';
import { createServiceContext } from '../context.server';
import {
  bulkUpdateContent,
  duplicateContent,
  getContent,
  isSlugAvailable,
  listContent,
  saveContent,
} from '../services/content.service';

export const listContentFn = createServerFn({ method: 'GET' })
  .validator(contentListSearchSchema)
  .handler(({ data }) => listContent(createServiceContext(), data));

export const getContentFn = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.string().min(1) }))
  .handler(({ data }) => {
    const entry = getContent(createServiceContext(), data.id);
    if (!entry) throw notFound();
    return entry;
  });

export const checkSlugFn = createServerFn({ method: 'GET' })
  .validator(z.object({ slug: slugSchema, excludeId: z.string().optional() }))
  .handler(({ data }) => ({
    available: isSlugAvailable(createServiceContext(), data.slug, data.excludeId),
  }));

export const saveContentFn = createServerFn({ method: 'POST' })
  .validator(saveContentInputSchema)
  .handler(({ data }) => saveContent(createServiceContext(), data));

export const bulkContentFn = createServerFn({ method: 'POST' })
  .validator(bulkContentInputSchema)
  .handler(({ data }) => bulkUpdateContent(createServiceContext(), data.ids, data.action));

export const duplicateContentFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1) }))
  .handler(({ data }) => duplicateContent(createServiceContext(), data.id));
