import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { format, parseISO } from 'date-fns';
import { BookHeart } from 'lucide-react';
import { Header, NoBabiesHeader } from '@/components/layout/Header';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useAuth } from '@/features/auth/AuthContext';
import { useAppStore } from '@/stores/appStore';
import { toast } from '@/stores/toastStore';
import { createDiaryEntry, subscribeToDiaryEntries } from '@/lib/firestore';
import type { DiaryEntry } from '@/types';

export default function DiaryView() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const babyId = useAppStore((state) => state.selectedBaby?.id);
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [date, setDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [limit, setLimit] = useState(30);

  useEffect(() => {
    if (babyId) return subscribeToDiaryEntries(babyId, setEntries, limit);
  }, [babyId, limit]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!babyId || !user || !notes.trim() || saving) return;
    setSaving(true);
    try {
      await createDiaryEntry(babyId, user.uid, { date, title: title.trim() || null, notes: notes.trim() });
      setTitle('');
      setNotes('');
      toast.success(t('common.saved'));
    } catch {
      toast.error(t('routine.failed'));
    } finally {
      setSaving(false);
    }
  }

  if (!babyId) return <NoBabiesHeader />;
  return (
    <>
      <Header title={t('routine.diary')} />
      <div className="p-5 space-y-4">
        <form onSubmit={save} className="routine-panel p-5 space-y-4">
          <h2 className="routine-title flex items-center gap-2"><BookHeart />{t('routine.newMemory')}</h2>
          <Input type="date" required label={t('routine.diaryDate')} value={date} onChange={e => setDate(e.target.value)} />
          <Input label={t('routine.diaryHeading')} value={title} onChange={e => setTitle(e.target.value)} />
          <textarea required aria-label={t('routine.diaryNote')} placeholder={t('routine.diaryNote')}
            className="w-full rounded-xl border border-gray-200 p-3" rows={3}
            value={notes} onChange={e => setNotes(e.target.value)} />
          <Button className="w-full" type="submit" disabled={!notes.trim() || saving}>{t('common.save')}</Button>
        </form>
        {!entries.length && <p className="text-center text-sm text-gray-500">{t('routine.noMemory')}</p>}
        {entries.map(entry => (
          <article key={entry.id} className="routine-panel p-5 space-y-2 wrap-anywhere">
            <time className="text-sm text-gray-500">{parseISO(entry.date).toLocaleDateString(i18n.language, { dateStyle: 'long' })}</time>
            {entry.title && <h2 className="routine-title">{entry.title}</h2>}
            {entry.photoUrl && <img src={entry.photoUrl} alt="" className="rounded-xl" />}
            <p dir="auto" className="whitespace-pre-wrap">{entry.notes}</p>
          </article>
        ))}
        {entries.length === limit && <Button onClick={() => setLimit(limit + 30)}>{t('stats.loadOlder')}</Button>}
      </div>
    </>
  );
}
