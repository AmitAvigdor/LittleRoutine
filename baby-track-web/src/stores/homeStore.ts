import { create } from 'zustand';
import type {
  BottleSession,
  DiaperChange,
  FeedingSession,
  Medicine,
  MedicineLog,
  MilkStash,
  PumpSession,
  SleepSession,
  SolidFood,
} from '@/types';

interface HomeDataState {
  activeBabyId: string | null;
  activeUserId: string | null;
  feedingSessions: FeedingSession[];
  pumpSessions: PumpSession[];
  bottleSessions: BottleSession[];
  solidFoods: SolidFood[];
  sleepSessions: SleepSession[];
  diaperChanges: DiaperChange[];
  medicines: Medicine[];
  medicineLogs: Record<string, MedicineLog[]>;
  milkStash: MilkStash[];
  lastRefreshAt: string | null;
  setContext: (userId: string | null, babyId: string | null) => void;
  resetHomeData: () => void;
  setFeedingSessions: (sessions: FeedingSession[]) => void;
  setPumpSessions: (sessions: PumpSession[]) => void;
  setBottleSessions: (sessions: BottleSession[]) => void;
  setSolidFoods: (foods: SolidFood[]) => void;
  setSleepSessions: (sessions: SleepSession[]) => void;
  upsertFeedingSession: (session: FeedingSession) => void;
  removeFeedingSession: (sessionId: string) => void;
  upsertPumpSession: (session: PumpSession) => void;
  removePumpSession: (sessionId: string) => void;
  upsertBottleSession: (session: BottleSession) => void;
  removeBottleSession: (sessionId: string) => void;
  upsertSleepSession: (session: SleepSession) => void;
  removeSleepSession: (sessionId: string) => void;
  setDiaperChanges: (changes: DiaperChange[]) => void;
  setMedicines: (medicines: Medicine[]) => void;
  setMedicineLogs: (medicineId: string, logs: MedicineLog[]) => void;
  setMilkStash: (stash: MilkStash[]) => void;
  addOptimisticMedicineLog: (medicineId: string, log: MedicineLog) => void;
  replaceMedicineLog: (previous: MedicineLog, saved: MedicineLog) => void;
  removeMedicineLog: (medicineId: string, logId: string) => void;
  updateMedicineOptimistically: (medicineId: string, updates: Partial<Medicine>) => void;
  addOptimisticDiaperChange: (change: DiaperChange) => void;
  updateDiaperChangeOptimistically: (changeId: string, updates: Partial<DiaperChange>) => void;
  removeDiaperChange: (changeId: string) => void;
  markRefreshed: () => void;
}

const initialState = {
  activeBabyId: null,
  activeUserId: null,
  feedingSessions: [],
  pumpSessions: [],
  bottleSessions: [],
  solidFoods: [],
  sleepSessions: [],
  diaperChanges: [],
  medicines: [],
  medicineLogs: {},
  milkStash: [],
  lastRefreshAt: null,
};

function sortByDateDesc<T>(items: T[], field: keyof T): T[] {
  return [...items].sort((a, b) => {
    const aValue = a[field];
    const bValue = b[field];
    return new Date(String(bValue)).getTime() - new Date(String(aValue)).getTime();
  });
}

export const useHomeStore = create<HomeDataState>()((set) => ({
  ...initialState,

  setContext: (activeUserId, activeBabyId) => set({ activeUserId, activeBabyId }),

  resetHomeData: () =>
    set({
      feedingSessions: [],
      pumpSessions: [],
      bottleSessions: [],
      solidFoods: [],
      sleepSessions: [],
      diaperChanges: [],
      medicines: [],
      medicineLogs: {},
      milkStash: [],
      lastRefreshAt: null,
    }),

  setFeedingSessions: (feedingSessions) =>
    set({ feedingSessions: sortByDateDesc(feedingSessions, 'startTime') }),

  setPumpSessions: (pumpSessions) =>
    set({ pumpSessions: sortByDateDesc(pumpSessions, 'startTime') }),

  setBottleSessions: (bottleSessions) =>
    set({ bottleSessions: sortByDateDesc(bottleSessions, 'timestamp') }),

  setSolidFoods: (solidFoods) =>
    set({
      solidFoods: [...solidFoods].sort((a, b) => {
        const aTime = a.timestamp ?? `${a.date}T12:00:00`;
        const bTime = b.timestamp ?? `${b.date}T12:00:00`;
        return new Date(bTime).getTime() - new Date(aTime).getTime();
      }),
    }),

  setSleepSessions: (sleepSessions) =>
    set({ sleepSessions: sortByDateDesc(sleepSessions, 'startTime') }),

  upsertFeedingSession: (session) =>
    set((state) => ({
      feedingSessions: sortByDateDesc(
        [
          ...state.feedingSessions.filter((existingSession) => existingSession.id !== session.id),
          session,
        ],
        'startTime'
      ),
    })),

  removeFeedingSession: (sessionId) =>
    set((state) => ({
      feedingSessions: state.feedingSessions.filter((session) => session.id !== sessionId),
    })),

  upsertPumpSession: (session) =>
    set((state) => ({
      pumpSessions: sortByDateDesc(
        [...state.pumpSessions.filter((existingSession) => existingSession.id !== session.id), session],
        'startTime'
      ),
    })),

  removePumpSession: (sessionId) =>
    set((state) => ({
      pumpSessions: state.pumpSessions.filter((session) => session.id !== sessionId),
    })),

  upsertBottleSession: (session) =>
    set((state) => ({
      bottleSessions: sortByDateDesc(
        [...state.bottleSessions.filter((existingSession) => existingSession.id !== session.id), session],
        'timestamp'
      ),
    })),

  removeBottleSession: (sessionId) =>
    set((state) => ({
      bottleSessions: state.bottleSessions.filter((session) => session.id !== sessionId),
    })),

  upsertSleepSession: (session) =>
    set((state) => ({
      sleepSessions: sortByDateDesc(
        [
          ...state.sleepSessions.filter((existingSession) => existingSession.id !== session.id),
          session,
        ],
        'startTime'
      ),
    })),

  removeSleepSession: (sessionId) =>
    set((state) => ({
      sleepSessions: state.sleepSessions.filter((session) => session.id !== sessionId),
    })),

  setDiaperChanges: (diaperChanges) =>
    set({ diaperChanges: sortByDateDesc(diaperChanges, 'timestamp') }),

  setMedicines: (medicines) =>
    set({ medicines: sortByDateDesc(medicines, 'createdAt') }),

  setMedicineLogs: (medicineId, logs) =>
    set((state) => ({
      medicineLogs: {
        ...state.medicineLogs,
        [medicineId]: sortByDateDesc(logs, 'timestamp'),
      },
    })),

  setMilkStash: (milkStash) =>
    set({ milkStash: [...milkStash] }),

  addOptimisticMedicineLog: (medicineId, log) =>
    set((state) => ({
      medicineLogs: {
        ...state.medicineLogs,
        [medicineId]: sortByDateDesc(
          [...(state.medicineLogs[medicineId] || []), log],
          'timestamp'
        ),
      },
    })),

  replaceMedicineLog: (previous, saved) =>
    set((state) => {
      const { medicineId, babyId } = previous;
      if (state.activeBabyId && state.activeBabyId !== babyId) return state;
      const logs = state.medicineLogs[medicineId] ?? [];
      // A newer live snapshot can arrive before the write promise resolves.
      const current = logs.find(log => log.id === previous.id);
      if (!current || current.timestamp !== previous.timestamp) return state;
      const remaining = logs.filter(log => log.id !== previous.id);
      if (!remaining.some(log => log.id === saved.id)) remaining.push(saved);
      return {
        medicineLogs: { ...state.medicineLogs, [medicineId]: sortByDateDesc(remaining, 'timestamp') },
      };
    }),

  removeMedicineLog: (medicineId, logId) =>
    set((state) => ({
      medicineLogs: {
        ...state.medicineLogs,
        [medicineId]: (state.medicineLogs[medicineId] || []).filter((log) => log.id !== logId),
      },
    })),

  updateMedicineOptimistically: (medicineId, updates) =>
    set((state) => ({
      medicines: sortByDateDesc(
        state.medicines.map((medicine) =>
          medicine.id === medicineId
            ? {
                ...medicine,
                ...updates,
                updatedAt: updates.updatedAt ?? new Date().toISOString(),
              }
            : medicine
        ),
        'createdAt'
      ),
    })),

  addOptimisticDiaperChange: (change) =>
    set((state) => ({
      diaperChanges: sortByDateDesc([...state.diaperChanges, change], 'timestamp'),
    })),

  updateDiaperChangeOptimistically: (changeId, updates) =>
    set((state) => ({
      diaperChanges: sortByDateDesc(
        state.diaperChanges.map((change) =>
          change.id === changeId
            ? {
                ...change,
                ...updates,
                updatedAt: updates.updatedAt ?? new Date().toISOString(),
              }
            : change
        ),
        'timestamp'
      ),
    })),

  removeDiaperChange: (changeId) =>
    set((state) => ({
      diaperChanges: state.diaperChanges.filter((change) => change.id !== changeId),
    })),

  markRefreshed: () => set({ lastRefreshAt: new Date().toISOString() }),
}));
