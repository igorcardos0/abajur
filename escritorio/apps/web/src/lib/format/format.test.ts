import { describe, expect, it } from 'vitest';

import {
  formatDayTime,
  formatDuration,
  formatElapsed,
  formatNumber,
  formatRelative,
  formatSince,
  sessionTitle,
} from './index';

const NOW = new Date(2026, 9, 27, 21, 50, 0).getTime();
const at = (d: number, h: number, m: number) => new Date(2026, 9, d, h, m, 0).getTime();

describe('formatRelative', () => {
  it('says "agora" under one minute', () => {
    expect(formatRelative(NOW - 20_000, NOW)).toBe('agora');
  });
  it('counts minutes up to one hour', () => {
    expect(formatRelative(NOW - 5 * 60_000, NOW)).toBe('há 5 min');
  });
  it('switches to the day form after one hour', () => {
    expect(formatRelative(at(27, 19, 40), NOW)).toBe('hoje, 19:40');
  });
});

describe('formatDayTime', () => {
  it('formats today, yesterday and older dates', () => {
    expect(formatDayTime(at(27, 21, 40), NOW)).toBe('hoje, 21:40');
    expect(formatDayTime(at(26, 9, 12), NOW)).toBe('ontem, 09:12');
    expect(formatDayTime(at(25, 18, 3), NOW)).toMatch(/^25 out\.?, 18:03$/);
  });
});

describe('durations', () => {
  it('formats hours and minutes', () => {
    expect(formatDuration(2 * 3_600_000 + 13 * 60_000)).toBe('2 h 13 min');
    expect(formatDuration(41 * 60_000)).toBe('41 min');
    expect(formatDuration(30_000)).toBe('menos de 1 min');
  });
  it('formats time in a state', () => {
    expect(formatSince(12_000)).toBe('12 s');
    expect(formatSince(3 * 60_000)).toBe('3 min');
    expect(formatSince(65 * 60_000)).toBe('1 h 05 min');
  });
  it('formats the replay clock', () => {
    expect(formatElapsed(40 * 60_000 + 4_000)).toBe('00:40:04');
  });
  it('formats numbers in pt-BR', () => {
    expect(formatNumber(20412)).toBe('20.412');
  });
});

describe('sessionTitle', () => {
  it('uses the title when present, else the date', () => {
    expect(sessionTitle('Refatorar login', at(27, 21, 40), NOW)).toBe('Refatorar login');
    expect(sessionTitle(null, at(27, 21, 40), NOW)).toBe('Sessão de hoje, 21:40');
    expect(sessionTitle('   ', at(27, 21, 40), NOW)).toBe('Sessão de hoje, 21:40');
  });
});
