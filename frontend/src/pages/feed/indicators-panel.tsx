import { TrendingUpIcon } from 'lucide-react';

import { LoadFailed, LoadingRegion } from '../../components/load-state/load-state';
import { StatCard } from '../../components/ui/stat-card';
import { apiKey, useApiQuery } from '../../lib/query';

export type IndicatorCard = {
  code: string;
  label: string;
  unit: string;
  value: number | null;
  /** `YYYYMMDD` or `YYYYMM`. */
  period: string | null;
  previous: number | null;
  change: number | null;
};

const PATH = '/api/economy/indicators';

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

function periodText(period: string | null) {
  if (!period) return 'Not collected yet';
  return period.length === 8
    ? `${period.slice(0, 4)}-${period.slice(4, 6)}-${period.slice(6)}`
    : `${period.slice(0, 4)}-${period.slice(4, 6)}`;
}

function footText(card: IndicatorCard) {
  if (card.value === null) return 'Not collected yet';
  const change =
    card.change === null
      ? 'no earlier value'
      : card.change === 0
        ? 'unchanged'
        : `${card.change > 0 ? '+' : ''}${number.format(card.change)} since the one before`;
  return `${periodText(card.period)} · ${change}`;
}

// The key indicators of the Bank of Korea (ECOS) above the Economy stories: base rate, exchange rate, consumer prices.
export function IndicatorsPanel() {
  const indicators = useApiQuery<{ indicators: IndicatorCard[] }>(apiKey(PATH), PATH);
  if (indicators.isPending) return <LoadingRegion label="Loading indicators" />;
  if (indicators.isError)
    return (
      <LoadFailed message={indicators.error.message} onRetry={() => void indicators.refetch()} />
    );
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      {indicators.data.indicators.map((card) => (
        <StatCard
          key={card.code}
          label={card.label}
          value={card.value === null ? '–' : number.format(card.value)}
          unit={card.unit}
          icon={<TrendingUpIcon aria-hidden className="size-4" />}
          foot={footText(card)}
        />
      ))}
      <p className="text-caption text-muted-foreground md:col-span-3">
        Source: Bank of Korea ECOS. Disclosures below come from DART of the Financial Supervisory
        Service.
      </p>
    </div>
  );
}
