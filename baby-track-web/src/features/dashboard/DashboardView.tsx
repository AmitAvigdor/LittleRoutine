import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import type { TFunction } from 'i18next';
import { format, parseISO, differenceInMinutes, isToday as isTodayFns } from 'date-fns';
import { Header, NoBabiesHeader } from '@/components/layout/Header';
import { useAppStore } from '@/stores/appStore';
import { useHomeStore } from '@/stores/homeStore';
import {
  calculateBabyAge,
  getSuggestedBreastSide,
  getRoomTempExpirationMinutes,
} from '@/types';
import { MedicationFrequency } from '@/types/enums';
import { resolveFavoriteFeatures } from '@/features/featureCatalog';
import type { FeatureId } from '@/features/featureCatalog';
import {
  createSleepSession,
  startFeedingSession,
} from '@/lib/firestore';
import { useAuth } from '@/features/auth/AuthContext';
import { toast } from '@/stores/toastStore';
import {
  Baby,
  Moon,
  Leaf,
  Milk,
  Sun,
  ChevronRight,
  Pill,
  Circle,
  CheckCircle2,
  Droplets,
  Briefcase,
  Apple,
  LoaderCircle,
  Pencil,
  Undo2,
  Zap,
} from 'lucide-react';
import { clsx } from 'clsx';
import {
  buildSmartSuggestion,
  type SmartSuggestion,
  type SmartSuggestionActionKind,
} from './smartSuggestions';
import { formatSleepStartedAt, getLatestFeedingStatus } from './dashboardFormatting';
import { findNightSleepGroup, groupNightSleepSessions } from '@/features/sleep/sleepGrouping';
import { getSolidFoodTimelineTimestamp } from '@/features/nutrition/solidFoodUtils';
import { EditSessionModal } from '@/components/ui/EditSessionModal';
import {
  getLatestEditableActivity,
  type DashboardRecentActivity,
} from './recentActivity';
import {
  deleteDashboardRecentActivity,
  restoreDashboardRecentActivity,
} from './recentActivityActions';
import { UndoActivityDialog } from './UndoActivityDialog';

type DashboardIcon = React.ComponentType<React.SVGProps<SVGSVGElement>>;

const FEATURE_LABEL_KEYS: Record<FeatureId, string> = {
  feed: 'features.feed',
  pump: 'features.pump',
  sleep: 'features.sleep',
  diaper: 'features.diaper',
  bag: 'features.bag',
  'milk-stash': 'features.milkStash',
  stats: 'features.stats',
  play: 'features.play',
  walks: 'features.walks',
  growth: 'features.growth',
  'solid-foods': 'features.solidFoods',
  vaccinations: 'features.vaccinations',
  medicine: 'features.medicine',
  teething: 'features.teething',
  pediatrician: 'features.pediatrician',
  milestones: 'features.milestones',
};

// Format remaining time for countdown timers (e.g., "3:45:00" for 3h 45m remaining)
function formatRemainingTime(minutesRemaining: number): string {
  if (minutesRemaining <= 0) return '0:00';

  const hours = Math.floor(minutesRemaining / 60);
  const minutes = Math.floor(minutesRemaining % 60);
  const seconds = Math.floor((minutesRemaining * 60) % 60);

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

// Format elapsed time for active timers (e.g., "12:34" or "1:23:45")
function formatElapsedTime(
  startTime: string,
  isPaused?: boolean,
  pausedAt?: string | null,
  totalPausedDuration?: number,
  nowMs: number = Date.now(),
  elapsedOffsetSeconds: number = 0
): string {
  const start = new Date(startTime);
  const pausedDuration = totalPausedDuration || 0;

  let elapsedMs: number;
  if (isPaused && pausedAt) {
    // If paused, calculate time up to when it was paused
    const pauseTime = new Date(pausedAt);
    elapsedMs = pauseTime.getTime() - start.getTime() - (pausedDuration * 1000);
  } else {
    // If running, calculate from now
    elapsedMs = nowMs - start.getTime() - (pausedDuration * 1000);
  }

  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000) + elapsedOffsetSeconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

// Format duration for display (e.g., "2h 15m ago")
function formatTimeSince(timestamp: string, t: TFunction, now: Date = new Date()): string {
  const date = parseISO(timestamp);
  const minutes = differenceInMinutes(now, date);

  if (minutes < 1) return t('dashboard.justNow');
  if (minutes < 60) return t('dashboard.minutesAgo', { count: minutes });

  const hours = Math.floor(minutes / 60);
  const remainingMins = minutes % 60;

  if (hours < 24) {
    return remainingMins > 0
      ? t('dashboard.hoursMinutesAgo', { hours, minutes: remainingMins })
      : t('dashboard.hoursAgo', { hours });
  }

  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  return remainingHours > 0
    ? t('dashboard.daysHoursAgo', { days, hours: remainingHours })
    : t('dashboard.daysAgo', { days });
}

// Get urgency color based on time elapsed
function getUrgencyColor(timestamp: string, normalMinutes: number, warningMinutes: number): string {
  const minutes = differenceInMinutes(new Date(), parseISO(timestamp));
  if (minutes <= normalMinutes) return 'text-green-600';
  if (minutes <= warningMinutes) return 'text-yellow-600';
  return 'text-red-600';
}

function getSleepWakeTime(session: { startTime: string; duration: number }): string {
  return new Date(parseISO(session.startTime).getTime() + session.duration * 1000).toISOString();
}

function formatMedicineLastGiven(timestamp: string | null, t: TFunction): string {
  if (!timestamp) return t('dashboard.never');
  return format(parseISO(timestamp), 'MMM d, yyyy HH:mm');
}

// Get max doses per day based on frequency
function getMaxDosesPerDay(frequency: MedicationFrequency): number | null {
  switch (frequency) {
    case 'oneTime':
      return 1;
    case 'onceDaily':
      return 1;
    case 'twiceDaily':
      return 2;
    case 'threeTimesDaily':
      return 3;
    case 'fourTimesDaily':
      return 4;
    case 'asNeeded':
    case 'everyHours':
      return null;
    default:
      return null;
  }
}

interface StatusCardProps {
  title: string;
  Icon: DashboardIcon;
  iconBg: string;
  timeSince: string | null;
  subtitle?: string;
  urgencyColor?: string;
  onClick?: () => void;
}

const StatusCard = memo(function StatusCard({ title, Icon, iconBg, timeSince, subtitle, urgencyColor, onClick }: StatusCardProps) {
  const { t } = useTranslation();

  return (
    <button
      className="w-full flex items-center gap-4 p-4 bg-white rounded-2xl shadow-sm hover:shadow-md transition-all active:scale-[0.98] border border-gray-100"
      onClick={onClick}
    >
      <div
        className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 shadow-sm"
        style={{ backgroundColor: iconBg }}
      >
        <Icon className="w-5 h-5 text-white" />
      </div>
      <div className="flex-1 min-w-0 text-left">
        <p className="text-xs font-medium text-gray-400 uppercase tracking-wide">{title}</p>
        {timeSince ? (
          <p className={clsx('text-lg font-bold', urgencyColor || 'text-gray-900')}>
            {timeSince}
          </p>
        ) : (
          <p className="text-sm text-gray-400 italic">{t('dashboard.noDataYet')}</p>
        )}
        {subtitle && timeSince && <p className="text-xs text-gray-500 truncate mt-0.5">{subtitle}</p>}
      </div>
      <ChevronRight className="w-5 h-5 text-gray-300 flex-shrink-0" />
    </button>
  );
});

interface QuickActionProps {
  label: string;
  Icon: DashboardIcon;
  color: string;
  onClick: () => void;
}

const QuickAction = memo(function QuickAction({ label, Icon, color, onClick }: QuickActionProps) {
  return (
    <button
      onClick={onClick}
      className="flex flex-col items-center gap-1.5 p-3 rounded-2xl bg-white shadow-sm border border-gray-100 hover:shadow-lg transition-all hover:scale-105 active:scale-95"
    >
      <div
        className="w-11 h-11 rounded-xl flex items-center justify-center shadow-sm"
        style={{
          background: `linear-gradient(135deg, ${color} 0%, ${color}cc 100%)`,
        }}
      >
        <Icon className="w-5 h-5 text-white" />
      </div>
      <span className="text-[11px] font-semibold text-gray-700">{label}</span>
    </button>
  );
});

interface ActiveTimerCardProps {
  icon: React.ReactNode;
  iconBg: string;
  title: string;
  subtitle: string;
  elapsedTime: string;
  isPaused?: boolean;
  isCountdown?: boolean;
  isExpiringSoon?: boolean;
  onClick: () => void;
}

const ActiveTimerCard = memo(function ActiveTimerCard({ icon, iconBg, title, subtitle, elapsedTime, isPaused, isCountdown, isExpiringSoon, onClick }: ActiveTimerCardProps) {
  const { t } = useTranslation();

  return (
    <button
      onClick={onClick}
      className={clsx(
        'flex items-center gap-4 p-4 rounded-2xl shadow-sm hover:shadow-md transition-all active:scale-[0.98] w-full border',
        isPaused ? 'bg-yellow-50 border-yellow-200' :
        isCountdown && isExpiringSoon ? 'bg-red-50 border-red-200' :
        isCountdown ? 'bg-orange-50 border-orange-200' :
        'bg-white border-green-200'
      )}
    >
      <div
        className="w-14 h-14 rounded-xl flex items-center justify-center flex-shrink-0 relative shadow-sm"
        style={{ backgroundColor: iconBg }}
      >
        {icon}
        {/* Indicator based on state */}
        {isCountdown && isExpiringSoon && (
          <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 rounded-full animate-pulse ring-2 ring-white" />
        )}
        {isCountdown && !isExpiringSoon && (
          <span className="absolute -top-1 -right-1 w-4 h-4 bg-orange-500 rounded-full ring-2 ring-white" />
        )}
        {!isCountdown && !isPaused && (
          <span className="absolute -top-1 -right-1 w-4 h-4 bg-green-500 rounded-full animate-pulse ring-2 ring-white" />
        )}
        {!isCountdown && isPaused && (
          <span className="absolute -top-1 -right-1 w-4 h-4 bg-yellow-500 rounded-full ring-2 ring-white" />
        )}
      </div>
      <div className="flex-1 min-w-0 text-left">
        <p className="text-base font-semibold text-gray-900">{title}</p>
        <p className="text-sm text-gray-500">{subtitle}</p>
      </div>
      <div className="text-right flex-shrink-0">
        <p className={clsx(
          'text-2xl font-bold font-mono',
          isCountdown && isExpiringSoon ? 'text-red-600' :
          isCountdown ? 'text-orange-600' :
          'text-gray-900'
        )}>{elapsedTime}</p>
        {isPaused && <p className="text-xs text-yellow-600 font-semibold">{t('dashboard.paused')}</p>}
        {isCountdown && !isExpiringSoon && <p className="text-xs text-orange-600 font-semibold">{t('dashboard.timeLeft')}</p>}
        {isCountdown && isExpiringSoon && <p className="text-xs text-red-600 font-semibold">{t('dashboard.expiring')}</p>}
      </div>
    </button>
  );
});

interface TodoItemProps {
  Icon: DashboardIcon;
  iconBg: string;
  title: string;
  subtitle: string;
  done: boolean;
  onClick: () => void;
}

const TodoItem = memo(function TodoItem({ Icon, iconBg, title, subtitle, done, onClick }: TodoItemProps) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'flex items-center gap-4 w-full p-4 rounded-2xl transition-all border',
        done
          ? 'bg-green-50/50 border-green-100'
          : 'bg-white shadow-sm hover:shadow-md border-gray-100'
      )}
    >
      <div
        className={clsx(
          'w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 shadow-sm',
          done && 'opacity-60'
        )}
        style={{ backgroundColor: iconBg }}
      >
        <Icon className="w-5 h-5 text-white" />
      </div>
      <div className="flex-1 text-left min-w-0">
        <p className={clsx('font-semibold text-sm', done ? 'text-gray-400 line-through' : 'text-gray-900')}>
          {title}
        </p>
        <p className={clsx('text-xs truncate mt-0.5', done ? 'text-gray-400' : 'text-gray-500')}>{subtitle}</p>
      </div>
      {done ? (
        <CheckCircle2 className="w-6 h-6 text-green-500 flex-shrink-0" />
      ) : (
        <Circle className="w-6 h-6 text-gray-300 flex-shrink-0" />
      )}
    </button>
  );
});

interface ActiveTimerInfo {
  id: string;
  type: 'feeding' | 'pump' | 'sleep' | 'milk';
  title: string;
  subtitle: string;
  startTime: string;
  isPaused?: boolean;
  pausedAt?: string | null;
  totalPausedDuration?: number;
  elapsedOffsetSeconds?: number;
  icon: React.ReactNode;
  iconBg: string;
  route: string;
  isCountdown?: boolean;
}

function buildTimerPresentation(timer: ActiveTimerInfo, nowMs: number, t: TFunction) {
  const minutesRemaining = timer.isCountdown
    ? getRoomTempExpirationMinutes(timer.startTime)
    : 0;

  const isExpiringSoon = !!timer.isCountdown && minutesRemaining <= 30;

  return {
    iconBg: timer.isCountdown && isExpiringSoon ? '#f44336' : timer.iconBg,
    subtitle: timer.isCountdown
      ? (minutesRemaining <= 0 ? t('dashboard.expired') : t('dashboard.remaining', { value: timer.subtitle }))
      : timer.subtitle,
    elapsedTime: timer.isCountdown
      ? formatRemainingTime(minutesRemaining)
      : formatElapsedTime(
          timer.startTime,
          timer.isPaused,
          timer.pausedAt,
          timer.totalPausedDuration,
          nowMs,
          timer.elapsedOffsetSeconds
        ),
    isExpiringSoon,
  };
}

const LiveTimerCard = memo(function LiveTimerCard({ timer, onClick }: { timer: ActiveTimerInfo; onClick: () => void }) {
  const { t } = useTranslation();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const presentation = useMemo(() => buildTimerPresentation(timer, nowMs, t), [timer, nowMs, t]);

  useEffect(() => {
    if (timer.isPaused && !timer.isCountdown) {
      return;
    }

    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    return () => window.clearInterval(interval);
  }, [timer.isCountdown, timer.isPaused]);

  return (
    <ActiveTimerCard
      icon={timer.icon}
      iconBg={presentation.iconBg}
      title={timer.title}
      subtitle={presentation.subtitle}
      elapsedTime={presentation.elapsedTime}
      isPaused={timer.isPaused}
      isCountdown={timer.isCountdown}
      isExpiringSoon={presentation.isExpiringSoon}
      onClick={onClick}
    />
  );
});

function getSmartSuggestionIcon(kind: SmartSuggestion['kind']) {
  switch (kind) {
    case 'feeding':
      return <Milk className="w-5 h-5 text-white" />;
    case 'sleep':
      return <Moon className="w-5 h-5 text-white" />;
    case 'diaper':
      return <Leaf className="w-5 h-5 text-white" />;
    case 'learning':
    default:
      return <Sun className="w-5 h-5 text-white" />;
  }
}

function getSmartSuggestionStyles(kind: SmartSuggestion['kind'], isOverdue: boolean) {
  if (kind === 'feeding') {
    return {
      card: isOverdue ? 'from-rose-50 via-white to-pink-50 border-rose-200' : 'from-pink-50 via-white to-rose-50 border-pink-100',
      iconBg: isOverdue ? '#e11d48' : '#ec4899',
      badge: isOverdue ? 'bg-rose-100 text-rose-700' : 'bg-pink-100 text-pink-700',
      button: 'bg-pink-600 hover:bg-pink-700',
    };
  }

  if (kind === 'sleep') {
    return {
      card: isOverdue ? 'from-indigo-50 via-white to-sky-50 border-indigo-200' : 'from-sky-50 via-white to-indigo-50 border-sky-100',
      iconBg: isOverdue ? '#4f46e5' : '#3b82f6',
      badge: isOverdue ? 'bg-indigo-100 text-indigo-700' : 'bg-sky-100 text-sky-700',
      button: 'bg-indigo-600 hover:bg-indigo-700',
    };
  }

  if (kind === 'diaper') {
    return {
      card: isOverdue ? 'from-emerald-50 via-white to-lime-50 border-emerald-200' : 'from-green-50 via-white to-emerald-50 border-green-100',
      iconBg: isOverdue ? '#059669' : '#22c55e',
      badge: isOverdue ? 'bg-emerald-100 text-emerald-700' : 'bg-green-100 text-green-700',
      button: 'bg-emerald-600 hover:bg-emerald-700',
    };
  }

  return {
    card: 'from-slate-50 via-white to-gray-50 border-slate-100',
    iconBg: '#94a3b8',
    badge: 'bg-slate-100 text-slate-700',
    button: 'bg-slate-600 hover:bg-slate-700',
  };
}

interface RecentActivityPresentation {
  label: string;
  timeSince: string;
  Icon: DashboardIcon;
  iconBg: string;
}

function getRecentActivityPresentation(
  activity: DashboardRecentActivity,
  t: TFunction,
  now: Date
): RecentActivityPresentation {
  const timeSince = formatTimeSince(activity.timestamp, t, now);

  switch (activity.sessionType) {
    case 'breastfeeding':
      return { label: t('activity.breastfeeding'), timeSince, Icon: Baby, iconBg: '#e91e63' };
    case 'pump':
      return { label: t('activity.pumping'), timeSince, Icon: Droplets, iconBg: '#2196f3' };
    case 'bottle':
      return { label: t('activity.bottle'), timeSince, Icon: Milk, iconBg: '#ec4899' };
    case 'sleep':
      return {
        label: activity.session.type === 'night' ? t('activity.nightSleep') : t('activity.nap'),
        timeSince,
        Icon: Moon,
        iconBg: '#3f51b5',
      };
    case 'diaper':
      return {
        label: activity.session.type === 'wet' ? t('activity.wetDiaper') : t('activity.fullDiaper'),
        timeSince,
        Icon: Leaf,
        iconBg: '#4caf50',
      };
  }
}

const SmartSuggestionCard = memo(function SmartSuggestionCard({
  suggestion,
  actionLabel,
  actionBusy,
  onAction,
  recentActivity,
  undoBusy,
  onEditRecent,
  onUndoRecent,
}: {
  suggestion: SmartSuggestion;
  actionLabel: string | null;
  actionBusy: boolean;
  onAction?: () => void;
  recentActivity: RecentActivityPresentation | null;
  undoBusy: boolean;
  onEditRecent?: () => void;
  onUndoRecent?: () => void;
}) {
  const { t } = useTranslation();
  const styles = getSmartSuggestionStyles(suggestion.kind, suggestion.isOverdue);
  const RecentActivityIcon = recentActivity?.Icon;

  return (
    <div className={clsx('rounded-3xl border bg-gradient-to-br p-5 shadow-sm', styles.card)}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={clsx('relative w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm flex-shrink-0', suggestion.isOverdue && 'animate-pulse')}
            style={{ backgroundColor: styles.iconBg }}
          >
            {getSmartSuggestionIcon(suggestion.kind)}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">{t('dashboard.smartSuggestion')}</span>
              <span className={clsx('text-[11px] font-semibold px-2.5 py-1 rounded-full', styles.badge)}>
                {suggestion.isOverdue ? t('dashboard.overdue') : suggestion.kind === 'learning' ? t('dashboard.learning') : t('dashboard.onDeck')}
              </span>
            </div>
            <h3 className="text-xl font-bold text-gray-900 mt-2">{suggestion.title}</h3>
            <p className="text-sm text-gray-700 mt-1">{suggestion.message}</p>
            <p className="text-xs text-gray-500 mt-2 max-w-xl">{suggestion.detail}</p>
          </div>
        </div>
        {suggestion.isOverdue && (
          <span className="w-3 h-3 rounded-full bg-rose-400 ring-4 ring-rose-100 animate-pulse flex-shrink-0 mt-2" />
        )}
      </div>

      {actionLabel && onAction && (
        <div className="mt-4">
          <button
            onClick={onAction}
            disabled={actionBusy}
            className={clsx(
              'flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl px-5 py-3.5 text-base font-bold text-white shadow-md transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60',
              styles.button
            )}
          >
            {actionBusy ? (
              <LoaderCircle className="h-5 w-5 animate-spin" />
            ) : (
              <Zap className="h-5 w-5" />
            )}
            <span>{actionBusy ? t('common.working') : actionLabel}</span>
          </button>
        </div>
      )}

      {recentActivity && (
        <div className="mt-4 flex items-center gap-3 border-t border-gray-200/70 pt-4">
          <div
            className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl shadow-sm"
            style={{ backgroundColor: recentActivity.iconBg }}
          >
            {RecentActivityIcon && <RecentActivityIcon className="h-4 w-4 text-white" />}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-gray-500">{t('dashboard.recentActivity')}</p>
            <p className="truncate text-sm font-semibold text-gray-900">
              {recentActivity.label} <span className="font-normal text-gray-500">· {recentActivity.timeSince}</span>
            </p>
          </div>
          <div className="flex flex-shrink-0 items-center gap-2" dir="ltr">
            <button
              type="button"
              onClick={onEditRecent}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 shadow-sm transition-colors hover:bg-gray-50 active:scale-95"
              aria-label={t('dashboard.quickEdit')}
              title={t('dashboard.quickEdit')}
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onUndoRecent}
              disabled={undoBusy}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-rose-200 bg-white text-rose-600 shadow-sm transition-colors hover:bg-rose-50 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              aria-label={t('dashboard.undoLast')}
              title={t('dashboard.undoLast')}
            >
              {undoBusy ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <Undo2 className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

export function DashboardView() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const selectedBaby = useAppStore((state) => state.selectedBaby);
  const babies = useAppStore((state) => state.babies);
  const settings = useAppStore((state) => state.settings);
  const favoriteFeatureIds = useAppStore((state) => state.favoriteFeatureIds);
  const feedingSessions = useHomeStore((state) => state.feedingSessions);
  const pumpSessions = useHomeStore((state) => state.pumpSessions);
  const bottleSessions = useHomeStore((state) => state.bottleSessions);
  const solidFoods = useHomeStore((state) => state.solidFoods);
  const sleepSessions = useHomeStore((state) => state.sleepSessions);
  const diaperChanges = useHomeStore((state) => state.diaperChanges);
  const medicines = useHomeStore((state) => state.medicines);
  const medicineLogs = useHomeStore((state) => state.medicineLogs);
  const milkStash = useHomeStore((state) => state.milkStash);
  const upsertFeedingSession = useHomeStore((state) => state.upsertFeedingSession);
  const removeFeedingSession = useHomeStore((state) => state.removeFeedingSession);
  const upsertPumpSession = useHomeStore((state) => state.upsertPumpSession);
  const removePumpSession = useHomeStore((state) => state.removePumpSession);
  const upsertBottleSession = useHomeStore((state) => state.upsertBottleSession);
  const removeBottleSession = useHomeStore((state) => state.removeBottleSession);
  const upsertSleepSession = useHomeStore((state) => state.upsertSleepSession);
  const removeSleepSession = useHomeStore((state) => state.removeSleepSession);
  const addOptimisticDiaperChange = useHomeStore((state) => state.addOptimisticDiaperChange);
  const removeDiaperChange = useHomeStore((state) => state.removeDiaperChange);
  const [smartActionBusy, setSmartActionBusy] = useState<SmartSuggestionActionKind | null>(null);
  const [editingActivity, setEditingActivity] = useState<DashboardRecentActivity | null>(null);
  const [undoConfirmationActivity, setUndoConfirmationActivity] =
    useState<DashboardRecentActivity | null>(null);
  const [undoBusyId, setUndoBusyId] = useState<string | null>(null);
  const [suggestionNowMs, setSuggestionNowMs] = useState(() => Date.now());

  useEffect(() => {
    const refreshSuggestionClock = () => setSuggestionNowMs(Date.now());
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshSuggestionClock();
      }
    };
    const interval = window.setInterval(refreshSuggestionClock, 60 * 1000);

    window.addEventListener('focus', refreshSuggestionClock);
    document.addEventListener('visibilitychange', refreshWhenVisible);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshSuggestionClock);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, []);

  // Get all active timers
  const activeTimers = useMemo(() => {
    const timers: ActiveTimerInfo[] = [];

    // Active breastfeeding
    feedingSessions.filter(s => s.isActive).forEach(s => {
      timers.push({
        id: s.id,
        type: 'feeding',
        title: t('activity.breastfeeding'),
        subtitle: s.breastSide === 'left' ? t('activity.leftSide') : t('activity.rightSide'),
        startTime: s.startTime,
        isPaused: s.isPaused,
        pausedAt: s.pausedAt,
        totalPausedDuration: s.totalPausedDuration,
        icon: <Baby className="w-6 h-6 text-white" />,
        iconBg: '#e91e63',
        route: '/feed',
      });
    });

    // Active pump
    pumpSessions.filter(s => s.isActive).forEach(s => {
      timers.push({
        id: s.id,
        type: 'pump',
        title: t('activity.pumping'),
        subtitle:
          s.side === 'both'
            ? t('activity.bothSides')
            : s.side === 'left'
              ? t('activity.leftSide')
              : t('activity.rightSide'),
        startTime: s.startTime,
        isPaused: s.isPaused,
        pausedAt: s.pausedAt,
        totalPausedDuration: s.totalPausedDuration,
        icon: <Droplets className="w-6 h-6 text-white" />,
        iconBg: '#9c27b0',
        route: '/more/pump',
      });
    });

    // Active sleep
    sleepSessions.filter(s => s.isActive).forEach(s => {
      const nightGroup = s.type === 'night' ? findNightSleepGroup(sleepSessions, s.id) : null;
      timers.push({
        id: s.id,
        type: 'sleep',
        title: t('activity.sleeping'),
        subtitle: `${s.type === 'night' ? t('activity.night') : t('activity.nap')} · ${formatSleepStartedAt(nightGroup?.startTime ?? s.startTime, i18n.language)}`,
        startTime: s.startTime,
        elapsedOffsetSeconds: nightGroup?.completedDuration ?? 0,
        icon: <Moon className="w-6 h-6 text-white" />,
        iconBg: '#3f51b5',
        route: '/sleep',
      });
    });

    // Milk on the go (countdown timer)
    milkStash.filter(s => s.isInUse && s.inUseStartDate).forEach(s => {
      timers.push({
        id: s.id,
        type: 'milk',
        title: t('activity.milkOnTheGo'),
        subtitle: `${s.volume} ${s.volumeUnit}`,
        startTime: s.inUseStartDate!,
        icon: <Briefcase className="w-6 h-6 text-white" />,
        iconBg: '#ff9800',
        route: '/more/milk-stash',
        isCountdown: true,
      });
    });

    // Sort by start time (oldest first - they've been running longest)
    timers.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());

    return timers;
  }, [feedingSessions, pumpSessions, sleepSessions, milkStash, t]);

  const { features: favoriteFeatures, usesDefault: usesDefaultFavorites } = useMemo(
    () => resolveFavoriteFeatures(favoriteFeatureIds, settings?.feedingTypePreference),
    [favoriteFeatureIds, settings?.feedingTypePreference]
  );

  const translatedFavoriteFeatures = useMemo(
    () =>
      favoriteFeatures.map((feature) => ({
        ...feature,
        label:
          feature.id === 'feed' && settings?.feedingTypePreference === 'formula'
            ? t('features.formulaFeed')
            : t(FEATURE_LABEL_KEYS[feature.id]),
      })),
    [favoriteFeatures, settings?.feedingTypePreference, t]
  );

  const lastFeeding = useMemo(
    () => getLatestFeedingStatus(feedingSessions, bottleSessions, solidFoods, i18n.language),
    [feedingSessions, bottleSessions, solidFoods, t]
  );

  // Get last diaper change
  const lastDiaper = useMemo(() => {
    if (diaperChanges.length === 0) return null;
    const latest = diaperChanges[0]; // Already sorted by timestamp desc
    // Handle legacy types (dirty, both) as "full"
    const displayType = latest.type === 'wet' ? 'wet' : 'full';
    return {
      timestamp: latest.timestamp,
      type: displayType,
      details: displayType === 'wet' ? t('activity.wetDiaper') : t('activity.fullDiaper'),
    };
  }, [diaperChanges, t]);

  // Get current sleep status
  const sleepStatus = useMemo(() => {
    // Check if there's an active sleep session
    const activeSleep = sleepSessions.find((s) => s.isActive);
    if (activeSleep) {
      const nightGroup = activeSleep.type === 'night'
        ? findNightSleepGroup(sleepSessions, activeSleep.id)
        : null;
      const typeLabel = activeSleep.type === 'night' ? t('activity.night') : t('activity.nap');
      return {
        isAsleep: true,
        timestamp: activeSleep.startTime,
        type: activeSleep.type,
        details: t('dashboard.sleepInProgress', {
          type: typeLabel,
          time: formatSleepStartedAt(nightGroup?.startTime ?? activeSleep.startTime, i18n.language),
        }),
      };
    }

    // Get the most recent completed sleep
    const completedSleep = sleepSessions
      .filter((s) => !s.isActive && s.duration > 0)
      .sort((a, b) => new Date(getSleepWakeTime(b)).getTime() - new Date(getSleepWakeTime(a)).getTime());
    if (completedSleep.length === 0) return null;

    const latest = completedSleep[0];
    const wakeTime = getSleepWakeTime(latest);
    const typeLabel = latest.type === 'night' ? t('activity.night') : t('activity.nap');
    return {
      isAsleep: false,
      timestamp: wakeTime,
      type: latest.type,
      details: t('dashboard.wokeAtFrom', {
        time: format(parseISO(wakeTime), 'h:mm a'),
        type: typeLabel.toLowerCase(),
      }),
    };
  }, [sleepSessions, t]);

  // Get medicine todo items
  const medicineTodos = useMemo(() => {
    const activeMeds = medicines.filter(m => m.isActive && m.frequency !== 'asNeeded');
    return activeMeds.map((medicine) => {
      const logs = medicineLogs[medicine.id] || [];
      const todayLogs = logs.filter((log) => isTodayFns(parseISO(log.timestamp)));
      const maxDoses = getMaxDosesPerDay(medicine.frequency);
      const dosesGiven = todayLogs.length;
      const isComplete = maxDoses !== null ? dosesGiven >= maxDoses : false;
      const lastGivenAt = logs[0]?.timestamp ?? null;

      return {
        id: medicine.id,
        medicine,
        dosesGiven,
        maxDoses,
        isComplete,
        lastGivenAt,
      };
    });
  }, [medicines, medicineLogs]);

  const feedingStatusCard = useMemo(() => ({
    title: t('dashboard.lastFeeding'),
    Icon: lastFeeding?.type === 'bottle' ? Milk : lastFeeding?.type === 'solid' ? Apple : Baby,
    iconBg: lastFeeding?.type === 'solid' ? '#4caf50' : '#e91e63',
    timeSince: lastFeeding ? formatTimeSince(lastFeeding.timestamp, t) : null,
    subtitle: lastFeeding?.details,
    urgencyColor: lastFeeding ? getUrgencyColor(lastFeeding.timestamp, 120, 180) : undefined,
    route: '/feed',
  }), [lastFeeding, t, suggestionNowMs]);

  const sleepStatusCard = useMemo(() => ({
    title: sleepStatus?.isAsleep ? t('dashboard.sleeping') : t('dashboard.lastWokeUp'),
    Icon: sleepStatus?.isAsleep ? Moon : Sun,
    iconBg: sleepStatus?.isAsleep ? '#3f51b5' : '#ff9800',
    timeSince: sleepStatus ? formatTimeSince(sleepStatus.timestamp, t) : null,
    subtitle: sleepStatus?.details,
    urgencyColor:
      sleepStatus && !sleepStatus.isAsleep
        ? getUrgencyColor(sleepStatus.timestamp, 120, 180)
        : undefined,
    route: '/sleep',
  }), [sleepStatus, t, suggestionNowMs]);

  const diaperStatusCard = useMemo(() => ({
    title: t('dashboard.lastDiaper'),
    Icon: Leaf,
    iconBg: '#4caf50',
    timeSince: lastDiaper ? formatTimeSince(lastDiaper.timestamp, t) : null,
    subtitle: lastDiaper?.details,
    urgencyColor: lastDiaper ? getUrgencyColor(lastDiaper.timestamp, 120, 180) : undefined,
    route: '/diaper',
  }), [lastDiaper, t, suggestionNowMs]);

  const todaySummary = useMemo(() => ({
    feedings:
      feedingSessions.filter((s) => !s.isActive && isToday(s.startTime)).length +
      bottleSessions.filter((s) => isToday(s.timestamp)).length +
      solidFoods.filter((food) => isToday(getSolidFoodTimelineTimestamp(food))).length,
    sleeps:
      sleepSessions.filter((s) => !s.isActive && s.endTime && s.type === 'nap' && isToday(s.startTime)).length +
      groupNightSleepSessions(sleepSessions).filter(
        (group) => !group.isActive && group.endTime && isToday(group.endTime)
      ).length,
    diapers: diaperChanges.filter((c) => isToday(c.timestamp)).length,
  }), [feedingSessions, bottleSessions, solidFoods, sleepSessions, diaperChanges]);

  const smartSuggestion = useMemo(
    () =>
      buildSmartSuggestion({
        feedingSessions,
        bottleSessions,
        sleepSessions,
        diaperChanges,
        feedingTypePreference: settings?.feedingTypePreference,
        hasActiveFeeding: feedingSessions.some((session) => session.isActive),
        hasActiveSleep: sleepSessions.some((session) => session.isActive),
        now: new Date(suggestionNowMs),
        language: i18n.language,
      }),
    [
      feedingSessions,
      bottleSessions,
      sleepSessions,
      diaperChanges,
      settings?.feedingTypePreference,
      suggestionNowMs,
      t,
    ]
  );

  const latestEditableActivity = useMemo(
    () =>
      getLatestEditableActivity({
        feedingSessions,
        pumpSessions,
        bottleSessions,
        sleepSessions,
        diaperChanges,
      }),
    [feedingSessions, pumpSessions, bottleSessions, sleepSessions, diaperChanges]
  );

  const recentActivityPresentation = useMemo(
    () =>
      latestEditableActivity
        ? getRecentActivityPresentation(latestEditableActivity, t, new Date(suggestionNowMs))
        : null,
    [latestEditableActivity, suggestionNowMs, t]
  );

  const smartSuggestionActionLabel = useMemo(() => {
    switch (smartSuggestion?.actionKind) {
      case 'start-feeding':
        return smartSuggestion.actionLabel
          ? t('dashboard.startFeedFirst')
          : t('dashboard.startFeed');
      case 'open-feed':
        return t('dashboard.logBottle');
      case 'start-sleep':
        return smartSuggestion?.sleepType === 'night' ? t('dashboard.startBedtime') : t('dashboard.startNap');
      case 'check-diaper':
        return t('dashboard.checkNow');
      default:
        return null;
    }
  }, [smartSuggestion?.actionKind, smartSuggestion?.actionLabel, smartSuggestion?.sleepType, t]);

  const handleSmartSuggestionAction = useCallback(async () => {
    if (!smartSuggestion?.actionKind) {
      return;
    }

    if (smartSuggestion.actionKind === 'open-feed') {
      navigate('/feed');
      return;
    }

    if (smartSuggestion.actionKind === 'check-diaper') {
      navigate('/diaper');
      return;
    }

    if (!user || !selectedBaby) {
      return;
    }

    setSmartActionBusy(smartSuggestion.actionKind);
    let optimisticFeedingId: string | null = null;
    let optimisticSleepId: string | null = null;

    try {
      if (smartSuggestion.actionKind === 'start-feeding') {
        optimisticFeedingId = `optimistic-feeding-${Date.now()}`;
        const startTime = new Date().toISOString();
        upsertFeedingSession({
          id: optimisticFeedingId,
          babyId: selectedBaby.id,
          userId: user.uid,
          date: startTime.split('T')[0],
          duration: 0,
          breastSide: getSuggestedBreastSide(feedingSessions, pumpSessions),
          startTime,
          endTime: null,
          isActive: true,
          isPaused: false,
          pausedAt: null,
          totalPausedDuration: 0,
          notes: null,
          babyMood: null,
          momMood: null,
          loggedBy: null,
          createdAt: startTime,
          updatedAt: startTime,
        });
        await startFeedingSession(selectedBaby.id, user.uid, {
          startTime,
          breastSide: getSuggestedBreastSide(feedingSessions, pumpSessions),
        });
        removeFeedingSession(optimisticFeedingId);
        toast.success(
          smartSuggestion.sleepType === 'night'
            ? t('dashboard.feedingStartedBedtime')
            : t('dashboard.feedingStarted')
        );
        navigate('/feed');
        return;
      }

      if (smartSuggestion.actionKind === 'start-sleep') {
        const sleepType = smartSuggestion.sleepType === 'night' ? 'night' : 'nap';
        optimisticSleepId = `optimistic-sleep-${Date.now()}`;
        const startTime = new Date().toISOString();
        upsertSleepSession({
          id: optimisticSleepId,
          babyId: selectedBaby.id,
          userId: user.uid,
          date: startTime.split('T')[0],
          duration: 0,
          startTime,
          endTime: null,
          type: sleepType,
          isActive: true,
          notes: null,
          babyMood: null,
          createdAt: startTime,
          updatedAt: startTime,
        });
        await createSleepSession(selectedBaby.id, user.uid, {
          startTime,
          type: sleepType,
        });
        removeSleepSession(optimisticSleepId);
        toast.success(sleepType === 'night' ? t('dashboard.nightSleepStarted') : t('dashboard.napStarted'));
        navigate('/sleep');
      }
    } catch (error) {
      if (optimisticFeedingId) {
        removeFeedingSession(optimisticFeedingId);
      }
      if (optimisticSleepId) {
        removeSleepSession(optimisticSleepId);
      }
      console.error('Error handling smart suggestion action:', error);
      toast.error(t('dashboard.suggestionFailed'));
    } finally {
      setSmartActionBusy(null);
    }
  }, [
    feedingSessions,
    navigate,
    pumpSessions,
    removeFeedingSession,
    removeSleepSession,
    selectedBaby,
    smartSuggestion?.actionKind,
    smartSuggestion?.sleepType,
    t,
    upsertFeedingSession,
    upsertSleepSession,
    user,
  ]);

  const upsertRecentActivity = useCallback((activity: DashboardRecentActivity) => {
    if (useHomeStore.getState().activeBabyId !== activity.session.babyId) return;

    switch (activity.sessionType) {
      case 'breastfeeding':
        upsertFeedingSession(activity.session);
        break;
      case 'pump':
        upsertPumpSession(activity.session);
        break;
      case 'bottle':
        upsertBottleSession(activity.session);
        break;
      case 'sleep':
        upsertSleepSession(activity.session);
        break;
      case 'diaper':
        addOptimisticDiaperChange(activity.session);
        break;
    }
  }, [
    addOptimisticDiaperChange,
    upsertBottleSession,
    upsertFeedingSession,
    upsertPumpSession,
    upsertSleepSession,
  ]);

  const removeRecentActivity = useCallback((activity: DashboardRecentActivity) => {
    switch (activity.sessionType) {
      case 'breastfeeding':
        removeFeedingSession(activity.session.id);
        break;
      case 'pump':
        removePumpSession(activity.session.id);
        break;
      case 'bottle':
        removeBottleSession(activity.session.id);
        break;
      case 'sleep':
        removeSleepSession(activity.session.id);
        break;
      case 'diaper':
        removeDiaperChange(activity.session.id);
        break;
    }
  }, [
    removeBottleSession,
    removeDiaperChange,
    removeFeedingSession,
    removePumpSession,
    removeSleepSession,
  ]);

  const restoreRecentActivity = useCallback(async (activity: DashboardRecentActivity) => {
    try {
      const restoredActivity = await restoreDashboardRecentActivity(activity);
      upsertRecentActivity(restoredActivity);
      toast.success(t('dashboard.activityRestored'));
    } catch (error) {
      console.error('Error restoring recent dashboard activity:', error);
      toast.error(t('dashboard.restoreFailed'));
    }
  }, [t, upsertRecentActivity]);

  const handleUndoLatestActivity = useCallback(async (activity: DashboardRecentActivity) => {
    if (undoBusyId) return;

    setUndoBusyId(activity.session.id);
    setEditingActivity((current) =>
      current?.session.id === activity.session.id ? null : current
    );
    removeRecentActivity(activity);

    try {
      await deleteDashboardRecentActivity(activity);

      toast.withUndo(
        t('dashboard.activityUndone'),
        () => {
          void restoreRecentActivity(activity);
        },
        7000,
        t('common.restore')
      );
    } catch (error) {
      upsertRecentActivity(activity);
      console.error('Error undoing recent dashboard activity:', error);
      toast.error(t('dashboard.undoFailed'));
    } finally {
      setUndoBusyId(null);
      setUndoConfirmationActivity(null);
    }
  }, [
    removeRecentActivity,
    restoreRecentActivity,
    t,
    undoBusyId,
    upsertRecentActivity,
  ]);

  const primaryTimer = activeTimers[0] ?? null;
  const primaryActionLabel = primaryTimer
    ? t('dashboard.continueActivity', { activity: primaryTimer.title })
    : smartSuggestionActionLabel ?? t('dashboard.openFeeding');
  const primaryActionBusy = !primaryTimer && smartActionBusy === smartSuggestion?.actionKind;
  const handlePrimaryAction = useCallback(() => {
    if (primaryTimer) {
      navigate(primaryTimer.route);
      return;
    }
    if (smartSuggestion?.actionKind) {
      void handleSmartSuggestionAction();
      return;
    }
    navigate('/feed');
  }, [handleSmartSuggestionAction, navigate, primaryTimer, smartSuggestion?.actionKind]);

  if (babies.length === 0) {
    return <NoBabiesHeader />;
  }

  // Calculate baby's age
  const babyAge = selectedBaby?.birthDate ? calculateBabyAge(selectedBaby.birthDate, i18n.language) : null;

  // Count incomplete medicine todos
  const incompleteMedicineTodos = medicineTodos.filter(t => !t.isComplete);

  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100">
      <Header title={t('nav.home')} subtitle={babyAge?.text} />

      <div className="px-4 py-4 space-y-5">
        {/* Active Timers */}
        {activeTimers.length > 0 && (
          <div>
            <div className="flex items-center gap-2 mb-3 px-1">
              <span className="text-base">⏱️</span>
              <h3 className="text-sm font-bold text-gray-700">{t('dashboard.activeTimers')}</h3>
            </div>
            <div className="space-y-2">
              {activeTimers.map((timer) => {
                return (
                  <LiveTimerCard
                    key={timer.id}
                    timer={timer}
                    onClick={() => navigate(timer.route)}
                  />
                );
              })}
            </div>
          </div>
        )}

        {smartSuggestion && (
          <SmartSuggestionCard
            suggestion={smartSuggestion}
            actionLabel={primaryActionLabel}
            actionBusy={primaryActionBusy}
            onAction={handlePrimaryAction}
            recentActivity={recentActivityPresentation}
            undoBusy={undoBusyId !== null}
            onEditRecent={
              latestEditableActivity
                ? () => setEditingActivity(latestEditableActivity)
                : undefined
            }
            onUndoRecent={
              latestEditableActivity
                ? () => setUndoConfirmationActivity(latestEditableActivity)
                : undefined
            }
          />
        )}

        {/* Favorites */}
        <div>
          <div className="flex items-center justify-between gap-3 mb-3 px-1">
            <div className="flex items-center gap-2">
              <span className="text-base">⭐</span>
              <div>
                <h3 className="text-sm font-bold text-gray-700">{t('dashboard.favorites')}</h3>
                {usesDefaultFavorites && (
                  <p className="text-xs text-gray-500 mt-0.5">{t('dashboard.showingDefaultShortcuts')}</p>
                )}
              </div>
            </div>
            <button
              onClick={() => navigate('/more')}
              className="text-xs font-semibold text-primary-600 hover:text-primary-700"
            >
              {t('common.customize')}
            </button>
          </div>
          <div className={clsx('grid gap-2', translatedFavoriteFeatures.length <= 4 ? 'grid-cols-4' : 'grid-cols-3')}>
            {translatedFavoriteFeatures.map((feature) => (
              <QuickAction
                key={feature.id}
                label={feature.label}
                Icon={feature.Icon}
                color={feature.color}
                onClick={() => navigate(feature.path)}
              />
            ))}
          </div>
        </div>

        {/* Today's To Do */}
        {medicineTodos.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-3 px-1">
              <div className="flex items-center gap-2">
                <span className="text-base">✅</span>
                <h3 className="text-sm font-bold text-gray-700">{t('dashboard.todayToDo')}</h3>
              </div>
              {incompleteMedicineTodos.length > 0 && (
                <span className="text-xs font-semibold text-amber-600 bg-amber-100 px-2.5 py-1 rounded-full">
                  {t('dashboard.pending', { count: incompleteMedicineTodos.length })}
                </span>
              )}
            </div>
            <div className="space-y-2">
              {medicineTodos.map((todo) => (
                <TodoItem
                  key={todo.id}
                  Icon={Pill}
                  iconBg="#9c27b0"
                  title={todo.medicine.name}
                  subtitle={
                    todo.maxDoses
                      ? t('dashboard.dosesGiven', {
                          given: todo.dosesGiven,
                          max: todo.maxDoses,
                          last: formatMedicineLastGiven(todo.lastGivenAt, t),
                        })
                      : t('dashboard.dosesGivenNoMax', {
                          given: todo.dosesGiven,
                          last: formatMedicineLastGiven(todo.lastGivenAt, t),
                        })
                  }
                  done={todo.isComplete}
                  onClick={() => navigate('/more/medicine')}
                />
              ))}
            </div>
          </div>
        )}

        {/* Status Cards */}
        <div>
          <div className="flex items-center gap-2 mb-3 px-1">
            <span className="text-base">📊</span>
            <h3 className="text-sm font-bold text-gray-700">{t('dashboard.status')}</h3>
          </div>
          <div className="space-y-2">
            {/* Last Feeding */}
            <StatusCard
              title={feedingStatusCard.title}
              Icon={feedingStatusCard.Icon}
              iconBg={feedingStatusCard.iconBg}
              timeSince={feedingStatusCard.timeSince}
              subtitle={feedingStatusCard.subtitle}
              urgencyColor={feedingStatusCard.urgencyColor}
              onClick={() => navigate(feedingStatusCard.route)}
            />

            {/* Sleep Status */}
            {!sleepStatus?.isAsleep && <StatusCard
              title={sleepStatusCard.title}
              Icon={sleepStatusCard.Icon}
              iconBg={sleepStatusCard.iconBg}
              timeSince={sleepStatusCard.timeSince}
              subtitle={sleepStatusCard.subtitle}
              urgencyColor={sleepStatusCard.urgencyColor}
              onClick={() => navigate(sleepStatusCard.route)}
            />}

            {/* Last Diaper */}
            <StatusCard
              title={diaperStatusCard.title}
              Icon={diaperStatusCard.Icon}
              iconBg={diaperStatusCard.iconBg}
              timeSince={diaperStatusCard.timeSince}
              subtitle={diaperStatusCard.subtitle}
              urgencyColor={diaperStatusCard.urgencyColor}
              onClick={() => navigate(diaperStatusCard.route)}
            />
          </div>
        </div>

        {/* Today's Summary */}
        <div className="bg-white rounded-3xl p-5 shadow-sm border border-gray-100">
          <div className="flex items-center gap-2 mb-4">
            <span className="text-base">📈</span>
            <h3 className="text-sm font-bold text-gray-700">{t('dashboard.todaySummary')}</h3>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-gradient-to-br from-pink-50 to-pink-100 rounded-2xl p-4 text-center shadow-sm">
              <span className="text-2xl mb-1 block">🍼</span>
              <p className="text-3xl font-bold text-pink-600">
                {todaySummary.feedings}
              </p>
              <p className="text-xs text-pink-600/80 font-semibold mt-1">{t('dashboard.feedings')}</p>
            </div>
            <div className="bg-gradient-to-br from-indigo-50 to-indigo-100 rounded-2xl p-4 text-center shadow-sm">
              <span className="text-2xl mb-1 block">😴</span>
              <p className="text-3xl font-bold text-indigo-600">
                {todaySummary.sleeps}
              </p>
              <p className="text-xs text-indigo-600/80 font-semibold mt-1">{t('dashboard.sleeps')}</p>
            </div>
            <div className="bg-gradient-to-br from-green-50 to-green-100 rounded-2xl p-4 text-center shadow-sm">
              <span className="text-2xl mb-1 block">🧷</span>
              <p className="text-3xl font-bold text-green-600">
                {todaySummary.diapers}
              </p>
              <p className="text-xs text-green-600/80 font-semibold mt-1">{t('dashboard.diapers')}</p>
            </div>
          </div>
        </div>

        {/* Bottom spacing */}
        <div className="h-4" />
      </div>

      {editingActivity && (
        <EditSessionModal
          key={`${editingActivity.sessionType}-${editingActivity.session.id}`}
          isOpen={true}
          onClose={() => setEditingActivity(null)}
          sessionType={editingActivity.sessionType}
          session={editingActivity.session}
        />
      )}

      {undoConfirmationActivity && (
        <UndoActivityDialog
          activityLabel={
            getRecentActivityPresentation(undoConfirmationActivity, t, new Date()).label
          }
          busy={undoBusyId === undoConfirmationActivity.session.id}
          onCancel={() => setUndoConfirmationActivity(null)}
          onConfirm={() => void handleUndoLatestActivity(undoConfirmationActivity)}
        />
      )}
    </div>
  );
}

// Helper function to check if timestamp is today
function isToday(timestamp: string): boolean {
  const date = parseISO(timestamp);
  const today = new Date();
  return (
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear()
  );
}
