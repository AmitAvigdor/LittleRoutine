import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { format, parseISO } from 'date-fns';
import {
  Apple, Baby, ChevronDown, Droplet, Footprints, Gamepad2, Leaf, LoaderCircle, Milk, Moon, Pill, Sun, Undo2,
} from 'lucide-react';
import { Header, NoBabiesHeader } from '@/components/layout/Header';
import { Button } from '@/components/ui/Button';
import { EditSessionModal } from '@/components/ui/EditSessionModal';
import { getRecentActivities, type DashboardRecentActivity } from '@/features/dashboard/recentActivity';
import { deleteDashboardRecentActivity, restoreDashboardRecentActivity } from '@/features/dashboard/recentActivityActions';
import { UndoActivityDialog } from '@/features/dashboard/UndoActivityDialog';
import { toast } from '@/stores/toastStore';
import { useAppStore } from '@/stores/appStore';
import { useHomeStore } from '@/stores/homeStore';
import { buildHistoryItems, groupHistoryItems, type HistoryFilter } from './statsProcessing';
import { useStatsData } from './useStatsData';

const filters: { id: HistoryFilter; label: string }[] = [
  { id: 'all', label: 'stats.labels.All' },
  { id: 'feeding', label: 'stats.labels.Feeding' },
  { id: 'sleep', label: 'features.sleep' },
  { id: 'diaper', label: 'features.diaper' },
  { id: 'medicine', label: 'features.medicine' },
  { id: 'play', label: 'features.play' },
  { id: 'walks', label: 'features.walks' },
];

const icons = {
  baby: Baby, milk: Milk, droplet: Droplet, moon: Moon, sun: Sun, leaf: Leaf,
  gamepad: Gamepad2, footprints: Footprints, pill: Pill, apple: Apple,
};

export default function TimelineView() {
  const { t, i18n } = useTranslation();
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const babyId = useAppStore(state => state.selectedBaby?.id ?? null);
  const { data, hasMore, isLoadingMore, loadMoreError, loadMore } = useStatsData(babyId);
  const [editing, setEditing] = useState<DashboardRecentActivity | null>(null);
  const [undo, setUndo] = useState<{ activity: DashboardRecentActivity; label: string } | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const recent = useMemo(() => {
    // The last completed session can start before other items in the timeline.
    const activities = getRecentActivities(data).slice(0, 3);
    return new Map(activities.map(activity => {
      const prefix = activity.sessionType === 'breastfeeding' ? 'feeding' : activity.sessionType;
      return [`${prefix}-${activity.session.id}`, activity];
    }));
  }, [data]);
  const latest = recent.values().next().value;
  const canUndo = latest && undo && latest.session.babyId === babyId
    && latest.sessionType === undo.activity.sessionType
    && latest.session.id === undo.activity.session.id
    && latest.session.updatedAt === undo.activity.session.updatedAt
    && latest.timestamp === undo.activity.timestamp;
  const activeBabyId = useHomeStore(state => state.activeBabyId);
  const medicines = useHomeStore(state => state.medicines);
  const medicineLogs = useHomeStore(state => state.medicineLogs);
  const solidFoods = useHomeStore(state => state.solidFoods);
  const language = i18n.language;
  const groups = useMemo(() => {
    const extras = babyId === activeBabyId ? { medicines, medicineLogs, solidFoods } : {};
    const items = buildHistoryItems(data, filter, { language, ...extras });
    return groupHistoryItems(items, language);
  }, [data, filter, language, activeBabyId, babyId, medicines, medicineLogs, solidFoods]);

  if (!babyId) return <NoBabiesHeader />;

  async function confirmUndo() {
    if (!canUndo || undoBusy) return;
    const { activity } = undo;
    setUndoBusy(true);
    try {
      await deleteDashboardRecentActivity(activity);
      toast.withUndo(t('dashboard.activityUndone'), () => {
        void restoreDashboardRecentActivity(activity)
          .then(() => toast.success(t('dashboard.activityRestored')))
          .catch(() => toast.error(t('dashboard.restoreFailed')));
      }, 7000, t('common.restore'));
    } catch {
      toast.error(t('dashboard.undoFailed'));
    } finally {
      setUndoBusy(false);
      setUndo(null);
    }
  }

  return (
    <>
      <Header title={t('routine.timeline')} />
      <div className="p-5 space-y-5">
        <div className="timeline-filters">
          {filters.map(({ id, label }) => (
            <button key={id} onClick={() => setFilter(id)} aria-pressed={id === filter}>{t(label)}</button>
          ))}
        </div>
        {groups.map(group => (
          <section key={group.date}>
            <h2 className="routine-title mb-3">{group.dateLabel}</h2>
            <div className="routine-panel">
              {group.items.map(item => {
                const Icon = icons[item.icon];
                const activity = recent.get(item.id);
                const time = format(parseISO(item.timestamp), language === 'he' ? 'HH:mm' : 'h:mm a');
                const content = (
                  <>
                    <span className="routine-icon" style={{ color: item.color }}><Icon size={21} /></span>
                    <span className="grid flex-1 min-w-0 wrap-anywhere py-2">
                      {item.details}
                      {item.subDetails && <small className="routine-caption">{item.subDetails}</small>}
                    </span>
                    <time dateTime={item.timestamp} dir="ltr">{time}</time>
                  </>
                );
                return (
                  <div key={item.id} className="routine-row recent-row">
                    {activity ? (
                      <button type="button" className="flex flex-1 min-w-0 items-center gap-2 text-start"
                        title={t('dashboard.quickEdit')} onClick={() => setEditing(activity)}>
                        {content}
                      </button>
                    ) : content}
                    {activity && activity === latest && (
                      <button type="button" className="p-3 -me-2 text-gray-500" disabled={undoBusy}
                        aria-label={t('dashboard.undoLast')} title={t('dashboard.undoLast')}
                        onClick={() => setUndo({ activity, label: `${item.details} · ${group.dateLabel} · ${time}` })}>
                        <Undo2 size={18} className="rtl:rotate-180" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        {!groups.length && <p className="text-center routine-caption">{t('routine.empty')}</p>}
        {['all', 'feeding', 'medicine'].includes(filter) && (
          <p className="text-center routine-caption">{t('routine.historyExtras')}</p>
        )}
        {hasMore && (
          <div className="flex flex-col items-center gap-2 py-2">
            <Button
              type="button"
              variant="outline"
              onClick={loadMore}
              disabled={isLoadingMore}
            >
              {isLoadingMore ? (
                <LoaderCircle className="w-4 h-4 me-2 animate-spin" />
              ) : (
                <ChevronDown className="w-4 h-4 me-2" />
              )}
              {isLoadingMore ? t('stats.loadingOlder') : t('stats.loadOlder')}
            </Button>
            {loadMoreError && (
              <p className="text-sm text-red-600" role="alert">{t('stats.loadOlderError')}</p>
            )}
          </div>
        )}
      </div>
      {editing && editing.session.babyId === babyId && (
        <EditSessionModal isOpen onClose={() => setEditing(null)}
          sessionType={editing.sessionType} session={editing.session} />
      )}
      {canUndo && (
        <UndoActivityDialog activityLabel={undo.label} busy={undoBusy}
          onCancel={() => setUndo(null)} onConfirm={confirmUndo} />
      )}
    </>
  );
}
