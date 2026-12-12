import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { toast } from '@/components/ui/toast';
import { bulkContentFn, duplicateContentFn } from '@/server/functions/content.functions';
import { useWorkspaceId } from '@/hooks/use-workspace';
import { qk } from '@/lib/query-keys';
import type { BulkAction, ContentStatus } from '@/lib/domain';
import type { ContentListResult } from '@/lib/types';

const NEXT_STATUS: Record<Exclude<BulkAction, 'delete'>, ContentStatus> = {
  publish: 'published',
  unpublish: 'draft',
  archive: 'archived',
};

const PAST: Record<BulkAction, string> = {
  publish: 'Published',
  unpublish: 'Unpublished',
  archive: 'Archived',
  delete: 'Deleted',
};

const isListResult = (value: unknown): value is ContentListResult =>
  typeof value === 'object' && value !== null && 'rows' in value && 'total' in value;

/**
 * Bulk status changes and deletes, applied optimistically to every cached list page: rows
 * change (or disappear) at once, roll back if the server refuses, and refetch afterwards so
 * counts and filters are exact.
 */
export function useBulkContent(onDone?: () => void) {
  const ws = useWorkspaceId();
  const queryClient = useQueryClient();
  const bulk = useServerFn(bulkContentFn);

  return useMutation({
    mutationFn: async (input: { ids: string[]; action: BulkAction }) => {
      const result = await bulk({ data: input });
      if (!result.ok) throw new Error(result.message);
      return result;
    },
    onMutate: async ({ ids, action }) => {
      const listKey = [...qk.content.all(ws), 'list'];
      await queryClient.cancelQueries({ queryKey: listKey });
      const snapshot = queryClient.getQueriesData<ContentListResult>({ queryKey: listKey });
      const idSet = new Set(ids);
      queryClient.setQueriesData<ContentListResult>({ queryKey: listKey }, (old) => {
        if (!isListResult(old)) return old;
        if (action === 'delete') {
          const rows = old.rows.filter((row) => !idSet.has(row.id));
          return { ...old, rows, total: old.total - (old.rows.length - rows.length) };
        }
        const status = NEXT_STATUS[action];
        return {
          ...old,
          rows: old.rows.map((row) => (idSet.has(row.id) ? { ...row, status } : row)),
        };
      });
      return { snapshot };
    },
    onError: (error, _input, context) => {
      for (const [key, data] of context?.snapshot ?? ([] as [QueryKey, unknown][])) {
        queryClient.setQueryData(key, data);
      }
      toast.error('The change was not saved', { description: error.message });
    },
    onSuccess: (result, { action }) => {
      toast.success(
        `${PAST[action]} ${result.affected} ${result.affected === 1 ? 'entry' : 'entries'}`,
      );
      onDone?.();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: qk.all(ws) }),
  });
}

export function useDuplicateContent() {
  const ws = useWorkspaceId();
  const queryClient = useQueryClient();
  const duplicate = useServerFn(duplicateContentFn);
  return useMutation({
    mutationFn: async (id: string) => {
      const result = await duplicate({ data: { id } });
      if (!result.ok) throw new Error(result.message);
      return result;
    },
    onSuccess: () => {
      toast.success('Duplicated as a draft');
      return queryClient.invalidateQueries({ queryKey: qk.all(ws) });
    },
    onError: (error) => toast.error('Could not duplicate', { description: error.message }),
  });
}
