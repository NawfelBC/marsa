'use server';

import { LIMITED_APPROVAL_KINDS } from '@marsa/core/rules';
import { tracedAction } from '@/lib/request-context';
import { readNumbers, saveSection } from '../_components/save';
import type { SectionState } from '../_components/section-state';

// Settings › Approvals (02 §2.11): who approves quotes below the floor, the amount limits per role, how
// long an approval waits, and the policies only the operator may switch on (§2.5.3).

const LIMIT_FIELDS = Object.fromEntries(
  LIMITED_APPROVAL_KINDS.flatMap((k) => [
    [`limits.${k}.staffMaxMinor`, 'money' as const],
    [`limits.${k}.managerMaxMinor`, 'money' as const],
  ]),
);
const EXPIRY_FIELDS = {
  'expiryHours.send_quote': 'number',
  'expiryHours.send_chase': 'number',
  'expiryHours.send_followup': 'number',
  'expiryHours.default': 'number',
} as const;
const POLICY_FIELDS = [
  'policies.allowPolicyApprovals',
  'policies.editable',
  'policies.chasesReviewed',
  'policies.autoPostCleanInvoices',
  'policies.concierge.autoReplyStatus',
  'policies.concierge.instantPrices',
] as const;
const FIELDS = [
  'belowMinimumMarginRequires',
  'bulkChases',
  'limits.submit_tender.requiredRole',
  ...Object.keys(LIMIT_FIELDS),
  ...Object.keys(EXPIRY_FIELDS),
  ...POLICY_FIELDS,
];

export const saveApprovalsAction = tracedAction(
  async (_prev: SectionState, formData: FormData): Promise<SectionState> =>
    saveSection(formData, {
      path: '/app/settings/approvals',
      department: 'all',
      denied: 'Only the owner can change who approves what.',
      fields: FIELDS,
      prefix: 'approvals.',
      done: 'Saved. The next approvals follow it.',
      build: (v, { operator, currency }) => {
        const { numbers, errors } = readNumbers(v, { ...LIMIT_FIELDS, ...EXPIRY_FIELDS }, currency);
        if (Object.keys(errors).length) return { fieldErrors: errors };
        const limits = Object.fromEntries(
          LIMITED_APPROVAL_KINDS.map((k) => [
            k,
            {
              staffMaxMinor: numbers[`limits.${k}.staffMaxMinor`],
              managerMaxMinor: numbers[`limits.${k}.managerMaxMinor`],
            },
          ]),
        );
        const on = (k: string) => v[k] === 'on';
        const allow = on('policies.allowPolicyApprovals');
        const editable = allow && on('policies.editable');
        return {
          patch: {
            approvals: {
              belowMinimumMarginRequires: v.belowMinimumMarginRequires,
              // Clean invoice batches are always approved as one; chases together only when chosen.
              bulkApproveKinds: on('bulkChases')
                ? ['post_supplier_invoice', 'send_chase']
                : ['post_supplier_invoice'],
              limits: { ...limits, submit_tender: { requiredRole: v['limits.submit_tender.requiredRole'] } },
              expiryHours: {
                send_quote: numbers['expiryHours.send_quote'],
                send_chase: numbers['expiryHours.send_chase'],
                send_followup: numbers['expiryHours.send_followup'],
                default: numbers['expiryHours.default'],
              },
              // Policies are the operator's (§2.5.3): a client's form does not send them.
              ...(operator
                ? {
                    // A disabled switch is not sent: policies change only when their switches could be
                    // used (the operator had already allowed policies), and never stay on without it.
                    policies: {
                      allowPolicyApprovals: allow,
                      // "Document chases …" on means a person reviews them: the policy is the opposite.
                      autoSendRoutineChases: editable && !on('policies.chasesReviewed'),
                      autoPostCleanInvoices: editable && on('policies.autoPostCleanInvoices'),
                      'concierge.autoReplyStatus': editable && on('policies.concierge.autoReplyStatus'),
                      // Not available in this version (B90).
                      'concierge.instantPrices': false,
                    },
                  }
                : {}),
            },
          },
        };
      },
    }),
);
