import { useEffect, useState } from 'react';
import { useAsyncQueuer } from '@tanstack/react-pacer';
import { useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { toast } from '@/components/ui/toast';
import { uploadMediaFn } from '@/server/functions/media.functions';
import { ACCEPTED_MEDIA_TYPES, MAX_UPLOAD_BYTES } from '@/lib/domain';
import { qk } from '@/lib/query-keys';

export type UploadState = 'queued' | 'uploading' | 'done' | 'error';

export interface UploadJob {
  id: string;
  file: File;
  state: UploadState;
  error?: string;
}

/** Reads an image's intrinsic size in the browser so the server can store it. */
async function imageSize(file: File): Promise<{ width: number; height: number } | null> {
  if (!file.type.startsWith('image/')) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img.naturalWidth > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Client-side checks mirror the server's, so obvious mistakes fail before any bytes move. */
export function precheck(file: File): string | null {
  if (!(ACCEPTED_MEDIA_TYPES as readonly string[]).includes(file.type)) {
    return 'Use PNG, JPEG, GIF, WebP, SVG or PDF.';
  }
  if (file.size === 0) return 'The file is empty.';
  if (file.size > MAX_UPLOAD_BYTES) return `Larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`;
  return null;
}

/**
 * Uploads run through a Pacer async queue: two at a time, in order, each one a real multipart
 * request to a server function that validates the bytes and writes them to the storage adapter.
 */
export function useUploadQueue(workspaceId: string) {
  const queryClient = useQueryClient();
  const upload = useServerFn(uploadMediaFn);
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const patch = (id: string, next: Partial<UploadJob>) =>
    setJobs((all) => all.map((job) => (job.id === id ? { ...job, ...next } : job)));

  const queuer = useAsyncQueuer(
    async (job: UploadJob) => {
      patch(job.id, { state: 'uploading' });
      const size = await imageSize(job.file);
      const body = new FormData();
      body.set('file', job.file);
      body.set('title', job.file.name.replace(/\.[^.]+$/, ''));
      if (size) {
        body.set('width', String(size.width));
        body.set('height', String(size.height));
      }
      const result = await upload({ data: body });
      if (!result.ok) throw new Error(result.message);
      return result.item;
    },
    {
      concurrency: 2,
      started: true,
      key: 'media-uploads',
      onSuccess: (_item, job) => patch(job.id, { state: 'done' }),
      onError: (error, job) => {
        patch(job.id, { state: 'error', error: error.message });
        toast.error(`${job.file.name} was not uploaded`, { description: error.message });
      },
      onSettled: (_job, instance) => {
        if (instance.store.state.activeItems.length === 0 && instance.store.state.isEmpty) {
          void queryClient.invalidateQueries({ queryKey: qk.media.all(workspaceId) });
          void queryClient.invalidateQueries({ queryKey: qk.notifications(workspaceId) });
        }
      },
    },
    (state) => ({
      isRunning: state.isRunning,
      pending: state.items.length,
      active: state.activeItems.length,
    }),
  );

  // useAsyncQueuer stops its queue on unmount. React's development double-mount runs that
  // cleanup once, so start the queue (again) whenever this component mounts.
  useEffect(() => {
    queuer.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enqueue = (files: FileList | File[]) => {
    const list = Array.from(files);
    const created: UploadJob[] = [];
    for (const file of list) {
      const id = `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 8)}`;
      const problem = precheck(file);
      created.push(
        problem ? { id, file, state: 'error', error: problem } : { id, file, state: 'queued' },
      );
    }
    setJobs((all) => [...created, ...all]);
    for (const job of created) if (job.state === 'queued') queuer.addItem(job);
  };

  const clearFinished = () =>
    setJobs((all) => all.filter((j) => j.state === 'queued' || j.state === 'uploading'));

  return { jobs, enqueue, clearFinished, busy: queuer.state.pending + queuer.state.active > 0 };
}
