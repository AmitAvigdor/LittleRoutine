import { convertVolume, type MilkStash, type VolumeUnit } from '@/types';

export function availableMilk(items: MilkStash[], unit: VolumeUnit, now: number) {
  const totals = {
    fridge: { volume: 0, count: 0 },
    freezer: { volume: 0, count: 0 },
  };
  for (const item of items) {
    if (item.isUsed || item.isInUse || !(Date.parse(item.expirationDate) > now)) continue;
    const location = totals[item.location];
    location.volume += convertVolume(item.volume, item.volumeUnit, unit);
    location.count++;
  }
  return totals;
}
