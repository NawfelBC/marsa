import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { currentTraceId, getContext, runWithContext } from './context';
import { createLogger } from './logger';
import { hashIdentifier } from './redact';

function capture() {
  const lines: Record<string, unknown>[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _enc, done) {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        lines.push(JSON.parse(line) as Record<string, unknown>);
      }
      done();
    },
  });
  const log = createLogger({ service: 'test', env: 'test', level: 'debug', destination });
  return { log, lines };
}

describe('logger', () => {
  it('writes JSON lines with event, service, env and ISO timestamp', () => {
    const { log, lines } = capture();
    log.info({ event: 'mail.sync.completed', durationMs: 120 }, 'done');
    expect(lines[0]).toMatchObject({
      event: 'mail.sync.completed',
      durationMs: 120,
      service: 'test',
      env: 'test',
      level: 'info',
      msg: 'done',
    });
    expect(String(lines[0]?.ts)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(lines[0]).not.toHaveProperty('time');
  });

  it('adds the ambient context to every line', () => {
    const { log, lines } = capture();
    runWithContext(
      { traceId: '01JBCDEFGHJKMNPQRS7K2Q9XH4', tenantId: 't1', crewRole: 'pricing_officer' },
      () => {
        log.info({ event: 'quote.drafted' });
      },
    );
    expect(lines[0]).toMatchObject({
      traceId: '01JBCDEFGHJKMNPQRS7K2Q9XH4',
      tenantId: 't1',
      crewRole: 'pricing_officer',
    });
  });

  it('redacts secrets, personal data and message bodies', () => {
    const { log, lines } = capture();
    log.info({
      event: 'test.redaction',
      password: 'hunter2',
      apiKey: 'AIza-secret',
      email: 'faisal@khaleejcargo.ae',
      message: { bodyText: 'Hi, pls quote', token: 'abc' },
    });
    const text = JSON.stringify(lines[0]);
    for (const secret of ['hunter2', 'AIza-secret', 'faisal@khaleejcargo.ae', 'Hi, pls quote', 'abc']) {
      expect(text).not.toContain(secret);
    }
  });

  it('redacts snake_case, Capitalised and deeper variants, and HTTP-client error shapes', () => {
    const { log, lines } = capture();
    log.warn({
      event: 'test.redaction.deep',
      payload: { message: { bodyText: 'secret-body' } },
      oauth: { access_token: 'tok-a', refresh_token: 'tok-r' },
      row: { credentials_encrypted: 'enc' },
      headers: { Authorization: 'Bearer abc123' },
      err: { config: { headers: { authorization: 'Bearer xyz789' } } },
      upstream: { 'set-cookie': 'sid=1' },
    });
    const text = JSON.stringify(lines[0]);
    for (const secret of ['secret-body', 'tok-a', 'tok-r', 'enc"', 'abc123', 'xyz789', 'sid=1']) {
      expect(text).not.toContain(secret);
    }
  });

  it('does not override child bindings with empty context fields', () => {
    const { log, lines } = capture();
    runWithContext({ traceId: '01JBCDEFGHJKMNPQRS7K2Q9XH4' }, () => {
      log.child({ crewRole: 'pricing_officer' }).info({ event: 'x' });
    });
    expect(lines[0]).toMatchObject({ crewRole: 'pricing_officer', traceId: '01JBCDEFGHJKMNPQRS7K2Q9XH4' });
  });

  it('serialises errors with type and stack', () => {
    const { log, lines } = capture();
    log.error({ event: 'job.failed', err: new TypeError('boom') });
    expect(lines[0]?.err).toMatchObject({ type: 'TypeError', message: 'boom' });
  });

  it('child loggers keep bindings', () => {
    const { log, lines } = capture();
    log.child({ job: 'mail.sync' }).warn({ event: 'retry' });
    expect(lines[0]).toMatchObject({ job: 'mail.sync', event: 'retry', level: 'warn' });
  });
});

describe('context', () => {
  it('nests and inherits the traceId', async () => {
    await runWithContext({ traceId: '01JBCDEFGHJKMNPQRS7K2Q9XH4', tenantId: 'a' }, async () => {
      await Promise.resolve();
      runWithContext({ userId: 'u1' }, () => {
        expect(getContext()).toMatchObject({
          traceId: '01JBCDEFGHJKMNPQRS7K2Q9XH4',
          tenantId: 'a',
          userId: 'u1',
        });
      });
      expect(getContext()?.userId).toBeUndefined();
    });
    expect(getContext()).toBeUndefined();
  });

  it('creates a traceId when none is given', () => {
    runWithContext({}, () => {
      expect(getContext()?.traceId).toHaveLength(26);
      expect(currentTraceId()).toBe(getContext()?.traceId);
    });
    expect(currentTraceId()).toHaveLength(26);
  });
});

describe('hashIdentifier', () => {
  it('hashes case-insensitively into a short stable form', () => {
    expect(hashIdentifier('Faisal@KhaleejCargo.ae')).toBe(hashIdentifier(' faisal@khaleejcargo.ae'));
    expect(hashIdentifier('a@b.c')).toMatch(/^h:[0-9a-f]{10}$/);
  });

  it('writes debug lines only for work the operator is debugging, whatever the level (07 §2.2)', () => {
    const lines: Record<string, unknown>[] = [];
    const destination = new Writable({
      write(chunk: Buffer, _enc, done) {
        for (const line of chunk.toString().split('\n').filter(Boolean)) lines.push(JSON.parse(line));
        done();
      },
    });
    const log = createLogger({ service: 'test', env: 'test', level: 'info', destination }).child({
      job: 'x',
    });
    log.debug({ event: 'match.candidates' });
    runWithContext({ traceId: '01JBCDEFGHJKMNPQRS7K2Q9XH4', tenantId: 't1', debug: true }, () =>
      log.debug({ event: 'match.scored' }),
    );
    expect(lines.map((l) => l.event)).toEqual(['match.scored']);
    expect(lines[0]).toMatchObject({ level: 'debug', tenantId: 't1', job: 'x' });
  });
});
