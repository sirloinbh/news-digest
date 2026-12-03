import { z } from 'zod';

import type { Http } from '../collect/types.js';

// Key indicators from the Bank of Korea's ECOS statistics API (#29, docs/sources.md: Use with conditions, statistics
// only). The key is part of the request path, so an error must never carry the URL: `Http.get` reports the host only.

type Indicator = {
  code: 'base-rate' | 'krw-usd' | 'cpi';
  label: string;
  unit: string;
  stat: string;
  item: string;
  cycle: 'D' | 'M';
};

export const INDICATORS: readonly Indicator[] = [
  {
    code: 'base-rate',
    label: 'Base rate',
    unit: '%',
    stat: '722Y001',
    item: '0101000',
    cycle: 'D',
  },
  {
    code: 'krw-usd',
    label: 'KRW per USD',
    unit: 'KRW',
    stat: '731Y001',
    item: '0000001',
    cycle: 'D',
  },
  { code: 'cpi', label: 'Consumer prices', unit: 'index', stat: '901Y009', item: '0', cycle: 'M' },
];

export type Point = { code: Indicator['code']; period: string; value: number };

const answer = z.object({
  StatisticSearch: z
    .object({
      row: z
        .array(z.object({ TIME: z.string(), DATA_VALUE: z.string() }))
        .max(1000)
        .default([]),
    })
    .optional(),
  RESULT: z.object({ CODE: z.string(), MESSAGE: z.string().optional() }).optional(),
});

const pad = (n: number) => String(n).padStart(2, '0');

/** The range a request asks for: 45 days back for daily series, 14 months back for monthly ones. */
export function range(cycle: 'D' | 'M', now: Date): { start: string; end: string } {
  const at = (date: Date) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .format(date)
      .split('-');
    return { y: parts[0], m: parts[1], d: parts[2] };
  };
  if (cycle === 'D') {
    const from = at(new Date(now.getTime() - 45 * 86_400_000));
    const to = at(now);
    return { start: `${from.y}${from.m}${from.d}`, end: `${to.y}${to.m}${to.d}` };
  }
  const to = at(now);
  const back = new Date(Date.UTC(Number(to.y), Number(to.m) - 1 - 14, 1));
  return {
    start: `${back.getUTCFullYear()}${pad(back.getUTCMonth() + 1)}`,
    end: `${to.y}${to.m}`,
  };
}

/** The newest points of every indicator. One indicator failing fails the run, so a retry fetches all again. */
export async function fetchIndicators(
  http: Http,
  key: string,
  now: Date = new Date(),
): Promise<Point[]> {
  const points: Point[] = [];
  for (const indicator of INDICATORS) {
    const { start, end } = range(indicator.cycle, now);
    const url =
      `https://ecos.bok.or.kr/api/StatisticSearch/${encodeURIComponent(key)}/json/kr/1/60/` +
      `${indicator.stat}/${indicator.cycle}/${start}/${end}/${indicator.item}`;
    const parsed = answer.parse(JSON.parse((await http.get(url)).body));
    if (parsed.RESULT && !parsed.StatisticSearch) {
      // INFO-200 means no data in the range; any other code is an error (a wrong key, a limit).
      if (parsed.RESULT.CODE === 'INFO-200') continue;
      throw new Error(`ECOS answered ${parsed.RESULT.CODE} for ${indicator.code}`);
    }
    for (const row of parsed.StatisticSearch?.row ?? []) {
      const value = Number(row.DATA_VALUE);
      if (Number.isFinite(value)) points.push({ code: indicator.code, period: row.TIME, value });
    }
  }
  return points;
}
