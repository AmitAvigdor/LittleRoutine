import { isToday, parseISO } from 'date-fns';
import { useEffect, useRef, useCallback } from 'react';
import { useAppStore } from '@/stores/appStore';
import { shouldSuppressNotifications } from '@/types/settings';
import {
  getNotificationPermission,
  showNotification,
  getLastFeedingNotification,
  setLastFeedingNotification,
  getLastFeedingActivity,
  setLastFeedingActivity,
  getLastDiaperNotification,
  setLastDiaperNotification,
  getLastDiaperActivity,
  setLastDiaperActivity,
  getMedicineNotifiedToday,
  markMedicineNotified,
  clearFeedingNotificationTracking,
  clearDiaperNotificationTracking,
  getMilkExpiryNotified,
  markMilkExpiryNotified,
} from '@/lib/notifications';
import {
  subscribeToDiaperChanges,
  subscribeToFeedingSessions,
  subscribeToBottleSessions,
  subscribeToMedicines,
  subscribeToMedicineLogs,
  migrateMilkStashToBaby,
  subscribeToMilkStash,
} from '@/lib/firestore';
import { getBabyAccessUserIds, type FeedingSession, type BottleSession, type DiaperChange, type Medicine, type MedicineLog, type MilkStash } from '@/types';
import { getRoomTempExpirationMinutes } from '@/types/feeding';

const CHECK_INTERVAL_MS = 60 * 1000; // Check every 60 seconds

export function useNotifications() {
  const { settings, selectedBaby, userId } = useAppStore();
  const feedingSessionsRef = useRef<FeedingSession[]>([]);
  const bottleSessionsRef = useRef<BottleSession[]>([]);
  const diaperChangesRef = useRef<DiaperChange[]>([]);
  const medicinesRef = useRef<Medicine[]>([]);
  const medicineLogsRef = useRef<Record<string, MedicineLog[]>>({});
  const milkStashRef = useRef<MilkStash[]>([]);

  // Get most recent feeding time across all types
  const getMostRecentFeedingTime = useCallback((): string | null => {
    const allFeedings: { time: string }[] = [];

    // Add breastfeeding sessions
    feedingSessionsRef.current
      .filter((s) => !s.isActive && s.endTime)
      .forEach((s) => allFeedings.push({ time: s.endTime! }));

    // Add bottle sessions
    bottleSessionsRef.current.forEach((s) => allFeedings.push({ time: s.timestamp }));

    if (allFeedings.length === 0) return null;

    // Sort by time descending and return most recent
    allFeedings.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
    return allFeedings[0].time;
  }, []);

  // Get most recent diaper change time
  const getMostRecentDiaperTime = useCallback((): string | null => {
    if (diaperChangesRef.current.length === 0) return null;

    const sorted = [...diaperChangesRef.current].sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
    return sorted[0].timestamp;
  }, []);

  // Check feeding reminder
  const checkFeedingReminder = useCallback(async () => {
    if (!settings?.feedingReminderEnabled) return;
    if (!selectedBaby) return;
    if (getNotificationPermission() !== 'granted') return;
    if (shouldSuppressNotifications(settings)) return;

    const mostRecentFeeding = getMostRecentFeedingTime();
    if (!mostRecentFeeding) return;

    // Check if this is a new activity (reset tracking)
    const lastTrackedActivity = getLastFeedingActivity();
    if (lastTrackedActivity !== mostRecentFeeding) {
      setLastFeedingActivity(mostRecentFeeding);
      clearFeedingNotificationTracking();
      return; // New activity, start fresh
    }

    // Check if we already notified for this interval
    const lastNotified = getLastFeedingNotification();
    if (lastNotified) {
      const hoursSinceNotification =
        (Date.now() - new Date(lastNotified).getTime()) / (1000 * 60 * 60);
      if (hoursSinceNotification < settings.feedingReminderInterval) {
        return; // Already notified within interval
      }
    }

    // Check if interval has passed since last feeding
    const hoursSinceFeeding =
      (Date.now() - new Date(mostRecentFeeding).getTime()) / (1000 * 60 * 60);

    if (hoursSinceFeeding >= settings.feedingReminderInterval) {
      const hoursAgo = Math.floor(hoursSinceFeeding);
      const minutesAgo = Math.floor((hoursSinceFeeding - hoursAgo) * 60);
      const timeAgo =
        hoursAgo > 0
          ? `${hoursAgo}h ${minutesAgo}m`
          : `${minutesAgo}m`;

      const delivered = await showNotification(`Time to feed ${selectedBaby.name}!`, {
        body: `Last feeding was ${timeAgo} ago`,
        tag: 'feeding-reminder',
              });

      if (delivered) setLastFeedingNotification(new Date().toISOString());
    }
  }, [settings, selectedBaby, getMostRecentFeedingTime]);

  // Check diaper reminder
  const checkDiaperReminder = useCallback(async () => {
    if (!settings?.diaperReminderEnabled) return;
    if (!selectedBaby) return;
    if (getNotificationPermission() !== 'granted') return;
    if (shouldSuppressNotifications(settings)) return;

    const mostRecentDiaper = getMostRecentDiaperTime();
    if (!mostRecentDiaper) return;

    // Check if this is a new activity (reset tracking)
    const lastTrackedActivity = getLastDiaperActivity();
    if (lastTrackedActivity !== mostRecentDiaper) {
      setLastDiaperActivity(mostRecentDiaper);
      clearDiaperNotificationTracking();
      return; // New activity, start fresh
    }

    // Check if we already notified for this interval
    const lastNotified = getLastDiaperNotification();
    if (lastNotified) {
      const hoursSinceNotification =
        (Date.now() - new Date(lastNotified).getTime()) / (1000 * 60 * 60);
      if (hoursSinceNotification < settings.diaperReminderInterval) {
        return; // Already notified within interval
      }
    }

    // Check if interval has passed since last diaper change
    const hoursSinceDiaper =
      (Date.now() - new Date(mostRecentDiaper).getTime()) / (1000 * 60 * 60);

    if (hoursSinceDiaper >= settings.diaperReminderInterval) {
      const hoursAgo = Math.floor(hoursSinceDiaper);
      const minutesAgo = Math.floor((hoursSinceDiaper - hoursAgo) * 60);
      const timeAgo =
        hoursAgo > 0
          ? `${hoursAgo}h ${minutesAgo}m`
          : `${minutesAgo}m`;

      const delivered = await showNotification(`Time to check ${selectedBaby.name}'s diaper!`, {
        body: `Last change was ${timeAgo} ago`,
        tag: 'diaper-reminder',
              });

      if (delivered) setLastDiaperNotification(new Date().toISOString());
    }
  }, [settings, selectedBaby, getMostRecentDiaperTime]);

  // Check medicine reminders
  const checkMedicineReminders = useCallback(async () => {
    if (!settings?.medicineReminderEnabled) return;
    if (!selectedBaby) return;
    if (getNotificationPermission() !== 'granted') return;
    if (shouldSuppressNotifications(settings)) return;

    const activeMedicines = medicinesRef.current.filter((m) => m.isActive);
    const notifiedToday = getMedicineNotifiedToday();

    for (const medicine of activeMedicines) {
      if (medicine.frequency === 'oneTime' || medicine.frequency === 'asNeeded') continue;
      const logs = medicineLogsRef.current[medicine.id];
      if (!logs) continue;

      const now = new Date();
      const leadMs = settings.medicineReminderMinutesBefore * 60_000;
      let reminderKey: string;
      let due = false;
      if (medicine.frequency === 'everyHours' && medicine.hoursInterval) {
        const lastDose = logs.reduce((latest, log) => Math.max(latest, Date.parse(log.timestamp)), 0);
        reminderKey = lastDose ? `${medicine.id}:${lastDose}` : `${medicine.id}:first`;
        due = !lastDose || now.getTime() >= lastDose + medicine.hoursInterval * 3_600_000 - leadMs;
      } else {
        const doseCounts: Record<string, number> = {
          onceDaily: 1, twiceDaily: 2, threeTimesDaily: 3, fourTimesDaily: 4,
        };
        const required = doseCounts[medicine.frequency] || 0;
        const given = logs.filter(log => isToday(parseISO(log.timestamp))).length;
        const doseHour = [8, 12, 16, 20][given];
        if (given >= required || doseHour === undefined) continue;
        const target = new Date(now);
        target.setHours(doseHour, 0, 0, 0);
        reminderKey = `${medicine.id}:${target.getTime()}`;
        due = now.getTime() >= target.getTime() - leadMs;
      }

      if (due && !notifiedToday.has(reminderKey)) {
        const notification = await showNotification(`Time for ${medicine.name}`, {
          body: `Check the medication schedule for ${selectedBaby.name}`,
          tag: reminderKey,
        });
        if (notification) markMedicineNotified(reminderKey);
      }
    }
  }, [settings, selectedBaby]);

  // Check milk expiry reminder (for milk "on the go" / at room temperature)
  const checkMilkExpiryReminder = useCallback(async () => {
    if (getNotificationPermission() !== 'granted') return;
    if (settings && shouldSuppressNotifications(settings)) return;

    const notified = getMilkExpiryNotified();

    // Check milk items that are "in use" (at room temperature)
    for (const milk of milkStashRef.current) {
      if (!milk.isInUse || !milk.inUseStartDate) continue;
      if (notified.has(milk.id)) continue;

      const minutesRemaining = getRoomTempExpirationMinutes(milk.inUseStartDate);

      // Notify when 30 minutes or less remaining
      if (minutesRemaining <= 30 && minutesRemaining > 0) {
        const delivered = await showNotification('Milk expiring soon!', {
          body: `Your milk on the go expires in ${minutesRemaining} minutes. Use it or store it!`,
          tag: `milk-expiry-${milk.id}`,
        });
        if (delivered) markMilkExpiryNotified(milk.id);
      }

      // Notify when expired
      if (minutesRemaining <= 0) {
        const delivered = await showNotification('Milk has expired!', {
          body: 'Your milk on the go has been at room temperature for over 4 hours and should be discarded.',
          tag: `milk-expiry-${milk.id}`,
        });
        if (delivered) markMilkExpiryNotified(milk.id);
      }
    }
  }, [settings]);

  // Subscribe to data
  useEffect(() => {
    if (!selectedBaby) return;

    feedingSessionsRef.current = [];
    bottleSessionsRef.current = [];
    diaperChangesRef.current = [];
    milkStashRef.current = [];
    const unsubscribers: (() => void)[] = [];
    if (userId) {
      migrateMilkStashToBaby(userId, selectedBaby.id).catch((error) => {
        console.error('Error migrating milk stash:', error);
      });
    }

    // Subscribe to feeding sessions
    unsubscribers.push(
      subscribeToFeedingSessions(selectedBaby.id, (sessions) => {
        feedingSessionsRef.current = sessions;
      })
    );

    // Subscribe to bottle sessions
    unsubscribers.push(
      subscribeToBottleSessions(selectedBaby.id, (sessions) => {
        bottleSessionsRef.current = sessions;
      })
    );

    // Subscribe to diaper changes
    unsubscribers.push(
      subscribeToDiaperChanges(selectedBaby.id, (changes) => {
        diaperChangesRef.current = changes;
      })
    );

    const medicineUnsubscribers = new Map<string, () => void>();
    medicineLogsRef.current = {};
    medicinesRef.current = [];
    unsubscribers.push(
      subscribeToMedicines(selectedBaby.id, (medicines) => {
        medicinesRef.current = medicines;
        const ids = new Set(medicines.filter(m => m.isActive).map(m => m.id));
        medicineUnsubscribers.forEach((unsubscribe, id) => {
          if (!ids.has(id)) {
            unsubscribe();
            medicineUnsubscribers.delete(id);
            delete medicineLogsRef.current[id];
          }
        });
        ids.forEach(id => {
          if (!medicineUnsubscribers.has(id)) {
            medicineUnsubscribers.set(id, subscribeToMedicineLogs(id, logs => {
              medicineLogsRef.current[id] = logs;
            }));
          }
        });
      })
    );
    unsubscribers.push(() => medicineUnsubscribers.forEach(unsubscribe => unsubscribe()));

    // Subscribe to milk stash for the selected shared baby profile
    unsubscribers.push(
      subscribeToMilkStash(selectedBaby.id, (stash) => {
        milkStashRef.current = stash;
      }, getBabyAccessUserIds(selectedBaby))
    );

    return () => {
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [selectedBaby, userId]);

  // Set up interval to check reminders
  useEffect(() => {
    // Initial check after a short delay
    const initialTimeout = setTimeout(() => {
      checkFeedingReminder();
      checkDiaperReminder();
      checkMedicineReminders();
      checkMilkExpiryReminder();
    }, 5000);

    // Regular interval checks
    const interval = setInterval(() => {
      checkFeedingReminder();
      checkDiaperReminder();
      checkMedicineReminders();
      checkMilkExpiryReminder();
    }, CHECK_INTERVAL_MS);

    return () => {
      clearTimeout(initialTimeout);
      clearInterval(interval);
    };
  }, [checkFeedingReminder, checkDiaperReminder, checkMedicineReminders, checkMilkExpiryReminder]);
}
