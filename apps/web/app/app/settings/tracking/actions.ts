'use server';

import { tracedAction } from '@/lib/request-context';
import { numberOf } from '../_components/numbers';
import { saveSection } from '../_components/save';
import type { SectionState } from '../_components/section-state';

// Settings › Tracking (FEATURES-WOW §6.1): tracking on or off, the delay and free-time alert thresholds,
// the default free days. An empty default means "unknown": Marsa then asks instead of assuming.

const whole = (raw: string | undefined, min: number, max: number) => {
  const n = numberOf(raw);
  return n !== null && Number.isInteger(n) && n >= min && n <= max ? n : null;
};

export const saveTrackingAction = tracedAction(
  async (_prev: SectionState, formData: FormData): Promise<SectionState> =>
    saveSection(formData, {
      path: '/app/settings/tracking',
      department: 'operations',
      denied: 'Only the owner or an operations manager can change this.',
      fields: [
        'enabled',
        'delayThresholdHours',
        'freeTimeAlertDays',
        'defaultFreeDays',
        'defaultDetentionFreeDays',
        'staleAtSeaHours',
        'staleNearArrivalHours',
      ],
      prefix: 'tracking.',
      done: 'Saved. The next milestone and the next free-time check use it.',
      build: (v) => {
        const errors: Record<string, string> = {};
        const delay = whole(v.delayThresholdHours, 1, 720);
        if (delay === null) errors.delayThresholdHours = 'Enter whole hours, 1 to 720';
        const atSea = whole(v.staleAtSeaHours, 1, 720);
        if (atSea === null) errors.staleAtSeaHours = 'Enter whole hours, 1 to 720';
        const near = whole(v.staleNearArrivalHours, 1, 720);
        if (near === null) errors.staleNearArrivalHours = 'Enter whole hours, 1 to 720';
        const days = (v.freeTimeAlertDays ?? '')
          .split(/[,\s]+/)
          .filter(Boolean)
          .map((d) => whole(d, 0, 14));
        if (days.length === 0 || days.length > 5 || days.some((d) => d === null))
          errors.freeTimeAlertDays = 'Enter up to five whole days, 0 to 14, like 3, 1, 0';
        const optional = (key: 'defaultFreeDays' | 'defaultDetentionFreeDays') => {
          if ((v[key] ?? '').trim() === '') return null;
          const n = whole(v[key], 0, 60);
          if (n === null) errors[key] = 'Enter whole days, 0 to 60, or leave empty for unknown';
          return n;
        };
        const free = optional('defaultFreeDays');
        const detention = optional('defaultDetentionFreeDays');
        if (Object.keys(errors).length) return { fieldErrors: errors };
        return {
          patch: {
            tracking: {
              enabled: v.enabled === 'on',
              delayThresholdHours: delay,
              freeTimeAlertDays: [...new Set(days as number[])].sort((a, b) => b - a),
              defaultFreeDays: free,
              defaultDetentionFreeDays: detention,
              staleAtSeaHours: atSea,
              staleNearArrivalHours: near,
            },
          },
        };
      },
    }),
);
