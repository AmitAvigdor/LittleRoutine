import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Milk, type LucideIcon } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { FEATURE_LABEL_KEYS, getFeatureShortcut, type FeatureId } from './featureCatalog';

const tones: Partial<Record<FeatureId, string>> = {
  breast: 'poppy', feed: 'poppy', sleep: 'purple', diaper: 'mint', medicine: 'gold',
  bag: 'gold', 'solid-foods': 'mint', diary: 'poppy', 'milk-stash': 'blue',
  milestones: 'gold', teething: 'poppy', walks: 'mint', growth: 'gold', stats: 'purple',
  play: 'gold', pediatrician: 'mint',
};

export function FeatureIcon({ id, icon: Icon }: { id: FeatureId; icon: LucideIcon }) {
  return (
    <span className="routine-icon" style={{ color: `var(--${tones[id] ?? 'blue'})` }}>
      <Icon size={22} aria-hidden />
    </span>
  );
}

export function Shortcuts({ ids, quick = false }: { ids: FeatureId[]; quick?: boolean }) {
  const { t } = useTranslation();
  const preference = useAppStore(state => state.settings?.feedingTypePreference);
  return (
    <div className={quick ? 'quick-grid' : 'favorite-grid'}>
      {ids.map(id => {
        const feature = getFeatureShortcut(id, preference);
        if (!feature) return null;
        return (
          <Link key={id} to={feature.path}>
            <FeatureIcon id={id} icon={id === 'feed' ? Milk : feature.Icon} />
            {t(FEATURE_LABEL_KEYS[id])}
          </Link>
        );
      })}
    </div>
  );
}
