import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Moon, Sun } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { toast } from '@/stores/toastStore';
import { updateSettings } from '@/lib/firestore';
import type { UpdateAppSettingsInput } from '@/types';

export function HomePreferences() {
  const { t, i18n } = useTranslation();
  const { settings, setSettings, nightMode, setNightMode } = useAppStore();
  const [saving, setSaving] = useState(false);
  if (!settings) return null;
  const hebrew = i18n.language.startsWith('he');

  async function save(change: UpdateAppSettingsInput) {
    if (!settings || saving) return;
    setSaving(true);
    setSettings({ ...settings, ...change });
    try {
      await updateSettings(settings.id, change);
    } catch {
      setSettings(settings);
      toast.error(t('settings.saveError'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button disabled={saving} className="home-language" lang={hebrew ? 'en' : 'he'}
        onClick={() => save({ languagePreference: hebrew ? 'en' : 'he' })}>
        {hebrew ? 'English' : 'עברית'}
      </button>
      <button disabled={saving} className="home-theme" aria-label={t(nightMode ? 'routine.light' : 'routine.dark')}
        onClick={() => settings.nightModeAutoEnabled ? setNightMode(!nightMode) : save({ nightModeEnabled: !nightMode })}>
        {nightMode ? <Sun size={20} /> : <Moon size={20} />}
      </button>
    </>
  );
}
