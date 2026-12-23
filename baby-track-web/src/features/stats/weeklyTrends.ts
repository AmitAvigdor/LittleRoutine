import { addDays, isSameDay, parseISO, startOfDay, subDays } from 'date-fns';
import type { SolidFood } from '@/types';
import { getSolidFoodTimelineTimestamp } from '@/features/nutrition/solidFoodUtils';
import type { StatsDataSnapshot } from './statsProcessing';

export function weeklyTrends(data: StatsDataSnapshot, solids: SolidFood[], now: Date) {
  const feeds = [
    ...data.feedingSessions.filter(s => !s.isActive).map(s => s.startTime),
    ...data.bottleSessions.map(s => s.timestamp),
    ...solids.map(getSolidFoodTimelineTimestamp),
  ].map(value => parseISO(value));
  const sleep = data.sleepSessions.filter(s => !s.isActive && s.duration > 0).map(s => {
    const start = Date.parse(s.startTime);
    return { start, end: start + s.duration * 1000 };
  });

  const today = startOfDay(now);
  const days = Array.from({ length: 14 }, (_, i) => {
    const day = subDays(today, 14 - i);
    const next = addDays(day, 1);
    // Split overnight sleep at local midnight, including days when the clocks change.
    const duration = sleep.reduce((total, { start, end }) =>
      total + Math.max(0, Math.min(next.getTime(), end) - Math.max(day.getTime(), start)), 0);
    return { day, sleep: duration / 3_600_000, feeds: feeds.filter(date => isSameDay(date, day)).length };
  });

  function series(key: 'sleep' | 'feeds') {
    function average(rows: typeof days) {
      const tracked = rows.filter(row => row[key] > 0);
      return tracked.length ? tracked.reduce((sum, row) => sum + row[key], 0) / tracked.length : null;
    }
    const current = days.slice(7);
    const mean = average(current);
    const previous = average(days.slice(0, 7));
    return {
      key, mean,
      change: mean !== null && previous !== null ? Math.round(100 * (mean / previous - 1)) : null,
      values: current.map(row => ({ day: row.day, value: row[key] })),
    };
  }

  return [series('sleep'), series('feeds')];
}
