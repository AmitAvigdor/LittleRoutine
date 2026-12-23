import { useEffect, useState } from 'react';
import type { MilkStash, VolumeUnit } from '@/types';
import { availableMilk } from './availableMilk';

export function useAvailableMilk(items: MilkStash[], unit: VolumeUnit) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const interval = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return availableMilk(items, unit, now);
}
