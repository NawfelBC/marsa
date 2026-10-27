// Labels shared by the list of sources and one source's page.

export const KIND: Record<string, string> = {
  sop: 'Procedure',
  customer_rule: 'Customer rule',
  faq: 'Questions and answers',
  email_thread: 'Email thread',
  other: 'Other',
};

export const STATUS: Record<string, { text: string; tone: 'ok' | 'info' | 'crit' }> = {
  ready: { text: 'Ready', tone: 'ok' },
  processing: { text: 'Reading', tone: 'info' },
  failed: { text: 'Could not read', tone: 'crit' },
};
