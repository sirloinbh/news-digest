import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import type { RequestError } from '../../lib/api';
import { LoadFailed, LoadingRegion } from '../load-state/load-state';

/**
 * What a query loaded, with its loading and failure states. The full failure shows only while there is no data: when a
 * later refresh fails, the content stays and a notice above it says that it could not be refreshed.
 */
export function QueryResult<T>({
  query,
  label,
  shape,
  children,
}: {
  query: UseQueryResult<T, RequestError>;
  /** What is loading, for example "Loading postings". */
  label: string;
  shape?: 'rows' | 'card';
  children: (data: T) => ReactNode;
}) {
  const retry = () => void query.refetch();
  if (query.data === undefined)
    return query.isError ? (
      <LoadFailed message={query.error.message} onRetry={retry} />
    ) : (
      <LoadingRegion label={label} shape={shape} />
    );
  return (
    <>
      {query.isError && (
        <LoadFailed
          message={`Could not refresh: ${query.error.message}`}
          onRetry={retry}
          pending={query.isFetching}
        />
      )}
      {children(query.data)}
    </>
  );
}
