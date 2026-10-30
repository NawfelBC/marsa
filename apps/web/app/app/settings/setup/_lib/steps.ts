// The onboarding checklist (08 §Settings → Setup, 02 §2.11): connect a mailbox, upload rate sheets, set
// the rules, pass the golden test, train the team, then go live. Each step's state comes from data.

export interface SetupFacts {
  mailboxesConnected: number;
  activeRateSheets: number;
  /** Pricing crew are hired: rate sheets and margins matter. */
  pricesQuotes: boolean;
  marginRules: number;
  hiredCrew: number;
  goldenPassed: number;
  isDemo: boolean;
  activeUsers: number;
  signedInUsers: number;
  crewActive: number;
  /** M14: the latest finished history import, if any (rates it found), and the window it reads. */
  pastEmails: { imported: boolean; rates: number; days: number };
}

export interface SetupStep {
  id: string;
  title: string;
  detail: string;
  done: boolean;
  action: { label: string; href: string };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function setupSteps(f: SetupFacts): SetupStep[] {
  const steps: SetupStep[] = [
    {
      id: 'mailbox',
      title: 'Connect a mailbox',
      detail: f.mailboxesConnected
        ? `${plural(f.mailboxesConnected, 'mail connection', 'mail connections')} connected`
        : 'Your crew starts when your shared mailbox is connected',
      done: f.mailboxesConnected > 0,
      action: { label: 'Connections', href: '/app/settings/connections' },
    },
  ];
  if (f.pricesQuotes) {
    steps.push(
      {
        id: 'rates',
        title: 'Upload your rate sheets',
        detail: f.activeRateSheets
          ? `${plural(f.activeRateSheets, 'rate sheet', 'rate sheets')} in use`
          : 'Quotes are priced only from your own rates',
        done: f.activeRateSheets > 0,
        action: { label: 'Rate sheets', href: '/app/settings/rate-sheets' },
      },
      {
        id: 'history',
        title: `Past emails imported (${f.pastEmails.days} days)`,
        detail: f.pastEmails.imported
          ? `${plural(f.pastEmails.rates, 'rate', 'rates')} found in your past emails`
          : 'Your sent quotes and partner rates become rate memory',
        done: f.pastEmails.imported,
        action: { label: 'Import past emails', href: '/app/settings/connections#import' },
      },
      {
        id: 'rules',
        title: 'Set your margins and rules',
        detail: f.marginRules
          ? `${plural(f.marginRules, 'margin rule', 'margin rules')} set`
          : 'No margin rule yet: quotes use the default margin',
        done: f.marginRules > 0,
        action: { label: 'Pricing and margins', href: '/app/settings/pricing' },
      },
    );
  }
  steps.push(
    {
      id: 'golden',
      title: 'Pass the golden test',
      detail: f.isDemo
        ? 'Not needed for the demo company'
        : `${f.goldenPassed} of ${plural(f.hiredCrew, 'crew member', 'crew members')} passed on your own examples`,
      done: f.isDemo || (f.hiredCrew > 0 && f.goldenPassed >= f.hiredCrew),
      action: { label: 'Your crew', href: '/app/crew' },
    },
    {
      id: 'team',
      title: 'Train your team',
      detail: `${f.signedInUsers} of ${plural(f.activeUsers, 'person', 'people')} signed in`,
      done: f.activeUsers > 0 && f.signedInUsers >= f.activeUsers,
      action: { label: 'Team and access', href: '/app/settings/team' },
    },
    {
      id: 'live',
      title: 'Go live',
      detail: f.crewActive
        ? `${f.crewActive} of ${plural(f.hiredCrew, 'crew member', 'crew members')} active`
        : 'Your operator switches the crew to Active after the go-live review',
      done: f.hiredCrew > 0 && f.crewActive >= f.hiredCrew,
      action: { label: 'Crew', href: '/app/settings/crew' },
    },
  );
  return steps;
}
