import type { ComponentProps, ReactNode } from 'react';

import { ListItem } from '../list/list';

/**
 * A list row with a text column, and badges and buttons beside it. On a phone the text takes the full width and the
 * rest wraps below it, so a long badge or button never squeezes the title.
 */
export function RecordRow({
  aside,
  children,
  ...props
}: Omit<ComponentProps<typeof ListItem>, 'className'> & { aside?: ReactNode }) {
  return (
    <ListItem className="flex-wrap items-start py-3" {...props}>
      <div className="flex min-w-0 flex-1 basis-full flex-col gap-1 sm:basis-0">{children}</div>
      {aside && (
        <div className="flex flex-wrap items-center gap-2 sm:max-w-1/2 sm:justify-end">{aside}</div>
      )}
    </ListItem>
  );
}
