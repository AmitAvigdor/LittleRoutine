import type {
  BottleSession,
  DiaperChange,
  FeedingSession,
  PumpSession,
  SleepSession,
} from '@/types';

export type DashboardRecentActivity =
  | { sessionType: 'breastfeeding'; session: FeedingSession; timestamp: string }
  | { sessionType: 'pump'; session: PumpSession; timestamp: string }
  | { sessionType: 'bottle'; session: BottleSession; timestamp: string }
  | { sessionType: 'sleep'; session: SleepSession; timestamp: string }
  | { sessionType: 'diaper'; session: DiaperChange; timestamp: string };

interface RecentActivityInput {
  feedingSessions: FeedingSession[];
  pumpSessions: PumpSession[];
  bottleSessions: BottleSession[];
  sleepSessions: SleepSession[];
  diaperChanges: DiaperChange[];
}

export function getRecentActivities({
  feedingSessions,
  pumpSessions,
  bottleSessions,
  sleepSessions,
  diaperChanges,
}: RecentActivityInput): DashboardRecentActivity[] {
  const candidates: DashboardRecentActivity[] = [];

  feedingSessions.forEach((session) => {
    if (!session.isActive && session.endTime) {
      candidates.push({ sessionType: 'breastfeeding', session, timestamp: session.endTime });
    }
  });

  pumpSessions.forEach((session) => {
    if (!session.isActive && session.endTime) {
      candidates.push({ sessionType: 'pump', session, timestamp: session.endTime });
    }
  });

  bottleSessions.forEach((session) => {
    candidates.push({ sessionType: 'bottle', session, timestamp: session.timestamp });
  });

  sleepSessions.forEach((session) => {
    if (!session.isActive && session.endTime) {
      candidates.push({ sessionType: 'sleep', session, timestamp: session.endTime });
    }
  });

  diaperChanges.forEach((session) => {
    candidates.push({ sessionType: 'diaper', session, timestamp: session.timestamp });
  });

  return candidates.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

export function getLatestEditableActivity(input: RecentActivityInput): DashboardRecentActivity | null {
  return getRecentActivities(input)[0] ?? null;
}
