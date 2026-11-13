import { describeResult, runInbox, type AiMode } from './inbox-run';

// `pnpm demo:inbox-check` (B280): one guest email written straight to demo@usemarsa.com goes end to end
// through the real worker on the in-memory mailbox, offline from recordings: stored, read, classified,
// handed to the Pricing Officer, and a priced draft waiting for review. Exit 1 otherwise.
// `-- --record` records the AI answers once (needs GEMINI_API_KEY); `-- --live` uses Gemini directly.

const mode: AiMode = process.argv.includes('--record')
  ? 'record'
  : process.argv.includes('--live')
    ? 'live'
    : 'offline';
const base = new URL(process.env.DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5432/marsa');
base.pathname = '/marsa_inbox_check';

const [result] = await runInbox({
  databaseUrl: base.toString(),
  ai: mode,
  emails: [
    {
      key: 'guest-road',
      fromName: 'Layla Haddad',
      fromAddress: 'layla.haddad@gmail.com',
      subject: 'Quote please: 2 pallets Jebel Ali to Riyadh',
      body: [
        'Hello,',
        '',
        'Could you quote trucking for 2 pallets of general cargo from Jebel Ali to Riyadh?',
        'Total 640 kg, 2.4 cbm, not stackable. Ready on Thursday. Door delivery in Riyadh (Al Olaya).',
        '',
        'Thanks,',
        'Layla Haddad',
        'Haddad Trading',
      ].join('\n'),
    },
  ],
});
process.stdout.write(`\n${describeResult(result!)}\n\n`);
const ok = result?.card && (result.card.result.tone === 'ok' || result.card.result.tone === 'accent');
process.stdout.write(
  ok ? 'demo:inbox-check passed\n' : 'demo:inbox-check FAILED: the email did not end in a draft\n',
);
process.exit(ok ? 0 : 1);
