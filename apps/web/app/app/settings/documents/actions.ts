'use server';

import { tracedAction } from '@/lib/request-context';
import { readNumbers, saveSection } from '../_components/save';
import type { SectionState } from '../_components/section-state';

// Settings › Documents (02 §2.11): the Documentation Officer's tolerances and name matching, and the
// Shipment Controller's chase lead times.

const NUMBERS = {
  'weightTolerance.percent': 'number',
  'weightTolerance.absoluteKg': 'number',
  'volumeTolerance.percent': 'number',
  'volumeTolerance.absoluteCbm': 'number',
  'nameMatch.matchAt': 'number',
  'nameMatch.warnAt': 'number',
  'chaseLeadTimeHours.beforeEta': 'number',
  'chaseLeadTimeHours.beforeEtd': 'number',
} as const;

export const saveDocumentsAction = tracedAction(
  async (_prev: SectionState, formData: FormData): Promise<SectionState> =>
    saveSection(formData, {
      path: '/app/settings/documents',
      department: 'operations',
      denied: 'Only the owner or an operations manager can change this.',
      fields: [...Object.keys(NUMBERS), 'pieceCountExact'],
      prefix: 'documents.',
      done: 'Saved. The next document is checked with it.',
      build: (v, { currency }) => {
        const { numbers: n, errors } = readNumbers(v, NUMBERS, currency);
        if (Object.keys(errors).length) return { fieldErrors: errors };
        return {
          patch: {
            documents: {
              weightTolerance: {
                percent: n['weightTolerance.percent'],
                absoluteKg: n['weightTolerance.absoluteKg'],
              },
              volumeTolerance: {
                percent: n['volumeTolerance.percent'],
                absoluteCbm: n['volumeTolerance.absoluteCbm'],
              },
              pieceCountExact: v.pieceCountExact === 'on',
              // Name matching is typed as a percentage and stored as a share (0.92).
              nameMatch: { matchAt: n['nameMatch.matchAt']! / 100, warnAt: n['nameMatch.warnAt']! / 100 },
              chaseLeadTimeHours: {
                beforeEta: n['chaseLeadTimeHours.beforeEta'],
                beforeEtd: n['chaseLeadTimeHours.beforeEtd'],
              },
            },
          },
        };
      },
    }),
);
