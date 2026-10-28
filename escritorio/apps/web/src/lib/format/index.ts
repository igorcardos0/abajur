// Pt-BR formatting of dates, durations and counts used by the screens (docs/design/ux/README.md section 10).
// Every visible word comes from `t()`; numbers and month names come from Intl (pt-BR).
import { t } from '@/lib/i18n';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const TIME = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const TIME_SECONDS = new Intl.DateTimeFormat('pt-BR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const DAY_MONTH = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' });
const NUMBER = new Intl.NumberFormat('pt-BR');

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** "21:40" */
export function formatClock(ms: number): string {
  return TIME.format(ms);
}

/** "21:40:05" */
export function formatClockSeconds(ms: number): string {
  return TIME_SECONDS.format(ms);
}

/** "hoje, 21:40", "ontem, 09:12", "27 out., 18:03". */
export function formatDayTime(ms: number, now: number): string {
  const hora = formatClock(ms);
  const today = startOfDay(now);
  if (ms >= today) return t('common.today-at', { hora });
  const yesterday = startOfDay(today - 1);
  if (ms >= yesterday) return t('common.yesterday-at', { hora });
  const data = DAY_MONTH.format(ms).replace(/\s+de\s+/, ' ');
  return t('common.date-at', { data, hora });
}

/** Relative until one hour ("agora", "há 5 min"), then `formatDayTime`. */
export function formatRelative(ms: number, now: number): string {
  const diff = now - ms;
  if (diff < MINUTE) return t('common.now');
  if (diff < HOUR) return t('common.minutes-ago', { n: Math.floor(diff / MINUTE) });
  return formatDayTime(ms, now);
}

/** "2 h 13 min", "41 min", "menos de 1 min". */
export function formatDuration(ms: number): string {
  if (ms < MINUTE) return t('common.less-than-minute');
  const totalMinutes = Math.floor(ms / MINUTE);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${String(minutes)} min`;
  return `${String(hours)} h ${String(minutes).padStart(2, '0')} min`;
}

/** Time in a state: "12 s", "3 min", "1 h 05 min". */
export function formatSince(ms: number): string {
  if (ms < MINUTE) return `${String(Math.max(0, Math.floor(ms / 1000)))} s`;
  return formatDuration(ms);
}

/** Elapsed clock of the replay: "00:40:04". */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(h)}:${two(m)}:${two(s)}`;
}

/** "20.412" */
export function formatNumber(n: number): string {
  return NUMBER.format(n);
}

/** Session title or "Sessão de hoje, 21:40" (docs/design/ux/predio.md section 4). Plain text only. */
export function sessionTitle(title: string | null, startedAtMs: number, now: number): string {
  const trimmed = title?.trim();
  if (trimmed) return trimmed;
  return t('predio.card.untitled', { data: formatDayTime(startedAtMs, now) });
}
