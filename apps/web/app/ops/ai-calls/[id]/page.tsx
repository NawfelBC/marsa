import { draftExpectation, isPromptKey, promptRegistry } from '@marsa/ai';
import { CREW } from '@marsa/core/crew';
import { opsConsoleRepo } from '@marsa/db';
import {
  Breadcrumbs,
  Button,
  DataTable,
  Fact,
  FactsStrip,
  Input,
  Label,
  Notice,
  Panel,
  Section,
  Select,
  StatusDot,
  Textarea,
} from '@marsa/ui';
import { AlertTriangle } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { CopyButton } from '../../_components/copy-button';
import { OpsHead } from '../../_components/ops-head';
import { opsContext, param, type SearchParams } from '../../_lib/context';
import { fieldDiff } from '../../_lib/diff';
import { ms, opsShort, opsTime, pretty, shortTrace, usd } from '../../_lib/format';
import { parsedFields } from '../../_lib/parsed-fields';
import { addToGoldenSetAction, replayAction } from './actions';

export const metadata: Metadata = { title: 'AI call' };

// One AI call (07 §4.3, design/screens/OpsAiCall): the rendered prompt, files and memory, parsed and raw
// output, the validation, and replay on another version or model with a field-level comparison.

interface LoggedInput {
  system?: string;
  parts?: Array<{ text?: string; fileId?: string; mimeType?: string }>;
  memoryIds?: string[];
  files?: Array<{ fileId: string; mimeType: string; pageRange: [number, number] | null }>;
  config?: Record<string, unknown>;
}

function asLogged(value: unknown): LoggedInput {
  return value && typeof value === 'object' ? (value as LoggedInput) : {};
}

const errorLabel = (kind: string) => kind.replaceAll('_', ' ');

export default async function AiCallPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const sp = await searchParams;
  const { op, now } = await opsContext();
  const call = await opsConsoleRepo.getAiCallForOps(op, id);
  if (!call) notFound();
  const replayId = param(sp, 'replay');
  const [replays, replay] = await Promise.all([
    opsConsoleRepo.replaysOf(op, id),
    replayId && z.uuid().safeParse(replayId).success ? opsConsoleRepo.getAiCallForOps(op, replayId) : null,
  ]);
  const shownReplay = replay && replay.replayOfId === call.id ? replay : null;
  const input = asLogged(call.input);
  const versions = isPromptKey(call.promptKey) ? promptRegistry().versionsOf(call.promptKey) : [];
  const replayError = param(sp, 'replayError');
  const goldenMessage = param(sp, 'golden');
  const canSaveGolden =
    !call.replayOfId &&
    call.schemaValid &&
    Boolean((call.input as { promptInput?: unknown } | null)?.promptInput);
  const { tags: _tags, ...draft } = draftExpectation(call.outputParsed);

  const fields = parsedFields(call.outputParsed);
  const quoted = fields.filter((f) => f.evidence !== null).length;
  const systemLines = input.system ? input.system.split('\n').length : 0;
  const result = call.errorKind
    ? { tone: 'crit' as const, label: errorLabel(call.errorKind) }
    : call.schemaValid
      ? { tone: 'ok' as const, label: 'Schema valid' }
      : { tone: 'warn' as const, label: 'Schema invalid' };
  const subject =
    call.subjectType && call.subjectId && call.tenantId && call.subjectType !== 'replay' ? (
      <a
        href={`/ops/audit?tenant=${call.tenantId}&subjectType=${call.subjectType}&subjectId=${call.subjectId}`}
        className="lnk mono"
      >
        {call.subjectType}
      </a>
    ) : (
      <span className="mono">{call.subjectType ?? '—'}</span>
    );

  return (
    <>
      <OpsHead
        stacked
        above={
          <Breadcrumbs
            items={[
              { label: 'AI calls', href: '/ops/ai-calls' },
              ...(call.replayOfId ? [{ label: 'Original', href: `/ops/ai-calls/${call.replayOfId}` }] : []),
              { label: <span className="mono">{call.id}</span> },
            ]}
          />
        }
        title={
          <span className="ops-title-mono">
            {call.promptKey} v{call.promptVersion}
          </span>
        }
        meta={
          <>
            <StatusDot tone={result.tone}>{result.label}</StatusDot> · {call.replayOfId ? 'Replay · ' : ''}
            {call.crewRoleKey ? `${CREW[call.crewRoleKey].title} · ` : ''}
            {call.tenantName ?? 'System'} · subject {subject} · trace{' '}
            <a href={`/ops/traces/${call.traceId}`} className="lnk mono">
              {shortTrace(call.traceId)}
            </a>
          </>
        }
        actions={
          <>
            {canSaveGolden ? (
              <Button href="#golden" variant="secondary">
                Add to golden set
              </Button>
            ) : null}
            {!call.replayOfId ? (
              <form action={replayAction}>
                <input type="hidden" name="callId" value={call.id} />
                <Button type="submit" variant="primary">
                  Replay with current prompt
                </Button>
              </form>
            ) : null}
          </>
        }
      />

      <FactsStrip>
        <Fact label="Time" value={opsShort(call.createdAt, now)} />
        <Fact label="Model · tier" value={`${call.model} · ${call.tier}`} mono />
        <Fact label="Prompt version" value={`v${call.promptVersion}`} mono />
        <Fact label="Tokens in / out" value={`${call.tokensIn ?? '—'} / ${call.tokensOut ?? '—'}`} />
        <Fact label="Latency" value={ms(call.latencyMs)} />
        <Fact label="Cost" value={usd(call.costUsd)} />
      </FactsStrip>

      {call.errorMessage ? (
        <Notice icon={<AlertTriangle size={16} aria-hidden />} tone="crit" title={result.label}>
          {call.errorMessage}
        </Notice>
      ) : null}

      <div className="ops-cols">
        <div className="ops-col-main">
          <Section
            title="Rendered prompt"
            action={
              input.config ? <span className="meta mono">{JSON.stringify(input.config)}</span> : undefined
            }
          >
            {call.input === null ? (
              <Panel padded>
                <span className="meta">The prompt was purged by retention.</span>
              </Panel>
            ) : (
              <Panel>
                <details className="sec">
                  <summary>
                    <span>System instructions</span>
                    <span className="meta">
                      {systemLines} {systemLines === 1 ? 'line' : 'lines'}
                    </span>
                  </summary>
                  <pre className="code flush">{input.system ?? '—'}</pre>
                </details>
                <details className="sec">
                  <summary>
                    <span>Memory items injected</span>
                    <span className="meta">{input.memoryIds?.length ?? 0} items</span>
                  </summary>
                  <pre className="code flush">
                    {input.memoryIds?.length ? input.memoryIds.join('\n') : 'None'}
                  </pre>
                </details>
                <details className="sec" open>
                  <summary>
                    <span>User content</span>
                    <span className="meta">
                      {(input.parts ?? []).length} {(input.parts ?? []).length === 1 ? 'part' : 'parts'}
                    </span>
                  </summary>
                  {(input.parts ?? []).map((part, i) =>
                    part.text !== undefined ? (
                      <p className="ops-prose" key={i} dir="auto">
                        {part.text}
                      </p>
                    ) : (
                      <p key={i} className="ops-part mono">
                        File {part.fileId} ({part.mimeType})
                      </p>
                    ),
                  )}
                </details>
                <details className="sec">
                  <summary>
                    <span>Attached files</span>
                    <span className="meta">{(input.files ?? []).length || 'None'}</span>
                  </summary>
                  {(input.files ?? []).length > 0 ? (
                    <pre className="code flush">
                      {input
                        .files!.map(
                          (f) =>
                            `${f.fileId} ${f.mimeType}${f.pageRange ? ` p.${f.pageRange[0]}–${f.pageRange[1]}` : ''}`,
                        )
                        .join('\n')}
                    </pre>
                  ) : null}
                </details>
              </Panel>
            )}
          </Section>

          <Section
            title="Parsed output"
            action={
              <span className="meta">Numbers used as facts are computed by code, never taken from here</span>
            }
          >
            <Panel>
              <DataTable
                caption="Parsed output"
                rows={fields}
                rowKey={(f) => f.field}
                empty="Nothing parsed."
                columns={[
                  { key: 'field', header: 'Field', mono: true, render: (f) => f.field },
                  { key: 'value', header: 'Value', wrap: true, render: (f) => f.value },
                  {
                    key: 'evidence',
                    header: 'Evidence quote',
                    wrap: true,
                    muted: true,
                    render: (f) => (f.evidence ? `"${f.evidence}"` : '—'),
                  },
                  {
                    key: 'confidence',
                    header: 'Confidence',
                    align: 'right',
                    render: (f) => (f.confidence === null ? '—' : f.confidence.toFixed(2)),
                  },
                ]}
              />
            </Panel>
          </Section>

          <Section
            title="Output"
            action={
              call.outputRaw ? (
                <CopyButton text={call.outputRaw} label="Copy" size="sm" variant="ghost" />
              ) : undefined
            }
          >
            <span className="meta">Raw</span>
            <pre className="code">{call.outputRaw ?? '—'}</pre>
            <span className="meta">Parsed</span>
            <pre className="code">{pretty(call.outputParsed)}</pre>
          </Section>

          {shownReplay ? (
            <Section
              title="Replay comparison"
              action={
                <Button href={`/ops/ai-calls/${shownReplay.id}`} variant="ghost" size="sm">
                  Open replay
                </Button>
              }
            >
              <span className="meta">
                v{call.promptVersion} on {call.model} against v{shownReplay.promptVersion} on{' '}
                {shownReplay.model}
              </span>
              {shownReplay.errorKind ? (
                <span className="err" role="alert">
                  The replay failed: {errorLabel(shownReplay.errorKind)}
                  {shownReplay.errorMessage ? `: ${shownReplay.errorMessage}` : ''}
                </span>
              ) : null}
              <Panel>
                <div className="tbl-wrap" tabIndex={0}>
                  <table className="tbl ops-diff">
                    <caption className="sr-only">Field-level comparison</caption>
                    <thead>
                      <tr>
                        <th scope="col">Field</th>
                        <th scope="col">Original</th>
                        <th scope="col">Replay</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fieldDiff(call.outputParsed, shownReplay.outputParsed).map((row) => (
                        <tr key={row.path} className={row.state === 'same' ? undefined : `diff-${row.state}`}>
                          <td className="mono">{row.path}</td>
                          <td className="mono wrap">{row.before ?? '—'}</td>
                          <td className="mono wrap">{row.after ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </Section>
          ) : null}

          {replays.length > 0 ? (
            <Section title="Earlier replays">
              <Panel>
                <DataTable
                  caption="Replays of this call"
                  rows={replays}
                  rowKey={(r) => r.id}
                  rowHref={(r) => `/ops/ai-calls/${call.id}?replay=${r.id}`}
                  columns={[
                    { key: 'time', header: 'Time', render: (r) => opsTime(r.createdAt) },
                    { key: 'version', header: 'Version', mono: true, render: (r) => `v${r.promptVersion}` },
                    { key: 'model', header: 'Model', mono: true, render: (r) => r.model },
                    { key: 'latency', header: 'Latency', align: 'right', render: (r) => ms(r.latencyMs) },
                    { key: 'cost', header: 'Cost', align: 'right', render: (r) => usd(r.costUsd) },
                    {
                      key: 'result',
                      header: 'Result',
                      render: (r) =>
                        r.errorKind ? (
                          <StatusDot tone="crit">{errorLabel(r.errorKind)}</StatusDot>
                        ) : (
                          <StatusDot tone="ok">Valid</StatusDot>
                        ),
                    },
                  ]}
                />
              </Panel>
            </Section>
          ) : null}

          {canSaveGolden ? (
            <section className="sec" aria-label="Add to golden set" id="golden">
              <div className="sec-head">
                <div>
                  <h2 className="h2">Add to golden set</h2>
                </div>
              </div>
              <span className="meta">
                Correct the expected output, then save. <span className="mono">pnpm eval</span> reads it with
                the repository cases.
              </span>
              {goldenMessage ? (
                <span className="meta" role="status">
                  {goldenMessage}.
                </span>
              ) : null}
              <Panel padded>
                <form action={addToGoldenSetAction} className="ops-form">
                  <input type="hidden" name="callId" value={call.id} />
                  <Label
                    label="Expected output"
                    help="Fields with value, scorer (exact, normalizedId, numeric, fuzzyText, setMatch) and critical"
                  >
                    <Textarea
                      name="expected"
                      rows={14}
                      className="mono"
                      defaultValue={JSON.stringify(draft, null, 2)}
                    />
                  </Label>
                  <Label label="Tags" help="Comma separated, e.g. ar, edge-case">
                    <Input name="tags" />
                  </Label>
                  <div>
                    <Button type="submit" variant="secondary">
                      Save to golden set
                    </Button>
                  </div>
                </form>
              </Panel>
            </section>
          ) : null}
        </div>

        <div className="ops-col-side">
          <Section title="Validation">
            <Panel>
              <div className="ctl">
                <div>
                  <b>Schema</b>
                  <span className="d mono">zod · {call.promptKey}</span>
                </div>
                <StatusDot tone={result.tone}>
                  {call.errorKind ? result.label : call.schemaValid ? 'Valid' : 'Invalid'}
                </StatusDot>
              </div>
              <div className="ctl">
                <div>
                  <b>Repair attempt</b>
                  <span className="d">Retry after a schema error</span>
                </div>
                <StatusDot tone={call.repairAttempted ? 'warn' : 'muted'}>
                  {call.repairAttempted ? 'Repaired' : 'Not needed'}
                </StatusDot>
              </div>
              <div className="ctl">
                <div>
                  <b>Evidence</b>
                  <span className="d">Fields that quote their source</span>
                </div>
                <StatusDot tone={quoted === fields.length ? 'ok' : 'warn'}>
                  {quoted} of {fields.length}
                </StatusDot>
              </div>
              <div className="ctl">
                <div>
                  <b>Attempt</b>
                  <span className="d">
                    Provider <span className="mono">{call.provider}</span>
                  </span>
                </div>
                <span className="meta num">{call.attempt}</span>
              </div>
              <div className="ctl">
                <div>
                  <b>Confidence</b>
                  <span className="d">As the model reported it</span>
                </div>
                <span className="meta num">
                  {call.confidence === null ? '—' : call.confidence.toFixed(2)}
                </span>
              </div>
              <div className="ctl">
                <div>
                  <b>Input kept</b>
                  <span className="d">Inputs are purged after 90 days unless pinned</span>
                </div>
                <span className="meta">{call.pinned ? 'Pinned' : 'Not pinned'}</span>
              </div>
            </Panel>
          </Section>

          {!call.replayOfId ? (
            <Section title="Replay">
              {replayError ? (
                <span className="err" role="alert">
                  {replayError}
                </span>
              ) : null}
              <Panel padded>
                <form action={replayAction} className="ops-form">
                  <input type="hidden" name="callId" value={call.id} />
                  <Label label="Prompt version">
                    <Select
                      name="promptVersion"
                      placeholder="Active version"
                      options={versions.map((v) => ({
                        value: String(v.version),
                        label: `v${v.version} (${v.status})`,
                      }))}
                    />
                  </Label>
                  <Label label="Tier">
                    <Select
                      name="tier"
                      placeholder="As the prompt says"
                      options={[
                        { value: 'fast', label: 'Fast' },
                        { value: 'smart', label: 'Smart' },
                      ]}
                    />
                  </Label>
                  <Label label="Model">
                    <Input name="model" placeholder="Tier default" />
                  </Label>
                  <Label label="Provider">
                    <Select
                      name="provider"
                      placeholder="Configured"
                      options={[
                        { value: 'gemini', label: 'gemini' },
                        { value: 'fake', label: 'fake' },
                      ]}
                    />
                  </Label>
                  <Button type="submit" variant="secondary">
                    Run replay side by side
                  </Button>
                  <span className="meta">
                    Same input and files. Stored as{' '}
                    <span className="mono">subject_type = &apos;replay&apos;</span>; never changes production
                    data.
                  </span>
                </form>
              </Panel>
            </Section>
          ) : null}
        </div>
      </div>
    </>
  );
}
