import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { MEDIA_KINDS } from '../../lib/domain';
import { createServiceContext } from '../context.server';
import { deleteMedia, updateMediaMeta, uploadMedia } from '../services/media.service';

export const listMediaFn = createServerFn({ method: 'GET' })
  .validator(z.object({ q: z.string().max(200).optional(), kind: z.enum(MEDIA_KINDS).optional() }))
  .handler(({ data }) => {
    const ctx = createServiceContext();
    return ctx.repo.media.list(ctx.workspace.id, data);
  });

const dimension = (value: FormDataEntryValue | null) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n < 100_000 ? n : null;
};

export const uploadMediaFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error('Expected multipart form data.');
    const file = data.get('file');
    if (!(file instanceof File)) throw new Error('Attach a file.');
    return {
      file,
      title: String(data.get('title') ?? '').slice(0, 160),
      alt: String(data.get('alt') ?? '').slice(0, 300),
      width: dimension(data.get('width')),
      height: dimension(data.get('height')),
    };
  })
  .handler(({ data }) => uploadMedia(createServiceContext(), data));

export const updateMediaFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: z.string().min(1),
      title: z.string().trim().min(1, 'Give the file a title.').max(160),
      alt: z.string().max(300),
    }),
  )
  .handler(({ data }) => updateMediaMeta(createServiceContext(), data.id, data));

export const deleteMediaFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1) }))
  .handler(({ data }) => deleteMedia(createServiceContext(), data.id));
