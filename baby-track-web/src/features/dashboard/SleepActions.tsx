import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { format } from 'date-fns';
import { Square } from 'lucide-react';
import { endSleepSession, updateSleepSession } from '@/lib/firestore';
import { toast } from '@/stores/toastStore';
import type { SleepSession } from '@/types';
import { HomeDialog } from './HomeDialog';

export function SleepActions({ session }: { session: SleepSession }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<'start' | 'end' | null>(null);
  const [time, setTime] = useState('');
  const [busy, setBusy] = useState(false);
  const endLabel = t(session.type === 'nap' ? 'routine.endNap' : 'routine.endNight');
  const pending = session.id.startsWith('optimistic-');
  const localFormat = "yyyy-MM-dd'T'HH:mm:ss";
  const selected = new Date(time);
  const valid = selected.getTime() <= Date.now() &&
    (editing === 'start' || selected.getTime() >= Date.parse(session.startTime));

  async function save() {
    if (!valid || busy || pending || !editing) return;
    setBusy(true);
    try {
      if (editing === 'start') {
        await updateSleepSession(session.id, { startTime: selected.toISOString() });
      } else {
        await endSleepSession(session.id, selected.toISOString());
      }
      toast.success(t('common.saved'));
      setEditing(null);
    } catch {
      toast.error(t('sleepScreen.saveError'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className="home-primary" disabled={pending} onClick={() => {
        setTime(format(new Date(), localFormat));
        setEditing('end');
      }}>
        <Square size={16} fill="currentColor" />{endLabel}
      </button>
      <button disabled={pending} onClick={() => {
        setTime(format(new Date(session.startTime), localFormat));
        setEditing('start');
      }}>{t('routine.editStart')}</button>
      {editing && (
        <HomeDialog title={t(editing === 'end' ? 'routine.confirmEnd' : 'routine.editStart')}
          busy={busy} onDismiss={() => setEditing(null)}>
          <label className="block text-sm">
            {t(editing === 'start' ? 'routine.startTime' : 'routine.endTime')}
            <input type="datetime-local" className="mt-2 w-full min-w-0 rounded-xl border p-3"
              min={editing === 'end' ? format(new Date(session.startTime), localFormat) : undefined}
              max={format(new Date(), localFormat)} step="1" value={time} onChange={event => setTime(event.target.value)} />
          </label>
          <div className="home-actions">
            <button disabled={busy} onClick={() => setEditing(null)}>{t('common.cancel')}</button>
            <button disabled={!valid || busy} onClick={save} className="home-primary">
              {editing === 'end' ? endLabel : t('common.save')}
            </button>
          </div>
        </HomeDialog>
      )}
    </>
  );
}
