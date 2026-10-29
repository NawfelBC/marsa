import { quoteFound } from './evidence';
import type { PromptInput, PromptOutput } from './prompts/definitions';
import type { PostValidation } from './hooks';

// tracking.extract_milestones post-check (FEATURES-WOW §6.1): a value is kept only when its quote is in
// the email; an event without a grounded time is dropped (there is no milestone without a date), and the
// answer's confidence is the weakest kept time.

type Out = PromptOutput<'tracking.extract_milestones'>;
type Field = Out['events'][number]['time'];

export function checkMilestones(
  data: Out,
  input: PromptInput<'tracking.extract_milestones'>,
): PostValidation<Out> {
  const source = `${input.subject ?? ''}\n${input.bodyText}`;
  const grounded = (f: Field): Field =>
    f.value !== null && f.source.quote && quoteFound(source, f.source.quote)
      ? f
      : { value: null, confidence: 0, source: { quote: null, page: null } };
  const events = data.events
    .map((e) => ({
      ...e,
      time: grounded(e.time),
      location: grounded(e.location),
      locode: grounded(e.locode),
      containerNumber: grounded(e.containerNumber),
      vessel: grounded(e.vessel),
      voyage: grounded(e.voyage),
      flight: grounded(e.flight),
    }))
    .filter((e) => e.time.value !== null);
  const confidence = events.length
    ? Math.min(...events.map((e) => e.time.confidence))
    : data.isStatusUpdate
      ? 0.5
      : 1;
  return { ok: true, data: { ...data, events }, confidence };
}
