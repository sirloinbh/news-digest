import { useQueryClient } from '@tanstack/react-query';
import type { MouseEvent } from 'react';

import { toastWithUndo } from '../../components/toasts/toasts';
import { toast } from '../../components/ui/sonner';
import { apiKey, useApiMutation } from '../../lib/query';

export const FEED_PATH = '/api/feed';

/** Changes the read or bookmark flag of a story, refreshes every feed list, and says so when it failed. */
export function useStoryState(id: number, { mayBeGone = false }: { mayBeGone?: boolean } = {}) {
  const client = useQueryClient();
  return useApiMutation<unknown, { read?: boolean; bookmarked?: boolean }>(
    (body) => ({ path: `${FEED_PATH}/${id}/state`, method: 'PUT', body }),
    {
      onSuccess: () => void client.invalidateQueries({ queryKey: apiKey(FEED_PATH) }),
      onError: (error) => {
        // A stored briefing keeps stories that are no longer in the feed: those have no state to change.
        if (mayBeGone && error.status === 404) return;
        toast.error(`Not saved: ${error.message}`);
      },
    },
  );
}

/** Marks the listed stories of a topic as read, and offers to undo it for a few seconds. */
export function useMarkAllRead() {
  const onError = (error: Error) => toast.error(`Not saved: ${error.message}`);
  const invalidate = [apiKey(FEED_PATH)];
  const undo = useApiMutation<{ count: number }, { readAt: string }>(
    (body) => ({ path: `${FEED_PATH}/read-all/undo`, body }),
    { invalidate, onError },
  );
  return useApiMutation<
    { count: number; readAt: string | null },
    { topic: string; loadedAt: string }
  >((body) => ({ path: `${FEED_PATH}/read-all`, body }), {
    invalidate,
    onError,
    onSuccess: ({ count, readAt }) => {
      if (readAt === null) {
        toast('No unread stories');
        return;
      }
      toastWithUndo({
        message: `Marked ${count} ${count === 1 ? 'story' : 'stories'} as read`,
        onUndo: () => undo.mutate({ readAt }),
      });
    },
  });
}

/** The two ways to open a link: click (or Enter) and the middle button. The right button only opens the browser menu. */
export const onOpen = (opened: () => void) => ({
  onClick: opened,
  onAuxClick: (event: MouseEvent) => {
    if (event.button === 1) opened();
  },
});
