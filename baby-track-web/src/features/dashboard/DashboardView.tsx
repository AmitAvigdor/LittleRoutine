import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { format, parseISO, differenceInMinutes, isSameDay } from 'date-fns';
import { Header, NoBabiesHeader } from '@/components/layout/Header';
import { useAppStore } from '@/stores/appStore';
import { useHomeStore } from '@/stores/homeStore';
import {
  calculateBabyAge,
  getSuggestedBreastSide,
  getRoomTempExpirationMinutes,
} from '@/types';
import { MedicationFrequency } from '@/types/enums';
import { Shortcuts } from '@/features/Shortcuts';
import { HomePreferences } from './HomePreferences';
import { BearAvatar, NurseryArt } from './NurseryArt';
import { QuickLog } from './QuickLog';
import { SleepActions } from './SleepActions';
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
  ArrowRight,
  Undo2,
} from 'lucide-react';
import { clsx } from 'clsx';
import {
  buildSmartSuggestion,
  type SmartSuggestionActionKind,
} from './smartSuggestions';
import { formatSleepStartedAt, getLatestFeedingStatus } from './dashboardFormatting';
import { findNightSleepGroup, groupNightSleepSessions } from '@/features/sleep/sleepGrouping';
import { getSolidFoodTimelineTimestamp } from '@/features/nutrition/solidFoodUtils';
import { EditSessionModal } from '@/components/ui/EditSessionModal';
import {
  getRecentActivities,
  type DashboardRecentActivity,
} from './recentActivity';
import {
  deleteDashboardRecentActivity,
  restoreDashboardRecentActivity,
} from './recentActivityActions';
import { UndoActivityDialog } from './UndoActivityDialog';

type DashboardIcon = React.ComponentType<React.SVGProps<SVGSVGElement>>;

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

function formatMedicineLastGiven(timestamp: string | null, t: TFunction, language: string): string {
  if (!timestamp) return t('dashboard.never');
  return parseISO(timestamp).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' });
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
      className="routine-panel routine-row py-3"
      onClick={onClick}
    >
      <div
        className="routine-icon"
        style={{ color: iconBg }}
      >
        <Icon className="w-5 h-5" />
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
      <ChevronRight className="w-5 h-5 text-gray-300 flex-shrink-0 rtl:rotate-180" />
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

const LiveTimerCard = memo(function LiveTimerCard({ timer, onClick, featured = false }: {
  timer: ActiveTimerInfo; onClick: () => void; featured?: boolean;
}) {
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

  if (featured) {
    return (
      <button className="hero-timer" onClick={onClick} aria-label={t('routine.viewTimer')}>
        <span className={clsx('watch', presentation.elapsedTime.length > 5 && 'long')} dir="ltr">{presentation.elapsedTime}</span>
        <span className="since">{timer.isPaused ? t('dashboard.paused') : presentation.subtitle}</span>
      </button>
    );
  }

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
      return { label: t('activity.breastfeeding'), timeSince, Icon: Baby, iconBg: 'var(--poppy)' };
    case 'pump':
      return { label: t('activity.pumping'), timeSince, Icon: Droplets, iconBg: 'var(--blue)' };
    case 'bottle':
      return { label: t('activity.bottle'), timeSince, Icon: Milk, iconBg: 'var(--poppy)' };
    case 'sleep':
      return {
        label: activity.session.type === 'night' ? t('routine.night') : t('activity.nap'),
        timeSince,
        Icon: Moon,
        iconBg: 'var(--purple)',
      };
    case 'diaper':
      return {
        label: t('diaperScreen.diaperTitle', { type: t(activity.session.type === 'wet' ? 'activity.wetDiaper' : 'activity.fullDiaper') }),
        timeSince,
        Icon: Leaf,
        iconBg: 'var(--mint)',
      };
  }
}

export function DashboardView() {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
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
        route: '/feed?tab=breast',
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
        subtitle: formatSleepStartedAt(nightGroup?.startTime ?? s.startTime, language),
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
  }, [feedingSessions, pumpSessions, sleepSessions, milkStash, t, language]);

  const lastFeeding = useMemo(
    () => getLatestFeedingStatus(feedingSessions, bottleSessions, solidFoods, language),
    [feedingSessions, bottleSessions, solidFoods, language]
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
          time: formatSleepStartedAt(nightGroup?.startTime ?? activeSleep.startTime, language),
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
        time: format(parseISO(wakeTime), language === 'he' ? 'HH:mm' : 'h:mm a'),
        type: typeLabel.toLowerCase(),
      }),
    };
  }, [sleepSessions, t, language]);

  // Get medicine todo items
  const medicineTodos = useMemo(() => {
    const activeMeds = medicines.filter(m => m.isActive && m.frequency !== 'asNeeded');
    return activeMeds.map((medicine) => {
      const logs = medicineLogs[medicine.id] || [];
      const todayLogs = logs.filter((log) => isSameDay(parseISO(log.timestamp), suggestionNowMs));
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
  }, [medicines, medicineLogs, suggestionNowMs]);

  const feedingStatusCard = useMemo(() => ({
    title: t('dashboard.lastFeeding'),
    Icon: lastFeeding?.type === 'bottle' ? Milk : lastFeeding?.type === 'solid' ? Apple : Baby,
    iconBg: lastFeeding?.type === 'solid' ? '#4caf50' : '#e91e63',
    timeSince: lastFeeding ? formatTimeSince(lastFeeding.timestamp, t, new Date(suggestionNowMs)) : null,
    subtitle: lastFeeding?.details,
    urgencyColor: lastFeeding ? getUrgencyColor(lastFeeding.timestamp, 120, 180) : undefined,
    route: '/feed',
  }), [lastFeeding, t, suggestionNowMs]);

  const sleepStatusCard = useMemo(() => ({
    title: sleepStatus?.isAsleep ? t('dashboard.sleeping') : t('dashboard.lastWokeUp'),
    Icon: sleepStatus?.isAsleep ? Moon : Sun,
    iconBg: sleepStatus?.isAsleep ? '#3f51b5' : '#ff9800',
    timeSince: sleepStatus ? formatTimeSince(sleepStatus.timestamp, t, new Date(suggestionNowMs)) : null,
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
    timeSince: lastDiaper ? formatTimeSince(lastDiaper.timestamp, t, new Date(suggestionNowMs)) : null,
    subtitle: lastDiaper?.details,
    urgencyColor: lastDiaper ? getUrgencyColor(lastDiaper.timestamp, 120, 180) : undefined,
    route: '/diaper',
  }), [lastDiaper, t, suggestionNowMs]);

  const todaySummary = useMemo(() => {
    const isToday = (value: string) => isSameDay(parseISO(value), suggestionNowMs);
    return {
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
    };
  }, [feedingSessions, bottleSessions, solidFoods, sleepSessions, diaperChanges, suggestionNowMs]);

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
        language,
      }),
    [
      feedingSessions,
      bottleSessions,
      sleepSessions,
      diaperChanges,
      settings?.feedingTypePreference,
      suggestionNowMs,
      language,
    ]
  );

  const recentActivities = useMemo(
    () =>
      getRecentActivities({
        feedingSessions,
        pumpSessions,
        bottleSessions,
        sleepSessions,
        diaperChanges,
      }),
    [feedingSessions, pumpSessions, bottleSessions, sleepSessions, diaperChanges]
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

  const primaryTimer = activeTimers.find(timer => timer.type !== 'milk');
  const primarySleep = primaryTimer?.type === 'sleep'
    ? sleepSessions.find(session => session.id === primaryTimer.id)
    : undefined;
  const latestEditableActivity = recentActivities[0];
  const primaryActionLabel = primaryTimer
    ? t('dashboard.continueActivity', { activity: primaryTimer.title })
    : smartSuggestionActionLabel ?? t('dashboard.openFeeding');
  const primaryActionBusy = !primaryTimer && smartActionBusy !== null;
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
  const babyAge = selectedBaby?.birthDate ? calculateBabyAge(selectedBaby.birthDate, language) : null;

  // Count incomplete medicine todos
  const incompleteMedicineTodos = medicineTodos.filter(t => !t.isComplete);

  return (
    <div className="routine-home">
      <NurseryArt />
      <Header title={t('nav.home')} subtitle={babyAge?.text} homeAvatar={<BearAvatar />} rightAction={<HomePreferences />} />

      <div className="home-content">
        <section className="routine-hero">
          <svg className="hero-art" viewBox="0 0 208 172" aria-hidden>
            <use href={primarySleep ? '#lr-nursery' : '#lr-awake'} width="208" height="172" />
          </svg>
          <div className="hero-status">
            {primarySleep ? t(primarySleep.type === 'nap' ? 'routine.nap' : 'routine.night')
              : primaryTimer?.title ?? t(smartSuggestion?.isOverdue ? 'dashboard.overdue' : 'routine.next')}
          </div>
          {primaryTimer ? (
            <LiveTimerCard key={primaryTimer.id} timer={primaryTimer} featured onClick={handlePrimaryAction} />
          ) : (
            <div className="hero-suggestion">
              <h2>{smartSuggestion?.title ?? t('routine.awake')}</h2>
              <p>{smartSuggestion?.message}</p>
            </div>
          )}
          <div className="home-actions">
            {primarySleep ? (
              <SleepActions key={primarySleep.id} session={primarySleep} />
            ) : (
              <button className="home-primary" disabled={primaryActionBusy} onClick={handlePrimaryAction}>
                {primaryActionBusy ? <LoaderCircle className="animate-spin" size={18} /> : null}
                {primaryActionLabel}<ArrowRight size={18} className="rtl:rotate-180" />
              </button>
            )}
          </div>
          {!!smartSuggestion?.detail && (!primaryTimer || primarySleep) && (
            <details className="hero-detail">
              <summary>{primarySleep ? smartSuggestion.message : t('dashboard.smartSuggestion')}</summary>
              {smartSuggestion.detail}
            </details>
          )}
        </section>

        {activeTimers.filter(timer => timer !== primaryTimer).map(timer => (
          <LiveTimerCard key={timer.id} timer={timer} onClick={() => navigate(timer.route)} />
        ))}

        <QuickLog />

        <section>
          <div className="routine-heading">
            <h2 className="routine-title">{t('routine.recent')}</h2>
            <Link className="routine-link" to="/timeline">{t('routine.seeAll')}<ChevronRight size={15} className="rtl:rotate-180" /></Link>
          </div>
          <div className="routine-panel">
            {recentActivities.slice(0, 3).map(activity => {
              const { label, timeSince, Icon, iconBg } = getRecentActivityPresentation(activity, t, new Date(suggestionNowMs));
              const date = parseISO(activity.timestamp);
              const detail = activity.sessionType === 'bottle'
                ? `${activity.session.volume} ${activity.session.volumeUnit} · `
                : activity.sessionType === 'breastfeeding' ? t('activity.' + activity.session.breastSide) + ' · ' : '';
              return (
                <button key={activity.sessionType + activity.session.id} className="routine-row recent-row"
                  onClick={() => setEditingActivity(activity)}>
                  <span className="routine-icon" style={{ color: iconBg }}><Icon width={21} height={21} /></span>
                  <span className="grid flex-1 min-w-0">
                    {label}
                    <small className="routine-caption">{detail}{timeSince}</small>
                  </span>
                  <time dateTime={activity.timestamp} dir="ltr">{format(date, language === 'he' ? 'HH:mm' : 'h:mm a')}</time>
                  <ChevronRight size={15} className="rtl:rotate-180" />
                </button>
              );
            })}
            {!latestEditableActivity && <p className="routine-caption p-5">{t('routine.emptyBody')}</p>}
          </div>
          {latestEditableActivity && (
            <button className="routine-link undo-last" disabled={!!undoBusyId}
              onClick={() => setUndoConfirmationActivity(latestEditableActivity)}>
              <Undo2 size={15} />{t('dashboard.undoLast')}
            </button>
          )}
        </section>

        {favoriteFeatureIds.length > 0 && (
          <section>
            <div className="routine-heading">
              <h2 className="routine-title">{t('routine.favorites')}</h2>
              <Link className="routine-link" to="/more">{t('common.edit')}</Link>
            </div>
            <Shortcuts ids={favoriteFeatureIds} />
          </section>
        )}

        {/* Today's To Do */}
        {medicineTodos.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-3 px-1">
              <div className="flex items-center gap-2">
                <h3 className="routine-title">{t('dashboard.todayToDo')}</h3>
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
                          last: formatMedicineLastGiven(todo.lastGivenAt, t, language),
                        })
                      : t('dashboard.dosesGivenNoMax', {
                          given: todo.dosesGiven,
                          last: formatMedicineLastGiven(todo.lastGivenAt, t, language),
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
            <h3 className="routine-title">{t('dashboard.status')}</h3>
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

        <section>
          <h2 className="routine-title mb-3">{t('dashboard.todaySummary')}</h2>
          <Link to="/stats" className="routine-panel grid grid-cols-3 text-center py-4">
            {Object.entries(todaySummary).map(([key, count]) => (
              <div key={key}>
                <strong className="block text-2xl">{count}</strong>
                <span className="routine-caption">{t('dashboard.' + key)}</span>
              </div>
            ))}
          </Link>
        </section>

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
