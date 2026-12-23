import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { FEATURE_LABEL_KEYS, QUICK_LOG_OPTIONS, type FeatureId } from '@/features/featureCatalog';
import { Shortcuts } from '@/features/Shortcuts';
import { HomeDialog } from './HomeDialog';

export function QuickLog() {
  const { t } = useTranslation();
  const ids = useAppStore(state => state.quickLogIds);
  const setIds = useAppStore(state => state.setQuickLogIds);
  const [draft, setDraft] = useState<FeatureId[] | null>(null);

  return (
    <section>
      <div className="routine-heading">
        <h2 className="routine-title">{t('routine.quick')}</h2>
        <button className="routine-link" onClick={() => setDraft(ids)}>{t('routine.customize')}</button>
      </div>
      <Shortcuts ids={ids} quick />
      {draft && (
        <HomeDialog title={t('routine.choose')} onDismiss={() => setDraft(null)}>
          <div className="grid grid-cols-2 gap-2">
            {QUICK_LOG_OPTIONS.map(id => {
              const selected = draft.includes(id);
              return (
                <button key={id} className="quick-option" aria-pressed={selected}
                  disabled={!selected && draft.length === ids.length}
                  onClick={() => setDraft(selected ? draft.filter(key => key !== id) : [...draft, id])}>
                  {selected && <Check size={16} />}{t(FEATURE_LABEL_KEYS[id])}
                </button>
              );
            })}
          </div>
          <div className="home-actions">
            <button onClick={() => setDraft(null)}>{t('common.cancel')}</button>
            <button className="home-primary" disabled={draft.length !== ids.length}
              onClick={() => { setIds(draft); setDraft(null); }}>{t('common.save')} ({draft.length}/{ids.length})</button>
          </div>
        </HomeDialog>
      )}
    </section>
  );
}
