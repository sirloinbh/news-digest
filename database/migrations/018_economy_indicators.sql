-- Key economy indicators from the Bank of Korea's ECOS (#29): one row per indicator and period (a day or a month).
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS economy_indicators (
  code TEXT NOT NULL,
  period TEXT NOT NULL,
  value NUMERIC NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (code, period)
);
