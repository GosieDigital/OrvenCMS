import { randomUUID } from 'node:crypto';
import {
  ACCEPTED_MEDIA_TYPES,
  MAX_UPLOAD_BYTES,
  slugify,
  type MediaMimeType,
} from '../../lib/domain';
import type { MediaItem } from '../../lib/types';
import type { ServiceContext } from '../context.server';
import { fail, type ServiceResult } from './errors';

const SIGNATURES: Partial<Record<MediaMimeType, (b: Uint8Array) => boolean>> = {
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/gif': (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46,
  'image/webp': (b) => b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
  'application/pdf': (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46,
  'image/svg+xml': (b) => /<svg[\s>]/i.test(new TextDecoder().decode(b.slice(0, 2048))),
};

export interface UploadInput {
  file: File;
  title: string;
  alt: string;
  width: number | null;
  height: number | null;
}

export async function uploadMedia(
  ctx: ServiceContext,
  input: UploadInput,
): Promise<ServiceResult<{ item: MediaItem }>> {
  const { file } = input;
  const mimeType = file.type as MediaMimeType;
  if (!(ACCEPTED_MEDIA_TYPES as readonly string[]).includes(mimeType)) {
    return fail(
      'validation',
      `${file.name}: ${file.type || 'unknown type'} is not accepted. Use PNG, JPEG, GIF, WebP, SVG or PDF.`,
    );
  }
  if (file.size === 0) return fail('validation', `${file.name} is empty.`);
  if (file.size > MAX_UPLOAD_BYTES) {
    return fail('validation', `${file.name} is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!SIGNATURES[mimeType]?.(bytes)) {
    return fail('validation', `${file.name} does not look like a ${mimeType} file.`);
  }

  const id = `med_${randomUUID()}`;
  const extension = file.name.includes('.')
    ? file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase()
    : '';
  const base = slugify(file.name.replace(/\.[^.]+$/, '')) || 'file';
  const filename = extension ? `${base}.${extension.replace(/[^a-z0-9]/g, '')}` : base;
  const storageKey = `${ctx.workspace.id}/${id}/${filename}`.toLowerCase();
  await ctx.storage.put(storageKey, bytes);

  const now = ctx.now().toISOString();
  ctx.repo.transaction(() => {
    ctx.repo.media.insert({
      id,
      workspaceId: ctx.workspace.id,
      filename,
      title: input.title.trim() || file.name.replace(/\.[^.]+$/, ''),
      alt: input.alt.trim(),
      mimeType,
      sizeBytes: file.size,
      width: input.width,
      height: input.height,
      storageKey,
      uploadedById: ctx.user.id,
      createdAt: now,
    });
    ctx.repo.activity.record({
      workspaceId: ctx.workspace.id,
      actorId: ctx.user.id,
      action: 'uploaded',
      subjectType: 'media',
      subjectId: id,
      subjectLabel: filename,
      createdAt: now,
    });
  });
  const item = ctx.repo.media.get(ctx.workspace.id, id);
  if (!item) throw new Error('Upload vanished after saving.');
  const { storageKey: _key, ...rest } = item;
  return { ok: true, item: rest };
}

export function updateMediaMeta(
  ctx: ServiceContext,
  id: string,
  patch: { title: string; alt: string },
): ServiceResult<object> {
  if (!ctx.repo.media.get(ctx.workspace.id, id))
    return fail('not_found', 'This file no longer exists.');
  ctx.repo.media.update(ctx.workspace.id, id, { title: patch.title.trim(), alt: patch.alt.trim() });
  return { ok: true };
}

export async function deleteMedia(ctx: ServiceContext, id: string): Promise<ServiceResult<object>> {
  const item = ctx.repo.media.get(ctx.workspace.id, id);
  if (!item) return fail('not_found', 'This file no longer exists.');
  const now = ctx.now().toISOString();
  ctx.repo.transaction(() => {
    ctx.repo.media.delete(ctx.workspace.id, id);
    ctx.repo.activity.record({
      workspaceId: ctx.workspace.id,
      actorId: ctx.user.id,
      action: 'deleted',
      subjectType: 'media',
      subjectId: null,
      subjectLabel: item.filename,
      createdAt: now,
    });
  });
  await ctx.storage.delete(item.storageKey);
  return { ok: true };
}
