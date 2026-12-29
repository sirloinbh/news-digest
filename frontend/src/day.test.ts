import { expect, test } from 'vitest';

import { dayOf } from './day';

test('a timestamp shows as its day in Seoul', () => {
  // Midnight in Seoul, as DART and CISA items are stored.
  expect(dayOf('2026-12-27T15:00:00Z')).toBe('2026-12-28');
  expect(dayOf('2026-12-27T14:59:59Z')).toBe('2026-12-27');
  expect(dayOf(null)).toBe('No date');
});
