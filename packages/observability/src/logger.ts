import pino, { type DestinationStream, type Logger as PinoLogger } from 'pino';
import pretty from 'pino-pretty';
import { getContext } from './context';
import { REDACT_PATHS } from './redact';

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

/** Every log line carries an `event` (dot.case), the field operators filter on (07-observability §2.1). */
export interface LogFields {
  event: string;
  durationMs?: number;
  err?: unknown;
  [key: string]: unknown;
}

type LogMethod = (fields: LogFields, msg?: string) => void;

export interface Logger {
  trace: LogMethod;
  debug: LogMethod;
  info: LogMethod;
  warn: LogMethod;
  error: LogMethod;
  fatal: LogMethod;
  child(bindings: Record<string, unknown>): Logger;
}

export interface LoggerOptions {
  service: 'web' | 'worker' | 'script' | 'test';
  env: string;
  level?: LogLevel;
  /** Human-readable output for local development. */
  pretty?: boolean;
  /** Custom destination (tests capture lines here). */
  destination?: DestinationStream;
}

/**
 * `verbose` is the same logger at debug level: work whose context has `debug` (a tenant the operator is
 * debugging, 07 §2.2) writes its debug lines through it, whatever the service's own level.
 */
function wrap(base: PinoLogger, verbose: PinoLogger): Logger {
  const method =
    (level: LogLevel): LogMethod =>
    (fields, msg) => {
      const target = level === 'debug' && getContext()?.debug ? verbose : base;
      if (msg === undefined) target[level](fields);
      else target[level](fields, msg);
    };
  return {
    trace: method('trace'),
    debug: method('debug'),
    info: method('info'),
    warn: method('warn'),
    error: method('error'),
    fatal: method('fatal'),
    child: (bindings) => wrap(base.child(bindings), verbose.child(bindings)),
  };
}

export function createLogger(options: LoggerOptions): Logger {
  const destination =
    options.destination ?? (options.pretty ? pretty({ colorize: true, sync: true }) : pino.destination(1));
  const base = pino(
    {
      level: options.level ?? 'info',
      base: { service: options.service, env: options.env },
      // The log schema names the timestamp `ts` (07-observability §2.1).
      timestamp: () => `,"ts":"${new Date().toISOString()}"`,
      messageKey: 'msg',
      formatters: { level: (label) => ({ level: label }) },
      serializers: { err: pino.stdSerializers.err, cause: pino.stdSerializers.err },
      redact: { paths: REDACT_PATHS, censor: '[redacted]' },
      // Only fields the context actually has: emitting nulls would duplicate (and, for JSON parsers that
      // keep the last key, override) the same fields bound on a child logger.
      mixin() {
        const ctx = getContext();
        if (!ctx) return {};
        const fields: Record<string, unknown> = { traceId: ctx.traceId };
        if (ctx.tenantId) fields.tenantId = ctx.tenantId;
        if (ctx.userId) fields.userId = ctx.userId;
        if (ctx.job) fields.job = ctx.job;
        if (ctx.crewRole) fields.crewRole = ctx.crewRole;
        return fields;
      },
    },
    destination,
  );
  const level = options.level ?? 'info';
  return wrap(base, level === 'trace' || level === 'debug' ? base : base.child({}, { level: 'debug' }));
}
