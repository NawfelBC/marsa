import type { z } from 'zod';
import {
  MessageClassification,
  MessageClassifyInput,
  MessageLinkInput,
  ShipmentLink,
} from '../schemas/message';

// Every prompt key with its input and output schemas (06 §10, the catalogue). The prompt files'
// front-matter names these schemas; the registry checks that they agree.

export const PROMPTS = {
  'message.classify': {
    input: MessageClassifyInput,
    inputName: 'MessageClassifyInput',
    output: MessageClassification,
    outputName: 'MessageClassification',
  },
  'message.link_shipment': {
    input: MessageLinkInput,
    inputName: 'MessageLinkInput',
    output: ShipmentLink,
    outputName: 'ShipmentLink',
  },
} as const satisfies Record<
  string,
  { input: z.ZodType; inputName: string; output: z.ZodType; outputName: string }
>;

export type PromptKey = keyof typeof PROMPTS;
export type PromptInput<K extends PromptKey> = z.input<(typeof PROMPTS)[K]['input']>;
export type PromptOutput<K extends PromptKey> = z.output<(typeof PROMPTS)[K]['output']>;

export function isPromptKey(key: string): key is PromptKey {
  return Object.hasOwn(PROMPTS, key);
}
