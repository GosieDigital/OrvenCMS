import { useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ArchiveIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  MoreHorizontalIcon,
  PencilIcon,
  SendIcon,
  Trash2Icon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import type { ContentListRow } from '@/lib/types';
import { useBulkContent, useDuplicateContent } from './use-content-mutations';

export function RowActions({ row }: { row: ContentListRow }) {
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const bulk = useBulkContent();
  const duplicate = useDuplicateContent();
  const live = row.status === 'published';

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for “${row.title}”`}>
              <MoreHorizontalIcon />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem render={<Link to="/content/$id" params={{ id: row.id }} />}>
            <PencilIcon />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem render={<Link to="/preview/$id" params={{ id: row.id }} />}>
            <EyeIcon />
            Preview
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() =>
              duplicate.mutate(row.id, {
                onSuccess: (result) =>
                  void navigate({ to: '/content/$id', params: { id: result.id } }),
              })
            }
          >
            <CopyIcon />
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {live ? (
            <DropdownMenuItem onClick={() => bulk.mutate({ ids: [row.id], action: 'unpublish' })}>
              <EyeOffIcon />
              Unpublish
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              disabled={row.wordCount === 0}
              onClick={() => bulk.mutate({ ids: [row.id], action: 'publish' })}
            >
              <SendIcon />
              Publish now
            </DropdownMenuItem>
          )}
          {row.status !== 'archived' ? (
            <DropdownMenuItem onClick={() => bulk.mutate({ ids: [row.id], action: 'archive' })}>
              <ArchiveIcon />
              Archive
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this entry?"
        description={
          <>
            “{row.title}” and its collection placements are removed permanently. This cannot be
            undone.
          </>
        }
        confirmLabel="Delete entry"
        onConfirm={() => bulk.mutateAsync({ ids: [row.id], action: 'delete' })}
      />
    </>
  );
}
