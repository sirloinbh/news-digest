import { useQueryClient } from '@tanstack/react-query';
import type { MouseEvent } from 'react';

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

/** The two ways to open a link: click (or Enter) and the middle button. The right button only opens the browser menu. */
export const onOpen = (opened: () => void) => ({
  onClick: opened,
  onAuxClick: (event: MouseEvent) => {
    if (event.button === 1) opened();
  },
});
