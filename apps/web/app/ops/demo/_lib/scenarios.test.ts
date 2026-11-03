import { describe, expect, it } from 'vitest';
import { elapsedLabel, latestRun, scenarioView, type Progress, type RunStep } from './scenarios';

const t0 = new Date('2026-10-27T05:50:00Z');
const at = (s: number) => new Date(t0.getTime() + s * 1000);
const step = (over: Partial<RunStep> = {}): RunStep => ({
  runId: 'r1',
  key: 'quote_request',
  step: 1,
  traceId: 'tr-1',
  messageId: 'm1',
  at: t0,
  ...over,
});
const none: Progress = { actions: [], failures: [], messages: [] };
const quote = { doneWhen: ['quote.drafted'] };

describe('demo scenario status', () => {
  it('is idle before any run, running while the crew works, done at the first done action', () => {
    expect(scenarioView(quote, [], none, at(5)).status).toBe('idle');
    expect(scenarioView(quote, [step()], none, at(5))).toMatchObject({ status: 'running', elapsedMs: 5000 });
    const v = scenarioView(
      quote,
      [step()],
      {
        ...none,
        actions: [
          { traceId: 'tr-1', action: 'message.processed', at: at(4) },
          { traceId: 'tr-1', action: 'quote.drafted', at: at(41) },
        ],
      },
      at(90),
    );
    expect(v).toMatchObject({ status: 'done', elapsedMs: 41_000, traceId: 'tr-1' });
  });

  it('ignores other runs’ traces and reports a failed job or message', () => {
    const other = { traceId: 'tr-other', action: 'quote.drafted', at: at(3) };
    expect(scenarioView(quote, [step()], { ...none, actions: [other] }, at(5)).status).toBe('running');
    const failed = scenarioView(
      quote,
      [step()],
      { ...none, failures: [{ traceId: 'tr-1', jobName: 'quote.price', error: 'boom', at: at(20) }] },
      at(30),
    );
    expect(failed).toMatchObject({ status: 'failed', detail: 'quote.price: boom', elapsedMs: 20_000 });
    expect(
      scenarioView(quote, [step()], { ...none, messages: [{ id: 'm1', status: 'failed' }] }, at(30)).status,
    ).toBe('failed');
  });

  it('shows a missing offline recording as "not recorded" at once', () => {
    const v = scenarioView(
      quote,
      [step()],
      {
        ...none,
        failures: [
          {
            traceId: 'tr-1',
            jobName: 'quote.price',
            error: 'No recording for quote.extract_request (2aff22647). Input: {…}',
            at: at(3),
          },
        ],
      },
      at(5),
    );
    expect(v).toMatchObject({ status: 'not_recorded', detail: 'Not recorded: quote.extract_request' });
  });

  it('still shows "not recorded" when the crew finished on its written fallback', () => {
    const v = scenarioView(
      quote,
      [step()],
      {
        actions: [{ traceId: 'tr-1', action: 'quote.drafted', at: at(8) }],
        failures: [
          {
            traceId: 'tr-1',
            jobName: 'rates.draft_request',
            error: 'No recording for rates.draft_request (e136fc37d563). Input: {…}',
            at: at(4),
          },
        ],
        messages: [],
      },
      at(10),
    );
    expect(v).toMatchObject({ status: 'not_recorded', detail: 'Not recorded: rates.draft_request' });
  });

  it('says when a run has been silent for 10 minutes', () => {
    expect(scenarioView(quote, [step()], none, at(11 * 60)).detail).toMatch(/No progress/);
  });

  it('offers the follow-up once its first step landed, then follows the second step’s trace', () => {
    const owner = {
      doneWhen: ['approval.via_whatsapp'],
      followUp: { label: 'Reply YES', kind: 'owner_yes' as const, readyWhen: 'confirmation_asked' as const },
    };
    const first = step({ key: 'owner_approves', messageId: null });
    expect(scenarioView(owner, [first], none, at(5), false).status).toBe('running');
    expect(scenarioView(owner, [first], none, at(5), true)).toMatchObject({
      status: 'waiting',
      followUpReady: true,
    });
    const second = step({ key: 'owner_approves', step: 2, traceId: 'tr-2', messageId: null, at: at(20) });
    expect(scenarioView(owner, [first, second], none, at(25), true).status).toBe('running');
    const done = scenarioView(
      owner,
      [first, second],
      { ...none, actions: [{ traceId: 'tr-2', action: 'approval.via_whatsapp', at: at(24) }] },
      at(25),
    );
    expect(done).toMatchObject({ status: 'done', elapsedMs: 24_000 });

    const tender = {
      doneWhen: ['tender.priced'],
      followUp: {
        label: 'Start tender',
        kind: 'start_tender' as const,
        readyWhen: 'message_processed' as const,
      },
    };
    const sent = step({ key: 'tender' });
    expect(
      scenarioView(tender, [sent], { ...none, messages: [{ id: 'm1', status: 'new' }] }, at(5)).status,
    ).toBe('running');
    expect(
      scenarioView(tender, [sent], { ...none, messages: [{ id: 'm1', status: 'processed' }] }, at(5)).status,
    ).toBe('waiting');
  });

  it('takes the latest run of the scenario', () => {
    const runs = [
      step({ runId: 'old', traceId: 'a', at: t0 }),
      step({ runId: 'new', traceId: 'b', at: at(60) }),
      step({ runId: 'new', traceId: 'c', step: 2, at: at(70) }),
      step({ key: 'other', runId: 'x', at: at(90) }),
    ];
    expect(latestRun(runs, 'quote_request').map((s) => s.traceId)).toEqual(['b', 'c']);
    expect(latestRun(runs, 'missing')).toEqual([]);
  });

  it('labels elapsed time', () => {
    expect(elapsedLabel(null)).toBe('');
    expect(elapsedLabel(12_400)).toBe('12 s');
    expect(elapsedLabel(65_000)).toBe('1 min 05 s');
  });
});
