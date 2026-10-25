'use server';

import { Expected, isPromptKey, replayAiCall } from '@marsa/ai';
import {
  asOperator,
  evalsRepo,
  filesRepo,
  forTenant,
  opsConsoleRepo,
  opsRepo,
  systemContext,
} from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { aiRuntime } from '@/lib/ai';
import { requestIp, tracedAction } from '@/lib/request-context';
import { db, storage } from '@/lib/server';
import { requireOperator } from '@/lib/session';

// Replay (07 §4.3): the same input and files on another prompt version, tier, model or provider. Stored
// as a new ai_calls row (subject "replay"); production data never changes.

const ReplayForm = z.object({
  callId: z.uuid(),
  promptVersion: z.coerce.number().int().positive().optional(),
  tier: z.enum(['fast', 'smart']).optional(),
  model: z
    .string()
    .trim()
    .regex(/^[\w.:/-]{1,80}$/, 'not a model id')
    .optional(),
  provider: z.enum(['gemini', 'fake']).optional(),
});

const blankToUndefined = (value: FormDataEntryValue | null) =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

export const replayAction = tracedAction(async (formData: FormData) => {
  const operator = await requireOperator();
  const parsed = ReplayForm.safeParse({
    callId: formData.get('callId'),
    promptVersion: blankToUndefined(formData.get('promptVersion')),
    tier: blankToUndefined(formData.get('tier')),
    model: blankToUndefined(formData.get('model')),
    provider: blankToUndefined(formData.get('provider')),
  });
  if (!parsed.success) {
    const id = z.uuid().safeParse(formData.get('callId'));
    if (!id.success) notFound();
    redirect(`/ops/ai-calls/${id.data}?replayError=${encodeURIComponent(parsed.error.issues[0]!.message)}`);
  }
  const { callId, ...options } = parsed.data;
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const source = await opsConsoleRepo.getAiCallForOps(op, callId);
  if (!source) notFound();
  const loadFile = async (fileId: string) => {
    if (!source.tenantId || !z.uuid().safeParse(fileId).success) return null;
    const scope = forTenant(db(), systemContext(source.tenantId, currentTraceId()));
    const file = await filesRepo.getFile(scope, fileId);
    return file ? ((await storage().get(file.storageKey))?.bytes ?? null) : null;
  };
  const result = await replayAiCall(aiRuntime(), source, { ...options, loadFile });
  await opsRepo.writeOperatorAudit(op, {
    tenantId: source.tenantId,
    action: 'operator.ai_replayed',
    summary: `${operator.name} replayed ${source.promptKey} v${source.promptVersion}`,
    subjectType: 'ai_call',
    subjectId: source.id,
    details: { ...options, ok: result.ok },
    ip: await requestIp(),
  });
  if (!result.ok) redirect(`/ops/ai-calls/${callId}?replayError=${encodeURIComponent(result.reason)}`);
  const newId = result.outcome.aiCallId;
  if (!newId)
    redirect(
      `/ops/ai-calls/${callId}?replayError=${encodeURIComponent('The replay was refused before any call')}`,
    );
  redirect(`/ops/ai-calls/${callId}?replay=${newId}`);
});

/**
 * "Add to golden set" (07 §4.3): the call's structured input with the expected output the operator
 * corrected, saved to eval_cases (read by pnpm eval) and the call pinned against retention.
 */
export const addToGoldenSetAction = tracedAction(async (formData: FormData) => {
  const operator = await requireOperator();
  const callId = z.uuid().safeParse(formData.get('callId'));
  if (!callId.success) notFound();
  const back = (message: string) =>
    redirect(`/ops/ai-calls/${callId.data}?golden=${encodeURIComponent(message)}`);
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get('expected') ?? ''));
  } catch {
    return back('The expected output is not valid JSON');
  }
  const tags = String(formData.get('tags') ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter((t) => /^[\w-]{1,40}$/.test(t))
    .slice(0, 10);
  const expected = Expected.safeParse({ ...(raw as object), tags });
  if (!expected.success)
    return back(`The expected output does not match the format: ${expected.error.issues[0]!.message}`);
  if (Object.keys(expected.data.fields).length === 0) return back('Add at least one expected field');
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const call = await opsConsoleRepo.getAiCallForOps(op, callId.data);
  if (!call || !isPromptKey(call.promptKey)) notFound();
  const promptInput = (call.input as { promptInput?: unknown } | null)?.promptInput;
  if (!promptInput || typeof promptInput !== 'object')
    return back('This call has no structured input to save');
  const caseId = await evalsRepo.addEvalCase(op, {
    suite: call.promptKey,
    promptKey: call.promptKey,
    inputRef: promptInput as Record<string, unknown>,
    expected: expected.data.fields,
    tags: expected.data.tags,
    createdFromAiCallId: call.id,
  });
  await opsConsoleRepo.setTracePinned(op, call.traceId, true);
  await opsRepo.writeOperatorAudit(op, {
    tenantId: call.tenantId,
    action: 'operator.golden_case_added',
    summary: `${operator.name} added a ${call.promptKey} case to the golden set`,
    subjectType: 'eval_case',
    subjectId: caseId,
    details: { aiCallId: call.id },
    ip: await requestIp(),
  });
  return back('Saved to the golden set');
});
