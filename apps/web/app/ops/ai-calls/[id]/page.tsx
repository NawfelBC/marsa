import { draftExpectation, isPromptKey, promptRegistry } from '@marsa/ai';
import { CREW } from '@marsa/core/crew';
import { opsConsoleRepo } from '@marsa/db';
import {
  Button,
  Card,
  CardHeader,
  Chip,
  DataTable,
  Field,
  FieldGrid,
  Input,
  Label,
  PageHead,
  Select,
  Textarea,
} from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { opsContext, param, type SearchParams } from '../../_lib/context';
import { fieldDiff } from '../../_lib/diff';
import { ms, opsTime, pretty, shortTrace, usd } from '../../_lib/format';
import { addToGoldenSetAction, replayAction } from './actions';

export const metadata: Metadata = { title: 'AI call' };

// One AI call (07 §4.3): the rendered prompt, files and memory, raw and parsed output, and replay on
// another version or model with a field-level comparison.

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

const STATE_CLASS = {
  same: undefined,
  changed: 'm-diff-changed',
  added: 'm-diff-added',
  removed: 'm-diff-removed',
} as const;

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
  const { op } = await opsContext();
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

  return (
    <>
      <PageHead
        eyebrow={call.replayOfId ? 'Replay' : 'AI call'}
        title={
          <span className="m-mono m-title-mono">
            {call.promptKey} v{call.promptVersion}
          </span>
        }
        sub={`${opsTime(call.createdAt)} · ${call.tenantName ?? 'System'}${call.crewRoleKey ? ` · ${CREW[call.crewRoleKey].title}` : ''}`}
        actions={
          <span className="m-cluster" style={{ gap: 8 }}>
            {call.replayOfId ? (
              <Button href={`/ops/ai-calls/${call.replayOfId}`} variant="ghost">
                Original call
              </Button>
            ) : null}
            <Button href={`/ops/traces/${call.traceId}`} variant="secondary">
              Trace {shortTrace(call.traceId)}
            </Button>
          </span>
        }
      />
      <Card style={{ marginBottom: 16 }}>
        <FieldGrid>
          <Field label="Provider" value={call.provider} mono />
          <Field label="Model" value={`${call.model} (${call.tier})`} mono />
          <Field label="Attempt" value={`${call.attempt}${call.repairAttempted ? ' · repair' : ''}`} />
          <Field
            label="Result"
            value={
              call.errorKind ? (
                <Chip tone="crit">{call.errorKind.replace(/_/g, ' ')}</Chip>
              ) : call.schemaValid ? (
                <Chip tone="ok">Valid</Chip>
              ) : (
                <Chip tone="warn">Schema invalid</Chip>
              )
            }
          />
          <Field label="Tokens in / out" value={`${call.tokensIn ?? '—'} / ${call.tokensOut ?? '—'}`} />
          <Field label="Cost" value={usd(call.costUsd)} />
          <Field label="Latency" value={ms(call.latencyMs)} />
          <Field label="Confidence" value={call.confidence === null ? '—' : call.confidence.toFixed(2)} />
          <Field
            label="Subject"
            value={
              call.subjectType && call.subjectId && call.tenantId && call.subjectType !== 'replay' ? (
                <a
                  href={`/ops/audit?tenant=${call.tenantId}&subjectType=${call.subjectType}&subjectId=${call.subjectId}`}
                >
                  {call.subjectType}
                </a>
              ) : (
                (call.subjectType ?? '—')
              )
            }
          />
          <Field label="Pinned" value={call.pinned ? 'Yes, kept past retention' : 'No'} />
        </FieldGrid>
        {call.errorMessage ? (
          <pre className="m-code" style={{ marginTop: 12 }}>
            {call.errorMessage}
          </pre>
        ) : null}
      </Card>

      <Card as="section" aria-label="Prompt" style={{ marginBottom: 16 }}>
        <CardHeader title="Prompt" subtitle="As sent to the model" />
        {call.input === null ? (
          <p className="m-sub">The prompt was purged by retention.</p>
        ) : (
          <>
            <h3 className="m-h3">System</h3>
            <pre className="m-code m-code--tall">{input.system ?? '—'}</pre>
            <h3 className="m-h3" style={{ marginTop: 12 }}>
              User
            </h3>
            {(input.parts ?? []).map((part, i) =>
              part.text !== undefined ? (
                <pre className="m-code m-code--tall" key={i} style={{ marginBottom: 8 }}>
                  {part.text}
                </pre>
              ) : (
                <p key={i} className="m-mono">
                  File {part.fileId} ({part.mimeType})
                </p>
              ),
            )}
            {(input.files ?? []).length > 0 ? (
              <p className="m-sub">
                Files:{' '}
                {input
                  .files!.map(
                    (f) => `${f.fileId}${f.pageRange ? ` p.${f.pageRange[0]}–${f.pageRange[1]}` : ''}`,
                  )
                  .join(', ')}
              </p>
            ) : null}
            <p className="m-sub">
              Memory injected: {input.memoryIds?.length ? input.memoryIds.join(', ') : 'none'}
              {input.config ? ` · config ${JSON.stringify(input.config)}` : ''}
            </p>
          </>
        )}
      </Card>

      <Card as="section" aria-label="Output" style={{ marginBottom: 16 }}>
        <CardHeader title="Output" />
        <h3 className="m-h3">Raw</h3>
        <pre className="m-code m-code--tall">{call.outputRaw ?? '—'}</pre>
        <h3 className="m-h3" style={{ marginTop: 12 }}>
          Parsed
        </h3>
        <pre className="m-code m-code--tall">{pretty(call.outputParsed)}</pre>
      </Card>

      {!call.replayOfId ? (
        <Card as="section" aria-label="Replay" style={{ marginBottom: 16 }}>
          <CardHeader
            title="Replay"
            subtitle="Same input and files on another version or model. Production data is not touched."
          />
          {replayError ? (
            <p className="m-field-error" role="alert">
              {replayError}
            </p>
          ) : null}
          <form action={replayAction} className="m-filters">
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
                  { value: 'fast', label: 'fast' },
                  { value: 'smart', label: 'smart' },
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
            <span style={{ flex: '0 0 auto', minWidth: 0 }}>
              <Button type="submit" variant="primary">
                Replay
              </Button>
            </span>
          </form>
        </Card>
      ) : null}

      {shownReplay ? (
        <Card as="section" aria-label="Replay comparison" style={{ marginBottom: 16 }}>
          <CardHeader
            title="Original and replay"
            subtitle={`v${call.promptVersion} on ${call.model} against v${shownReplay.promptVersion} on ${shownReplay.model}`}
            action={
              <Button href={`/ops/ai-calls/${shownReplay.id}`} variant="ghost">
                Open replay
              </Button>
            }
          />
          {shownReplay.errorKind ? (
            <p className="m-field-error" role="alert">
              The replay failed: {shownReplay.errorKind.replace(/_/g, ' ')}
              {shownReplay.errorMessage ? `: ${shownReplay.errorMessage}` : ''}
            </p>
          ) : null}
          <div className="m-tablewrap">
            <table className="m-table">
              <caption className="m-sr">Field-level comparison</caption>
              <thead>
                <tr>
                  <th scope="col">Field</th>
                  <th scope="col">Original</th>
                  <th scope="col">Replay</th>
                </tr>
              </thead>
              <tbody>
                {fieldDiff(call.outputParsed, shownReplay.outputParsed).map((row) => (
                  <tr key={row.path} className={`m-diff-row ${STATE_CLASS[row.state] ?? ''}`}>
                    <td className="m-mono">{row.path}</td>
                    <td className="m-mono" style={{ overflowWrap: 'anywhere' }}>
                      {row.before ?? '—'}
                    </td>
                    <td className="m-mono" style={{ overflowWrap: 'anywhere' }}>
                      {row.after ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {canSaveGolden ? (
        <Card as="section" aria-label="Add to golden set" style={{ marginBottom: 16 }}>
          <CardHeader
            title="Add to golden set"
            subtitle="Correct the expected output, then save. pnpm eval reads it with the repository cases."
          />
          {goldenMessage ? (
            <p className="m-sub" role="status">
              {goldenMessage}.
            </p>
          ) : null}
          <form action={addToGoldenSetAction} className="m-stack" style={{ gap: 12 }}>
            <input type="hidden" name="callId" value={call.id} />
            <Label
              label="Expected output"
              help="Fields with value, scorer (exact, normalizedId, numeric, fuzzyText, setMatch) and critical"
            >
              <Textarea
                name="expected"
                rows={14}
                className="m-mono"
                defaultValue={JSON.stringify(draft, null, 2)}
              />
            </Label>
            <Label label="Tags" help="Comma separated, e.g. ar, edge-case">
              <Input name="tags" />
            </Label>
            <span>
              <Button type="submit" variant="secondary">
                Save to golden set
              </Button>
            </span>
          </form>
        </Card>
      ) : null}

      {replays.length > 0 ? (
        <Card as="section" aria-label="Earlier replays">
          <CardHeader title="Replays" />
          <DataTable
            caption="Replays of this call"
            rows={replays}
            rowKey={(r) => r.id}
            columns={[
              {
                key: 'time',
                header: 'Time',
                mono: true,
                render: (r) => <a href={`/ops/ai-calls/${call.id}?replay=${r.id}`}>{opsTime(r.createdAt)}</a>,
              },
              { key: 'version', header: 'Version', render: (r) => `v${r.promptVersion}` },
              { key: 'model', header: 'Model', mono: true, render: (r) => r.model },
              { key: 'latency', header: 'Latency', align: 'right', render: (r) => ms(r.latencyMs) },
              { key: 'cost', header: 'Cost', align: 'right', render: (r) => usd(r.costUsd) },
              {
                key: 'result',
                header: 'Result',
                render: (r) =>
                  r.errorKind ? <Chip tone="crit">{r.errorKind}</Chip> : <Chip tone="ok">Valid</Chip>,
              },
            ]}
          />
        </Card>
      ) : null}
    </>
  );
}
