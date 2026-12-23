import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Header, NoBabiesHeader } from '@/components/layout/Header';
import { Card } from '@/components/ui/Card';
import { useAppStore } from '@/stores/appStore';
import { useAuth } from '@/features/auth/AuthContext';
import { BABY_COLOR_CONFIG, calculateBabyAge } from '@/types';
import { getFeatureShortcuts, MAX_FAVORITES } from '@/features/featureCatalog';
import type { FeatureId } from '@/features/featureCatalog';
import { toast } from '@/stores/toastStore';
import { clsx } from 'clsx';
import {
  Settings,
  FileText,
  LogOut,
  ChevronRight,
  Users,
  Edit,
  Star,
} from 'lucide-react';

const FEATURE_LABEL_KEYS: Record<FeatureId, string> = {
  feed: 'features.feedGeneric',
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

export function MoreView() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { selectedBaby, babies, settings, favoriteFeatureIds, toggleFavoriteFeature } = useAppStore();
  const { logout } = useAuth();

  if (babies.length === 0) {
    return <NoBabiesHeader />;
  }

  const babyColor = selectedBaby?.color
    ? BABY_COLOR_CONFIG[selectedBaby.color]?.hex
    : '#9c27b0';

  const babyAge = selectedBaby?.birthDate
    ? calculateBabyAge(selectedBaby.birthDate, i18n.language)
    : null;

  const features = getFeatureShortcuts(settings?.feedingTypePreference).map((feature) =>
    feature.id === 'feed'
      ? { ...feature, label: 'Feed' }
      : feature
  );

  const handleToggleFavorite = (featureId: FeatureId) => {
    const isFavorite = favoriteFeatureIds.includes(featureId);
    if (!isFavorite && favoriteFeatureIds.length >= MAX_FAVORITES) {
      toast.error(t('more.maxFavorites', { max: MAX_FAVORITES }));
      return;
    }

    toggleFavoriteFeature(featureId);
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100">
      <Header title={t('more.title')} showBabySwitcher={false} />

      <div className="px-4 py-4 space-y-5">
        {/* Current Baby Card */}
        {selectedBaby && (
          <Card
            className="relative overflow-hidden"
            style={{
              background: `linear-gradient(135deg, ${babyColor}15 0%, ${babyColor}05 100%)`,
              borderColor: `${babyColor}30`,
            }}
          >
            <div className="flex items-center gap-4">
              <div
                className="w-18 h-18 rounded-full flex items-center justify-center text-white text-2xl font-bold shadow-lg ring-4 ring-white/50"
                style={{ backgroundColor: babyColor }}
              >
                {selectedBaby.photoUrl ? (
                  <img
                    src={selectedBaby.photoUrl}
                    alt={selectedBaby.name}
                    className="w-16 h-16 rounded-full object-cover"
                  />
                ) : (
                  <span className="text-3xl">👶</span>
                )}
              </div>
              <div className="flex-1">
                <h3 className="text-xl font-bold text-gray-900">{selectedBaby.name}</h3>
                {babyAge && (
                  <p className="text-sm text-gray-600 mt-0.5">{babyAge.text}</p>
                )}
              </div>
              <button
                onClick={() => navigate(`/more/babies/${selectedBaby.id}/edit`)}
                className="p-3 rounded-xl hover:bg-white/50 transition-colors"
              >
                <Edit className="w-5 h-5 text-gray-500" />
              </button>
            </div>

            <button
              onClick={() => navigate('/more/babies')}
              className="w-full mt-4 flex items-center justify-center gap-2 py-3 border-t border-gray-200/50 text-sm font-semibold text-gray-600 hover:text-gray-900 transition-colors"
            >
              <Users className="w-4 h-4" />
              {t('baby.manageAll')}
            </button>
          </Card>
        )}

        {/* Features Grid */}
        <div>
          <div className="flex items-center gap-2 mb-3 px-1">
            <span className="text-base">🧰</span>
            <div>
              <h3 className="text-sm font-bold text-gray-700">{t('more.features')}</h3>
              <p className="text-xs text-gray-500 mt-0.5">
                {t('more.featuresSubtitle', { max: MAX_FAVORITES })}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-4 gap-3">
            {features.map(({ id, Icon, label, path, color }) => (
              <div
                key={id}
                className="relative bg-white rounded-2xl shadow-sm border border-gray-100 hover:shadow-md transition-all duration-200"
              >
                <button
                  type="button"
                  aria-label={`${favoriteFeatureIds.includes(id) ? 'Remove' : 'Add'} ${label} favorite`}
                  onClick={() => handleToggleFavorite(id)}
                  className={clsx(
                    'absolute top-2 right-2 z-10 w-8 h-8 rounded-full flex items-center justify-center transition-colors',
                    favoriteFeatureIds.includes(id)
                      ? 'bg-amber-100 text-amber-500'
                      : 'bg-gray-100 text-gray-400 hover:text-amber-500'
                  )}
                >
                  <Star className={clsx('w-4 h-4', favoriteFeatureIds.includes(id) && 'fill-current')} />
                </button>

                <button
                  onClick={() => navigate(path)}
                  className="w-full flex flex-col items-center p-3 rounded-2xl hover:scale-105 transition-all duration-200 active:scale-95"
                >
                  <div
                    className="w-12 h-12 rounded-xl flex items-center justify-center mb-2 shadow-sm"
                    style={{
                      background: `linear-gradient(135deg, ${color} 0%, ${color}cc 100%)`,
                    }}
                  >
                    <Icon className="w-6 h-6 text-white" />
                  </div>
                  <span className="text-[11px] text-center text-gray-700 font-semibold leading-tight">
                    {t(FEATURE_LABEL_KEYS[id])}
                  </span>
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Settings & Data */}
        <div>
          <div className="flex items-center gap-2 mb-3 px-1">
            <span className="text-base">⚙️</span>
            <h3 className="text-sm font-bold text-gray-700">{t('more.settings')}</h3>
          </div>
          <Card padding="none">
            <button
              onClick={() => navigate('/more/settings')}
              className="w-full flex items-center gap-4 px-4 py-4 hover:bg-gray-50 transition-colors"
            >
              <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-gray-100 to-gray-200 flex items-center justify-center shadow-sm">
                <Settings className="w-5 h-5 text-gray-600" />
              </div>
              <span className="flex-1 text-left font-semibold text-gray-900">{t('more.settings')}</span>
              <ChevronRight className="w-5 h-5 text-gray-400" />
            </button>

            <div className="border-t border-gray-100 mx-4" />

            <button
              onClick={() => navigate('/more/export')}
              className="w-full flex items-center gap-4 px-4 py-4 hover:bg-gray-50 transition-colors"
            >
              <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-blue-100 to-blue-200 flex items-center justify-center shadow-sm">
                <FileText className="w-5 h-5 text-blue-600" />
              </div>
              <span className="flex-1 text-left font-semibold text-gray-900">{t('more.exportData')}</span>
              <ChevronRight className="w-5 h-5 text-gray-400" />
            </button>

            <div className="border-t border-gray-100 mx-4" />

            <button
              onClick={logout}
              className="w-full flex items-center gap-4 px-4 py-4 hover:bg-red-50 transition-colors"
            >
              <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-red-100 to-red-200 flex items-center justify-center shadow-sm">
                <LogOut className="w-5 h-5 text-red-500" />
              </div>
              <span className="flex-1 text-left font-semibold text-red-600">{t('common.signOut')}</span>
            </button>
          </Card>
        </div>

        {/* Version info */}
        <p className="text-xs text-center text-gray-400 pb-4">
          {t('more.version')}
        </p>
      </div>
    </div>
  );
}
