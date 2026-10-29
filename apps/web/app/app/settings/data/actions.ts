'use server';

import { tracedAction } from '@/lib/request-context';
import { readNumbers, saveSection } from '../_components/save';
import type { SectionState } from '../_components/section-state';

// Settings › Data and security: how long raw emails and AI inputs are kept. The operator's to change
// (read-only for clients, 02 §2.11).

export const saveRetentionAction = tracedAction(
  async (_prev: SectionState, formData: FormData): Promise<SectionState> =>
    saveSection(formData, {
      path: '/app/settings/data',
      department: 'all',
      denied: 'Only your Marsa operator can change how long data is kept.',
      fields: ['aiCallInputsDays', 'rawEmailDays'],
      prefix: 'dataRetention.',
      done: 'Saved.',
      build: (v, { currency }) => {
        const { numbers, errors } = readNumbers(
          v,
          { aiCallInputsDays: 'number', rawEmailDays: 'number' },
          currency,
        );
        if (Object.keys(errors).length) return { fieldErrors: errors };
        return { patch: { dataRetention: numbers } };
      },
    }),
);
