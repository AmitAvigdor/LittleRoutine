import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Baby, Bell, ChevronRight, FileText, Languages, LogOut, Pencil, Settings, Star, Users,
} from 'lucide-react';
import { Header, NoBabiesHeader } from '@/components/layout/Header';
import { useAppStore } from '@/stores/appStore';
import { useAuth } from '@/features/auth/AuthContext';
import { FEATURE_GROUPS, FEATURE_LABEL_KEYS, getFeatureShortcut, MAX_FAVORITES, type FeatureId } from '@/features/featureCatalog';
import { FeatureIcon, Shortcuts } from '@/features/Shortcuts';
import { toast } from '@/stores/toastStore';

export function MoreView() {
  const { t } = useTranslation();
  const { selectedBaby, babies, settings, favoriteFeatureIds, toggleFavoriteFeature } = useAppStore();
  const { logout, user } = useAuth();

  if (babies.length === 0) return <NoBabiesHeader />;

  const profiles = '/more/babies';
  const edit = selectedBaby ? `${profiles}/${selectedBaby.id}/edit` : profiles;
  const links = [
    { label: 'routine.profiles', path: profiles, icon: Baby },
    { label: 'routine.sharing', path: selectedBaby && selectedBaby.userId === user?.uid ? edit + '#sharing' : profiles, icon: Users },
    { label: 'routine.notifications', path: '/more/settings#notifications', icon: Bell },
    { label: 'routine.appearance', path: '/more/settings#appearance', icon: Languages },
    { label: 'more.exportData', path: '/more/export', icon: FileText },
    { label: 'routine.allSettings', path: '/more/settings', icon: Settings },
  ];

  function toggle(id: FeatureId) {
    if (!favoriteFeatureIds.includes(id) && favoriteFeatureIds.length >= MAX_FAVORITES) {
      toast.error(t('more.maxFavorites', { max: MAX_FAVORITES }));
      return;
    }
    toggleFavoriteFeature(id);
  }

  return (
    <div>
      <Header title={t('more.title')} />
      <div className="p-5 space-y-6">
        <section>
          <div className="routine-heading">
            <h2 className="routine-title">{t('routine.favorites')}</h2>
            <span className="routine-caption" dir="ltr">{favoriteFeatureIds.length} / {MAX_FAVORITES}</span>
          </div>
          <p className="routine-caption mb-3">{t('more.featuresSubtitle', { max: MAX_FAVORITES })}</p>
          <Shortcuts ids={favoriteFeatureIds} />
        </section>

        {FEATURE_GROUPS.map(group => (
          <section key={group.title}>
            <h2 className="routine-title mb-3">{t('routine.' + group.title)}</h2>
            <div className="routine-panel">
              {group.ids.map(id => {
                const feature = getFeatureShortcut(id, settings?.feedingTypePreference);
                if (!feature) return null;
                const name = t(FEATURE_LABEL_KEYS[id]);
                const pinned = favoriteFeatureIds.includes(id);
                return (
                  <div key={id} className="routine-row">
                    <Link to={feature.path} className="flex flex-1 gap-3 items-center py-2">
                      <FeatureIcon id={id} icon={feature.Icon} />
                      {name}
                    </Link>
                    <button type="button" aria-pressed={pinned}
                      aria-label={t(pinned ? 'routine.unpin' : 'routine.pin', { name })}
                      className="pin-feature" onClick={() => toggle(id)}>
                      <Star size={19} fill={pinned ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        <section>
          <div className="routine-heading">
            <h2 className="routine-title">{t('more.settings')}</h2>
            {selectedBaby && <Link to={edit} className="routine-link"><Pencil size={15} />{t('common.edit')} {selectedBaby.name}</Link>}
          </div>
          <div className="routine-panel">
            {links.map(({ label, path, icon: Icon }) => (
              <Link to={path} key={label} className="routine-row">
                <Icon size={20} /><span className="flex-1">{t(label)}</span><ChevronRight size={17} className="rtl:rotate-180" />
              </Link>
            ))}
            <button onClick={logout} className="routine-row text-red-500">
              <LogOut size={20} />{t('common.signOut')}
            </button>
          </div>
        </section>
        <p className="text-center routine-caption">{t('more.version')}</p>
      </div>
    </div>
  );
}
