import type { Db } from '../routes/shared.js';
import { INDICATORS, type Point } from './ecos.js';

export async function saveIndicators(db: Db, points: Point[]): Promise<void> {
  if (points.length === 0) return;
  await db.query(
    `INSERT INTO economy_indicators (code, period, value)
     SELECT x.code, x.period, x.value FROM jsonb_to_recordset($1::jsonb) AS x(code text, period text, value numeric)
     ON CONFLICT (code, period) DO UPDATE SET value = EXCLUDED.value, fetched_at = now()`,
    [JSON.stringify(points)],
  );
}

export type IndicatorCard = {
  code: string;
  label: string;
  unit: string;
  /** The newest value and its period (`YYYYMMDD` or `YYYYMM`), or null before the first run. */
  value: number | null;
  period: string | null;
  /** The value before it, and the change since then. */
  previous: number | null;
  change: number | null;
};

/** One card per indicator, in the fixed order, with the latest value and the change from the one before. */
export async function readIndicators(db: Db): Promise<IndicatorCard[]> {
  const result = await db.query<{ code: string; period: string; value: string }>(
    `SELECT code, period, value FROM (
       SELECT code, period, value, row_number() OVER (PARTITION BY code ORDER BY period DESC) AS n
         FROM economy_indicators) t
      WHERE n <= 2 ORDER BY code, period DESC`,
  );
  return INDICATORS.map((indicator) => {
    const rows = result.rows.filter((row) => row.code === indicator.code);
    const latest = rows[0] ? Number(rows[0].value) : null;
    const previous = rows[1] ? Number(rows[1].value) : null;
    return {
      code: indicator.code,
      label: indicator.label,
      unit: indicator.unit,
      value: latest,
      period: rows[0]?.period ?? null,
      previous,
      change:
        latest !== null && previous !== null ? Math.round((latest - previous) * 1000) / 1000 : null,
    };
  });
}
