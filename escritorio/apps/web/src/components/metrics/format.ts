// Number and duration formatting of the metrics screen (pt-BR). Big numbers are abbreviated in the charts ("1,2 mi",
// "84 mil", "12.480" up to 99.999) and shown whole in the tables (docs/design/ux/metricas.md §5).
const INTEGER = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const ONE_DECIMAL = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const HOUR = new Intl.NumberFormat('pt-BR', { style: 'unit', unit: 'hour', unitDisplay: 'short' });
const MINUTE = new Intl.NumberFormat('pt-BR', {
  style: 'unit',
  unit: 'minute',
  unitDisplay: 'short',
});
const SECOND = new Intl.NumberFormat('pt-BR', {
  style: 'unit',
  unit: 'second',
  unitDisplay: 'short',
});

/** The whole number with the thousands separator ("1.234.567"). */
export function formatInteger(n: number): string {
  return INTEGER.format(n);
}

/** 12.480 up to 99.999; "410 mil" up to 999 mil; "1,2 mi" above. */
export function formatCompact(n: number): string {
  if (n < 100_000) return INTEGER.format(n);
  if (n < 1_000_000) return `${INTEGER.format(Math.round(n / 1000))} mil`;
  return `${ONE_DECIMAL.format(n / 1_000_000)} mi`;
}

/** "2 h 10 min", "58 min", "45 s", "0 s". */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0)
    return minutes > 0 ? `${HOUR.format(hours)} ${MINUTE.format(minutes)}` : HOUR.format(hours);
  if (minutes > 0) return MINUTE.format(minutes);
  return SECOND.format(seconds);
}

/** A percentage with one decimal and the comma ("0,8"), for `{p} %`. */
export function formatPercent(fraction: number): string {
  return ONE_DECIMAL.format(fraction * 100);
}

/** A "nice" upper bound for an axis (1, 2, 2.5, 5 times a power of ten). */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const exponent = 10 ** Math.floor(Math.log10(value));
  const fraction = value / exponent;
  const nice =
    fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * exponent;
}
