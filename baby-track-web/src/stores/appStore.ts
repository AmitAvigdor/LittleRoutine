import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Baby, AppSettings } from '@/types';
import { isNightModeTime } from '@/types';
import { DEFAULT_FAVORITE_FEATURE_IDS, DEFAULT_QUICK_LOG, MAX_FAVORITES, QUICK_LOG_OPTIONS } from '@/features/featureCatalog';
import type { FeatureId } from '@/features/featureCatalog';

interface AppState {
  // Auth
  userId: string | null;
  isAuthenticated: boolean;

  // Selected baby
  selectedBabyId: string | null;
  selectedBaby: Baby | null;

  // All babies
  babies: Baby[];

  // Settings
  settings: AppSettings | null;

  // UI State
  nightMode: boolean;
  sidebarOpen: boolean;
  favoriteFeatureIds: FeatureId[];
  quickLogIds: FeatureId[];
  setQuickLogIds: (ids: FeatureId[]) => void;

  // Connectivity
  isOnline: boolean;
  hasPendingWrites: boolean;
  dataRefreshVersion: number;

  // Loading states
  isLoadingBabies: boolean;
  isLoadingSettings: boolean;

  // Actions
  setUserId: (userId: string | null) => void;
  setSelectedBabyId: (babyId: string | null) => void;
  setSelectedBaby: (baby: Baby | null) => void;
  setBabies: (babies: Baby[]) => void;
  setSettings: (settings: AppSettings | null) => void;
  setNightMode: (enabled: boolean) => void;
  setFavoriteFeatureIds: (featureIds: FeatureId[]) => void;
  toggleFavoriteFeature: (featureId: FeatureId) => void;
  toggleSidebar: () => void;
  updateNightModeFromSettings: () => void;
  setLoadingBabies: (loading: boolean) => void;
  setLoadingSettings: (loading: boolean) => void;
  setOnlineStatus: (online: boolean) => void;
  setPendingWrites: (pending: boolean) => void;
  requestDataRefresh: () => void;
  reset: () => void;
}

const initialState = {
  userId: null,
  isAuthenticated: false,
  selectedBabyId: null,
  selectedBaby: null,
  babies: [],
  settings: null,
  nightMode: false,
  sidebarOpen: false,
  favoriteFeatureIds: DEFAULT_FAVORITE_FEATURE_IDS,
  quickLogIds: DEFAULT_QUICK_LOG,
  isOnline: true,
  hasPendingWrites: false,
  dataRefreshVersion: 0,
  isLoadingBabies: true,
  isLoadingSettings: true,
};

function sanitizeFavoriteFeatureIds(featureIds: FeatureId[]): FeatureId[] {
  return Array.from(new Set(featureIds)).slice(0, MAX_FAVORITES);
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      ...initialState,

      setUserId: (userId) =>
        set({ userId, isAuthenticated: !!userId }),

      setSelectedBabyId: (babyId) => {
        const { babies } = get();
        const baby = babies.find((b) => b.id === babyId) || null;
        set({ selectedBabyId: babyId, selectedBaby: baby });
      },

      setSelectedBaby: (baby) =>
        set({ selectedBaby: baby, selectedBabyId: baby?.id || null }),

      setBabies: (babies) => {
        const { selectedBabyId } = get();
        let selectedBaby = babies.find((b) => b.id === selectedBabyId) || null;

        // If no baby is selected, select the active one or the first one
        if (!selectedBaby && babies.length > 0) {
          selectedBaby = babies.find((b) => b.isActive) || babies[0];
        }

        set({
          babies,
          selectedBaby,
          selectedBabyId: selectedBaby?.id || null,
          isLoadingBabies: false,
        });
      },

      setSettings: (settings) => {
        set({ settings, isLoadingSettings: false });
        get().updateNightModeFromSettings();
      },

      setNightMode: (enabled) => set({ nightMode: enabled }),

      setQuickLogIds: (ids) => {
        if (ids.length === DEFAULT_QUICK_LOG.length && new Set(ids).size === ids.length &&
            ids.every((id) => QUICK_LOG_OPTIONS.includes(id))) {
          set({ quickLogIds: ids });
        }
      },

      setFavoriteFeatureIds: (featureIds) =>
        set({ favoriteFeatureIds: sanitizeFavoriteFeatureIds(featureIds) }),

      toggleFavoriteFeature: (featureId) =>
        set((state) => ({
          favoriteFeatureIds: state.favoriteFeatureIds.includes(featureId)
            ? state.favoriteFeatureIds.filter((id) => id !== featureId)
            : sanitizeFavoriteFeatureIds([...state.favoriteFeatureIds, featureId]),
        })),

      toggleSidebar: () =>
        set((state) => ({ sidebarOpen: !state.sidebarOpen })),

      updateNightModeFromSettings: () => {
        const { settings } = get();
        if (settings) {
          const nightMode = isNightModeTime(settings);
          set({ nightMode });
        }
      },

      setLoadingBabies: (loading) => set({ isLoadingBabies: loading }),
      setLoadingSettings: (loading) => set({ isLoadingSettings: loading }),

      setOnlineStatus: (online) => set({ isOnline: online }),
      setPendingWrites: (pending) => set({ hasPendingWrites: pending }),
      requestDataRefresh: () =>
        set((state) => ({ dataRefreshVersion: state.dataRefreshVersion + 1 })),

      reset: () => set(initialState),
    }),
    {
      name: 'baby-track-store',
      version: 1,
      migrate: (previous) => {
        // Before v1 an empty list represented the default pins. Now users can unpin all.
        const saved = previous as Pick<AppState, 'selectedBabyId' | 'favoriteFeatureIds'>;
        return {
          selectedBabyId: saved.selectedBabyId,
          favoriteFeatureIds: saved.favoriteFeatureIds?.length ? saved.favoriteFeatureIds : DEFAULT_FAVORITE_FEATURE_IDS,
          quickLogIds: DEFAULT_QUICK_LOG,
        };
      },
      partialize: (state) => ({
        selectedBabyId: state.selectedBabyId,
        quickLogIds: state.quickLogIds,
        favoriteFeatureIds: state.favoriteFeatureIds,
      }),
    }
  )
);
