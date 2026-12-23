import { useMemo } from 'react';
import { format, parseISO } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { Moon, Milk } from 'lucide-react';
import { useHomeStore } from '@/stores/homeStore';
import { FeatureIcon } from '@/features/Shortcuts';
import type { StatsDataSnapshot } from './statsProcessing';
import { weeklyTrends } from './weeklyTrends';

export function WeeklyTrends({ data, babyId, now }: { data: StatsDataSnapshot; babyId?: string; now: number }) {
  const { t, i18n } = useTranslation();
  const foods = useHomeStore(state => state.activeBabyId === babyId ? state.solidFoods : null);
  const date = format(now, 'yyyy-MM-dd');
  const trends = useMemo(() => weeklyTrends(data, foods ?? [], parseISO(date)), [data, foods, date]);

  return (
    <section className="space-y-3">
      <h2 className="routine-title">{t('routine.lastWeek')}</h2>
      {trends.map(({ key, values, mean, change }) => {
        const sleep = key === 'sleep';
        const peak = Math.max(1, ...values.map(({ value }) => value));
        return (
          <article key={key} className="routine-panel p-4">
            <h3 className="routine-title flex gap-2 items-center">
              <FeatureIcon id={sleep ? 'sleep' : 'feed'} icon={sleep ? Moon : Milk} />
              {t(sleep ? 'features.sleep' : 'routine.feeds')}
            </h3>
            <div className="mt-2 flex items-baseline gap-2">
              <strong className="text-2xl">
                {mean === null ? '—' : +mean.toFixed(1)} {sleep && t('routine.hourUnit')}
              </strong>
              <span className="routine-caption">{t('routine.dailyAverage')}</span>
            </div>
            {change !== null && (
              <p className="routine-caption"><bdi dir="ltr">{change > 0 ? '+' : ''}{change}%</bdi> {t('routine.compared')}</p>
            )}
            <div className="weekly-bars" style={{ color: sleep ? 'var(--purple)' : 'var(--poppy)' }}>
              {values.map(({ day, value }) => (
                <div key={day.getTime()}>
                  <b>{value ? +value.toFixed(1) : '—'}</b>
                  <span style={{ height: value ? Math.max(3, value / peak * 56) : 1 }} />
                  <time dateTime={format(day, 'yyyy-MM-dd')} title={day.toLocaleDateString(i18n.language)}>
                    {day.toLocaleDateString(i18n.language, { weekday: 'narrow' })}
                  </time>
                </div>
              ))}
            </div>
          </article>
        );
      })}
      <p className="routine-caption">{t('routine.tracked')}</p>
    </section>
  );
}
