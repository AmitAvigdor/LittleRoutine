import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { format, isToday, parseISO } from 'date-fns';
import { he } from 'date-fns/locale';
import { clsx } from 'clsx';
import { Header, NoBabiesHeader } from '@/components/layout/Header';
import { Card, CardHeader } from '@/components/ui/Card';
import { Timer } from '@/components/ui/Timer';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { SegmentedControl } from '@/components/ui/Select';
import { BabyMoodSelector, MoodIndicator } from '@/components/ui/MoodSelector';
import { EditSessionModal } from '@/components/ui/EditSessionModal';
import { StaleTimerModal, STALE_TIMER_THRESHOLD } from '@/components/ui/StaleTimerModal';
import { SleepSession, SleepType, BabyMood, SLEEP_TYPE_CONFIG, formatSleepDuration } from '@/types';
import { createSleepSession, endSleepSession, updateSleepSession, createCompleteSleepSession, subscribeToSleepSessions, deleteSleepSession } from '@/lib/firestore';
import { useAuth } from '@/features/auth/AuthContext';
import { useAppStore } from '@/stores/appStore';
import { useHomeStore } from '@/stores/homeStore';
import { toast } from '@/stores/toastStore';
import { groupNightSleepSessions } from './sleepGrouping';
import { Moon, Sun, Clock, Bed, Timer as TimerIcon, Edit3, Trash2, ChevronDown, ChevronUp, X } from 'lucide-react';

type EntryMode = 'timer' | 'manual';

export function SleepView() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { selectedBaby, babies } = useAppStore();
  const upsertSleepSession = useHomeStore((state) => state.upsertSleepSession);
  const removeSleepSession = useHomeStore((state) => state.removeSleepSession);
  const [sessions, setSessions] = useState<SleepSession[]>([]);
  const [sleepType, setSleepType] = useState<SleepType>('nap');
  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState(0);
  const [stoppedAt, setStoppedAt] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [babyMood, setBabyMood] = useState<BabyMood | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);

  // Entry mode state
  const [entryMode, setEntryMode] = useState<EntryMode>('timer');
  const [manualDate, setManualDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [manualTime, setManualTime] = useState(format(new Date(), 'HH:mm'));
  const [manualDuration, setManualDuration] = useState('');

  // Edit modal state
  const [selectedSession, setSelectedSession] = useState<SleepSession | null>(null);

  // Expandable details state
  const [showDetails, setShowDetails] = useState(false);

  // Pre-save edit state
  const [showEditBeforeSave, setShowEditBeforeSave] = useState(false);
  const [editStartTime, setEditStartTime] = useState('');
  const [editDuration, setEditDuration] = useState('');
  const [originalDurationSeconds, setOriginalDurationSeconds] = useState(0); // Preserve exact seconds
  const [editedStartTime, setEditedStartTime] = useState<string | null>(null); // Stores the edited start time ISO string

  // Stale timer modal state
  const [showStaleModal, setShowStaleModal] = useState(false);
  const staleModalDismissedRef = useRef(false);
  const isHebrew = i18n.resolvedLanguage === 'he' || i18n.language === 'he';
  const dateLocale = isHebrew ? he : undefined;
  const compactDateTimeFormat = isHebrew ? 'd MMM, HH:mm' : 'MMM d, h:mm a';

  const entryModeOptions = useMemo(
    () => [
      { value: 'timer', label: t('common.timer'), icon: <TimerIcon className="w-4 h-4" /> },
      { value: 'manual', label: t('common.manual'), icon: <Edit3 className="w-4 h-4" /> },
    ],
    [t]
  );

  const getSleepTypeLabel = useCallback(
    (type: SleepType) => (type === 'nap' ? t('activity.nap') : t('activity.night')),
    [t]
  );

  const formatLocalizedSleepDuration = useCallback(
    (seconds: number) => {
      if (!isHebrew) return formatSleepDuration(seconds);

      const hours = Math.floor(seconds / 3600);
      const minutes = Math.floor((seconds % 3600) / 60);

      if (hours > 0) {
        return `${hours} שע׳ ${minutes} דק׳`;
      }
      return `${minutes} דק׳`;
    },
    [isHebrew]
  );

  // Subscribe to sessions
  useEffect(() => {
    if (!selectedBaby) return;
    const unsubscribe = subscribeToSleepSessions(selectedBaby.id, setSessions);
    return () => unsubscribe();
  }, [selectedBaby]);

  // Check for active session on load
  useEffect(() => {
    // Don't override local state if user has already stopped the timer (showForm is true)
    if (showForm) return;

    const activeSession = sessions.find((s) => s.isActive);
    if (activeSession) {
      setActiveSessionId(activeSession.id);
      setSleepType(activeSession.type);
      setIsTimerRunning(true);
      // Calculate elapsed time
      const startTime = new Date(activeSession.startTime);
      const elapsed = Math.floor((Date.now() - startTime.getTime()) / 1000);
      setTimerSeconds(elapsed);
    }
  }, [sessions, showForm]);

  // Re-sync timer when app becomes visible again (e.g., after closing and reopening)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !showForm) {
        const activeSession = sessions.find((s) => s.isActive);
        if (activeSession) {
          setActiveSessionId(activeSession.id);
          setSleepType(activeSession.type);
          setIsTimerRunning(true);
          const startTime = new Date(activeSession.startTime);
          const elapsed = Math.floor((Date.now() - startTime.getTime()) / 1000);
          setTimerSeconds(elapsed);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [sessions, showForm]);

  // Check for stale timer (5+ hours) - skip for night sleep
  useEffect(() => {
    if (staleModalDismissedRef.current || showForm || showStaleModal) return;

    const activeSession = sessions.find((s) => s.isActive);
    if (activeSession) {
      // Don't show stale modal for night sleep - it's expected to be long
      if (activeSession.type === 'night') return;

      const startTime = new Date(activeSession.startTime);
      const elapsed = Math.floor((Date.now() - startTime.getTime()) / 1000);
      if (elapsed >= STALE_TIMER_THRESHOLD) {
        setShowStaleModal(true);
      }
    }
  }, [sessions, showForm, showStaleModal]);

  // Also check when app becomes visible
  useEffect(() => {
    const checkStaleOnVisibility = () => {
      if (document.visibilityState === 'visible' && !staleModalDismissedRef.current && !showForm) {
        const activeSession = sessions.find((s) => s.isActive);
        if (activeSession) {
          // Don't show stale modal for night sleep - it's expected to be long
          if (activeSession.type === 'night') return;

          const startTime = new Date(activeSession.startTime);
          const elapsed = Math.floor((Date.now() - startTime.getTime()) / 1000);
          if (elapsed >= STALE_TIMER_THRESHOLD) {
            setShowStaleModal(true);
          }
        }
      }
    };

    document.addEventListener('visibilitychange', checkStaleOnVisibility);
    return () => document.removeEventListener('visibilitychange', checkStaleOnVisibility);
  }, [sessions, showForm]);

  const handleStaleTimerContinue = () => {
    staleModalDismissedRef.current = true;
    setShowStaleModal(false);
  };

  const handleStaleTimerStopAndSave = () => {
    setShowStaleModal(false);
    setIsTimerRunning(false);
    setShowForm(true);
  };

  const handleStaleTimerDiscard = async () => {
    setShowStaleModal(false);
    const activeSession = sessions.find((s) => s.isActive);
    if (activeSession) {
      try {
        await deleteSleepSession(activeSession.id);
        setActiveSessionId(null);
        setTimerSeconds(0);
        setIsTimerRunning(false);
        toast.info(t('sleepScreen.discarded'));
      } catch (error) {
        console.error('Error discarding sleep session:', error);
        toast.error(t('sleepScreen.discardError'));
      }
    }
  };

  const handleStart = useCallback(async () => {
    if (!user || !selectedBaby || starting) return;

    staleModalDismissedRef.current = false; // Reset for new timer
    setStarting(true);
    const optimisticId = `optimistic-sleep-${Date.now()}`;
    const startTime = new Date().toISOString();
    upsertSleepSession({
      id: optimisticId,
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
    try {
      const sessionId = await createSleepSession(selectedBaby.id, user.uid, {
        startTime,
        type: sleepType,
      });

      removeSleepSession(optimisticId);
      setActiveSessionId(sessionId);
      setIsTimerRunning(true);
    } catch (error) {
      removeSleepSession(optimisticId);
      console.error('Error starting sleep session:', error);
      toast.error(t('sleepScreen.startError'));
    } finally {
      setStarting(false);
    }
  }, [user, selectedBaby, sleepType, starting, upsertSleepSession, removeSleepSession, t]);

  const handleStop = useCallback(async (totalSeconds: number) => {
    setIsTimerRunning(false);
    setTimerSeconds(totalSeconds);
    setStoppedAt(new Date().toISOString());
    setShowForm(true);
  }, []);

  const handleSave = async () => {
    // Try to get activeSessionId, or find it from sessions as fallback
    let sessionIdToSave = activeSessionId;
    if (!sessionIdToSave) {
      const activeSession = sessions.find((s) => s.isActive);
      sessionIdToSave = activeSession?.id ?? null;
    }

    if (!sessionIdToSave) {
      console.error('No active session to save');
      return;
    }

    const savedDuration = timerSeconds;
    const savedType = sleepType;

    setSaving(true);
    try {
      if (editedStartTime) {
        // User edited the session - use updateSleepSession with the edited times
        const startTime = new Date(editedStartTime);
        const endTime = new Date(startTime.getTime() + timerSeconds * 1000);
        await updateSleepSession(sessionIdToSave, {
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          type: sleepType,
          notes: notes || null,
          babyMood,
        });
      } else {
        // Normal save - use endSleepSession
        await endSleepSession(
          sessionIdToSave,
          stoppedAt ?? new Date().toISOString(),
          notes || null,
          babyMood,
          timerSeconds
        );
      }

      // Reset only on success
      setActiveSessionId(null);
      setTimerSeconds(0);
      setNotes('');
      setBabyMood(null);
      setShowForm(false);
      setShowDetails(false);
      setEditedStartTime(null);

      toast.success(t('sleepScreen.logged', {
        duration: formatLocalizedSleepDuration(savedDuration),
        type: getSleepTypeLabel(savedType),
      }));
    } catch (error) {
      console.error('Error saving sleep session:', error);
      toast.error(t('sleepScreen.saveError'));
    } finally {
      setSaving(false);
    }
  };

  const handleManualSave = async () => {
    if (!user || !selectedBaby || !manualDuration) return;

    const durationMinutes = parseInt(manualDuration, 10);
    if (isNaN(durationMinutes) || durationMinutes <= 0 || durationMinutes > 720) {
      toast.error(t('validation.validDurationRange', { min: 1, max: 720 }));
      return;
    }

    // Validate date and time inputs
    if (!manualDate || !manualTime) {
      toast.error(t('validation.validDateTime'));
      return;
    }

    const startTime = new Date(`${manualDate}T${manualTime}`);

    // Check if date is valid
    if (isNaN(startTime.getTime())) {
      toast.error(t('validation.invalidDateTime'));
      return;
    }

    // Check if date is not in the future
    if (startTime > new Date()) {
      toast.error(t('validation.startTimeFuture'));
      return;
    }

    const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);

    const savedType = sleepType;

    setSaving(true);
    try {
      await createCompleteSleepSession(selectedBaby.id, user.uid, {
        startTime: startTime.toISOString(),
        endTime: endTime.toISOString(),
        type: sleepType,
        notes: notes || null,
        babyMood,
      });

      // Reset form
      setManualDate(format(new Date(), 'yyyy-MM-dd'));
      setManualTime(format(new Date(), 'HH:mm'));
      setManualDuration('');
      setNotes('');
      setBabyMood(null);

      toast.success(t('sleepScreen.logged', {
        duration: formatLocalizedSleepDuration(durationMinutes * 60),
        type: getSleepTypeLabel(savedType),
      }));
    } catch (error) {
      console.error('Error saving sleep session:', error);
      toast.error(t('sleepScreen.saveError'));
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setShowForm(false);
    setShowDetails(false);
    // Resume timer
    setIsTimerRunning(true);
  };

  // Open edit modal before saving
  const handleEditBeforeSave = () => {
    // Find the active session to get the start time
    const activeSession = sessions.find((s) => s.isActive);
    if (activeSession) {
      const startDate = new Date(activeSession.startTime);
      setEditStartTime(format(startDate, "yyyy-MM-dd'T'HH:mm"));
    } else {
      // Fallback: calculate start time from current time minus timer seconds
      const startDate = new Date(Date.now() - timerSeconds * 1000);
      setEditStartTime(format(startDate, "yyyy-MM-dd'T'HH:mm"));
    }
    setOriginalDurationSeconds(timerSeconds); // Preserve exact seconds
    setEditDuration(Math.floor(timerSeconds / 60).toString());
    setShowEditBeforeSave(true);
  };

  // Apply edit changes
  const handleApplyEdit = () => {
    const durationMinutes = parseInt(editDuration, 10);
    if (isNaN(durationMinutes) || durationMinutes <= 0) {
      toast.error(t('validation.validDuration'));
      return;
    }
    // Validate and store the edited start time
    const parsedStartTime = new Date(editStartTime);
    if (isNaN(parsedStartTime.getTime())) {
      toast.error(t('validation.validStartTime'));
      return;
    }
    if (parsedStartTime > new Date()) {
      toast.error(t('validation.startTimeFuture'));
      return;
    }
    setEditedStartTime(parsedStartTime.toISOString());
    // Only update timerSeconds if duration was actually changed
    // Compare with original rounded minutes to detect user edits
    const originalMinutes = Math.floor(originalDurationSeconds / 60);
    if (durationMinutes !== originalMinutes) {
      setTimerSeconds(durationMinutes * 60);
    }
    // If duration wasn't changed, keep the original seconds for precision
    setShowEditBeforeSave(false);
  };

  const handleDiscard = async () => {
    // Find the session to delete
    let sessionIdToDelete = activeSessionId;
    if (!sessionIdToDelete) {
      const activeSession = sessions.find((s) => s.isActive);
      sessionIdToDelete = activeSession?.id ?? null;
    }

    if (!sessionIdToDelete) {
      // No session to delete, just reset
      setActiveSessionId(null);
      setTimerSeconds(0);
      setNotes('');
      setBabyMood(null);
      setShowForm(false);
      setShowDetails(false);
      setEditedStartTime(null);
      return;
    }

    setSaving(true);
    try {
      await deleteSleepSession(sessionIdToDelete);
      setActiveSessionId(null);
      setTimerSeconds(0);
      setNotes('');
      setBabyMood(null);
      setShowForm(false);
      setShowDetails(false);
      setEditedStartTime(null);
      toast.info(t('sleepScreen.discarded'));
    } catch (error) {
      console.error('Error discarding sleep session:', error);
      toast.error(t('sleepScreen.discardError'));
    } finally {
      setSaving(false);
    }
  };

  if (babies.length === 0) {
    return <NoBabiesHeader />;
  }

  // Today's stats
  // For naps: count by start time (naps don't span days)
  // For night sleep: count by end time (you want to see it on the day you wake up)
  const completedSessions = sessions.filter((s) => !s.isActive && s.endTime);
  const todayNaps = completedSessions.filter(
    (s) => s.type === 'nap' && isToday(parseISO(s.startTime))
  );
  const todayNightGroups = groupNightSleepSessions(sessions).filter(
    (group) => !group.isActive && group.endTime && isToday(parseISO(group.endTime))
  );
  const todayNapTime = todayNaps.reduce((sum, s) => sum + s.duration, 0);
  const todayNightTime = todayNightGroups.reduce((sum, group) => sum + group.completedDuration, 0);

  return (
    <div>
      <Header title={t('nav.sleep')} />

      <div className="px-4 py-4 space-y-4">
        {/* Entry Mode Toggle */}
        {!isTimerRunning && !showForm && (
          <div className="flex justify-center">
            <SegmentedControl
              options={entryModeOptions}
              value={entryMode}
              onChange={(value) => setEntryMode(value as EntryMode)}
            />
          </div>
        )}

        {/* Type Selector */}
        <div className="flex justify-center gap-4">
          {(['nap', 'night'] as SleepType[]).map((type) => {
            const config = SLEEP_TYPE_CONFIG[type];
            const isSelected = sleepType === type;
            const Icon = type === 'nap' ? Sun : Moon;

            return (
              <button
                key={type}
                onClick={() => !isTimerRunning && setSleepType(type)}
                disabled={isTimerRunning}
                className={clsx(
                  'relative flex items-center gap-2 px-6 py-3 rounded-xl font-medium transition-all duration-300',
                  isSelected
                    ? 'text-white shadow-lg scale-105'
                    : 'bg-gray-100 text-gray-500 hover:bg-gray-200',
                  isTimerRunning && !isSelected && 'opacity-40 cursor-not-allowed'
                )}
                style={isSelected ? {
                  background: `linear-gradient(135deg, ${config.color} 0%, ${config.color}dd 100%)`,
                  boxShadow: `0 8px 20px -8px ${config.color}80`
                } : undefined}
              >
                <Icon className={clsx('w-5 h-5', isSelected ? 'text-white' : 'text-gray-400')} />
                <span>{getSleepTypeLabel(type)}</span>
              </button>
            );
          })}
        </div>

        {/* Timer Mode */}
        {entryMode === 'timer' && (
          <div
            className="relative rounded-3xl overflow-hidden"
            style={{
              background: `linear-gradient(180deg, ${SLEEP_TYPE_CONFIG[sleepType].color}10 0%, ${SLEEP_TYPE_CONFIG[sleepType].color}03 100%)`,
            }}
          >
            {/* Decorative elements */}
            <div
              className="absolute -top-16 -right-16 w-32 h-32 rounded-full opacity-15"
              style={{ backgroundColor: SLEEP_TYPE_CONFIG[sleepType].color }}
            />
            <div
              className="absolute -bottom-8 -left-8 w-24 h-24 rounded-full opacity-10"
              style={{ backgroundColor: SLEEP_TYPE_CONFIG[sleepType].color }}
            />
            {sleepType === 'night' && (
              <>
                <div className="absolute top-6 right-8 w-2 h-2 rounded-full bg-indigo-300/40" />
                <div className="absolute top-12 right-16 w-1.5 h-1.5 rounded-full bg-indigo-300/30" />
                <div className="absolute top-8 right-24 w-1 h-1 rounded-full bg-indigo-300/20" />
              </>
            )}

            <div className="relative py-10 px-4">
              {!isTimerRunning && !showForm ? (
                <div className="text-center">
                  <div
                    className="w-28 h-28 rounded-full mx-auto flex items-center justify-center mb-4 shadow-lg"
                    style={{
                      background: `linear-gradient(135deg, ${SLEEP_TYPE_CONFIG[sleepType].color}20 0%, ${SLEEP_TYPE_CONFIG[sleepType].color}10 100%)`,
                      boxShadow: `0 10px 30px -10px ${SLEEP_TYPE_CONFIG[sleepType].color}40`
                    }}
                  >
                    {sleepType === 'nap' ? (
                      <Sun className="w-14 h-14" style={{ color: SLEEP_TYPE_CONFIG[sleepType].color }} />
                    ) : (
                      <Moon className="w-14 h-14" style={{ color: SLEEP_TYPE_CONFIG[sleepType].color }} />
                    )}
                  </div>
                  <h3 className="text-xl font-semibold text-gray-900 mb-2">
                    {t('sleepScreen.startSleepTitle', { type: getSleepTypeLabel(sleepType) })}
                  </h3>
                  <p className="text-sm text-gray-500 mb-6">
                    {t('sleepScreen.tapToBegin')}
                  </p>
                  <Button
                    onClick={handleStart}
                    className="px-8 py-3 text-base shadow-lg hover:shadow-xl transition-shadow"
                    style={{
                      background: `linear-gradient(135deg, ${SLEEP_TYPE_CONFIG[sleepType].color} 0%, ${SLEEP_TYPE_CONFIG[sleepType].color}dd 100%)`,
                      boxShadow: `0 8px 20px -8px ${SLEEP_TYPE_CONFIG[sleepType].color}80`
                    }}
                    disabled={starting}
                  >
                    <Bed className="w-5 h-5 mr-2" />
                    {starting ? t('sleepScreen.starting') : t('sleepScreen.startSleep')}
                  </Button>
                </div>
              ) : (
                <Timer
                  initialSeconds={timerSeconds}
                  isRunning={isTimerRunning}
                  onStop={handleStop}
                  onTimeUpdate={setTimerSeconds}
                  showControls={!showForm}
                  color={SLEEP_TYPE_CONFIG[sleepType].color}
                />
              )}
            </div>
          </div>
        )}

        {/* Manual Entry Mode */}
        {entryMode === 'manual' && (
          <Card>
            <CardHeader
              title={t('sleepScreen.logPastSleep')}
              subtitle={getSleepTypeLabel(sleepType)}
            />

            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Input
                  type="date"
                  label={t('common.date')}
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                />
                <Input
                  type="time"
                  label={t('common.time')}
                  value={manualTime}
                  onChange={(e) => setManualTime(e.target.value)}
                />
              </div>

              <Input
                type="number"
                label={t('form.durationMinutes')}
                placeholder={t('sleepScreen.durationPlaceholder')}
                value={manualDuration}
                onChange={(e) => setManualDuration(e.target.value)}
                min="1"
                max="720"
              />

              <Button
                onClick={handleManualSave}
                className="w-full"
                disabled={!manualDuration || saving}
                style={{ backgroundColor: SLEEP_TYPE_CONFIG[sleepType].color }}
              >
                {saving ? t('common.saving') : t('common.save')}
              </Button>

              {/* Expandable details section */}
              <button
                onClick={() => setShowDetails(!showDetails)}
                className="w-full flex items-center justify-between py-2 text-sm text-gray-500 hover:text-gray-700"
              >
                <span>{t('common.addDetailsOptional')}</span>
                {showDetails ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>

              {showDetails && (
                <div className="space-y-4 pt-2 border-t border-gray-100">
                  <BabyMoodSelector
                    label={t('form.babyMoodWhenWaking')}
                    value={babyMood}
                    onChange={setBabyMood}
                  />

                  <Textarea
                    label={t('form.notesOptional')}
                    placeholder={t('sleepScreen.notesPlaceholder')}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                  />
                </div>
              )}
            </div>
          </Card>
        )}

        {/* Save Form (Timer mode only) */}
        {showForm && entryMode === 'timer' && (
          <Card>
            <CardHeader
              title={t('sleepScreen.sleepEnded')}
              subtitle={t('sleepScreen.sleepEndedSubtitle', {
                duration: formatLocalizedSleepDuration(timerSeconds),
                type: sleepType === 'nap' ? t('activity.napping') : t('activity.nightSleep'),
              })}
            />

            <div className="space-y-4">
              {/* Action buttons at top */}
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={handleDiscard}
                  className="px-3"
                  disabled={saving}
                >
                  <Trash2 className="w-4 h-4 text-red-500" />
                </Button>
                <Button
                  variant="outline"
                  onClick={handleEditBeforeSave}
                  className="px-3"
                  disabled={saving}
                >
                  <Edit3 className="w-4 h-4 text-blue-500" />
                </Button>
                <Button variant="outline" onClick={handleCancel} className="flex-1" disabled={saving}>
                  {t('sleepScreen.resume')}
                </Button>
                <Button onClick={handleSave} className="flex-1" disabled={saving}>
                  {saving ? t('common.saving') : t('common.save')}
                </Button>
              </div>

              {/* Expandable details section */}
              <button
                onClick={() => setShowDetails(!showDetails)}
                className="w-full flex items-center justify-between py-2 text-sm text-gray-500 hover:text-gray-700"
              >
                <span>{t('common.addDetailsOptional')}</span>
                {showDetails ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>

              {showDetails && (
                <div className="space-y-4 pt-2 border-t border-gray-100">
                  <BabyMoodSelector
                    label={t('form.babyMoodWhenWaking')}
                    value={babyMood}
                    onChange={setBabyMood}
                  />

                  <Textarea
                    label={t('form.notesOptional')}
                    placeholder={t('sleepScreen.notesPlaceholder')}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                  />
                </div>
              )}
            </div>
          </Card>
        )}

        {/* Today's Stats */}
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-gradient-to-br from-orange-50 to-amber-50 rounded-2xl p-4 text-center border border-orange-100">
            <div className="w-10 h-10 rounded-full bg-orange-500/10 flex items-center justify-center mx-auto mb-2">
              <Sun className="w-5 h-5 text-orange-500" />
            </div>
            <p className="text-sm text-gray-500 mb-0.5">{t('sleepScreen.naps')}</p>
            <p className="text-2xl font-bold text-gray-900">{todayNaps.length}</p>
            <p className="text-xs text-gray-500 mt-1">
              {t('sleepScreen.total', { duration: formatLocalizedSleepDuration(todayNapTime) })}
            </p>
          </div>
          <div className="bg-gradient-to-br from-indigo-50 to-purple-50 rounded-2xl p-4 text-center border border-indigo-100">
            <div className="w-10 h-10 rounded-full bg-indigo-500/10 flex items-center justify-center mx-auto mb-2">
              <Moon className="w-5 h-5 text-indigo-500" />
            </div>
            <p className="text-sm text-gray-500 mb-0.5">{t('sleepScreen.night')}</p>
            <p className="text-2xl font-bold text-gray-900">{todayNightGroups.length}</p>
            <p className="text-xs text-gray-500 mt-1">
              {t('sleepScreen.total', { duration: formatLocalizedSleepDuration(todayNightTime) })}
            </p>
          </div>
        </div>

        {/* Session History */}
        {sessions.filter(s => !s.isActive).length > 0 && (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 bg-gray-50/50">
              <h3 className="font-semibold text-gray-900">{t('sleepScreen.recentSleep')}</h3>
            </div>
            <div className="divide-y divide-gray-50">
              {sessions.filter(s => !s.isActive).slice(0, 5).map((session) => (
                <button
                  key={session.id}
                  onClick={() => setSelectedSession(session)}
                  className="w-full px-4 py-3 flex items-center gap-3 hover:bg-gray-50/80 active:bg-gray-100 transition-colors text-left"
                >
                  <div
                    className="w-11 h-11 rounded-xl flex items-center justify-center text-white shadow-sm"
                    style={{
                      background: `linear-gradient(135deg, ${SLEEP_TYPE_CONFIG[session.type].color} 0%, ${SLEEP_TYPE_CONFIG[session.type].color}cc 100%)`
                    }}
                  >
                    {session.type === 'nap' ? (
                      <Sun className="w-5 h-5" />
                    ) : (
                      <Moon className="w-5 h-5" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-gray-900">
                      {getSleepTypeLabel(session.type)}
                    </p>
                    <div className="flex items-center gap-2 text-sm text-gray-500">
                      <Clock className="w-3 h-3 flex-shrink-0" />
                      <span className="font-medium">{formatLocalizedSleepDuration(session.duration)}</span>
                      <span>•</span>
                      <span className="truncate">
                        {format(parseISO(session.startTime), compactDateTimeFormat, { locale: dateLocale })}
                      </span>
                    </div>
                  </div>
                  <MoodIndicator babyMood={session.babyMood} size="sm" />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Edit Session Modal */}
        {selectedSession && (
          <EditSessionModal
            isOpen={!!selectedSession}
            onClose={() => setSelectedSession(null)}
            sessionType="sleep"
            session={selectedSession}
          />
        )}

        {/* Stale Timer Modal */}
        <StaleTimerModal
          isOpen={showStaleModal}
          duration={timerSeconds}
          activityName={t('activity.sleeping')}
          onContinue={handleStaleTimerContinue}
          onStopAndSave={handleStaleTimerStopAndSave}
          onDiscard={handleStaleTimerDiscard}
        />

        {/* Pre-save Edit Modal */}
        {showEditBeforeSave && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <Card className="w-full max-w-sm">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold text-gray-900">{t('sleepScreen.editBeforeSaving')}</h3>
                <button
                  onClick={() => setShowEditBeforeSave(false)}
                  className="p-1 rounded-full hover:bg-gray-100"
                >
                  <X className="w-5 h-5 text-gray-500" />
                </button>
              </div>
              <div className="space-y-4">
                <Input
                  type="datetime-local"
                  label={t('form.startTime')}
                  value={editStartTime}
                  onChange={(e) => setEditStartTime(e.target.value)}
                />
                <Input
                  type="number"
                  label={t('form.durationMinutes')}
                  value={editDuration}
                  onChange={(e) => setEditDuration(e.target.value)}
                  min="1"
                />
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={() => setShowEditBeforeSave(false)}
                    className="flex-1"
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button onClick={handleApplyEdit} className="flex-1">
                    {t('common.apply')}
                  </Button>
                </div>
              </div>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
