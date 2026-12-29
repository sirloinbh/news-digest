import { z } from 'zod';

import { clipText } from '../text.js';
import type { Adapter, Item } from '../types.js';

// Major DART disclosures of listed companies (#29, docs/sources.md: Use with conditions, personal key, title and link
// to the disclosure). The key is in the query, so an error must never carry the URL: `Http.get` reports the host only.

export const DART_SOURCE_ID = 'dart-disclosures';

const answer = z.object({
  status: z.string(),
  message: z.string().optional(),
  list: z
    .array(
      z.object({
        corp_name: z.string(),
        report_nm: z.string(),
        rcept_no: z.string(),
        rcept_dt: z.string(),
        stock_code: z.string().optional(),
      }),
    )
    .max(1000)
    .default([]),
});

/** `YYYYMMDD` in Seoul time as a Date (midnight Seoul). */
function receivedAt(value: string): Date | null {
  if (!/^\d{8}$/.test(value)) return null;
  const date = new Date(
    `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}T00:00:00+09:00`,
  );
  return Number.isNaN(date.getTime()) ? null : date;
}

function ymd(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(date)
    .replaceAll('-', '');
}

/** The last three days of "major matters" reports (type B) of listed companies, newest first. */
export function dartDisclosures(key: string, now: () => Date = () => new Date()): Adapter {
  return {
    id: DART_SOURCE_ID,
    name: 'DART disclosures',
    cron: '50 9-18 * * 1-5',
    async fetch(http) {
      const today = now();
      const query = new URLSearchParams({
        crtfc_key: key,
        bgn_de: ymd(new Date(today.getTime() - 3 * 86_400_000)),
        end_de: ymd(today),
        pblntf_ty: 'B',
        page_count: '100',
      });
      const response = await http.get(`https://opendart.fss.or.kr/api/list.json?${query}`);
      const parsed = answer.parse(JSON.parse(response.body));
      // 013 is "no data"; any other status besides 000 is an error (a wrong key, the daily limit).
      if (parsed.status !== '000' && parsed.status !== '013')
        throw new Error(`DART answered ${parsed.status}`);
      const items: Item[] = [];
      for (const row of parsed.list) {
        if (!row.stock_code?.trim()) continue; // listed companies only
        items.push({
          url: `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${encodeURIComponent(row.rcept_no)}`,
          title: clipText(`${row.corp_name} ${row.report_nm}`, 300),
          author: 'DART (Financial Supervisory Service)',
          publishedAt: receivedAt(row.rcept_dt),
          score: null,
          comments: null,
          tags: ['economy', 'disclosure'],
        });
      }
      return { notModified: false, items, etag: null, lastModified: null };
    },
  };
}
