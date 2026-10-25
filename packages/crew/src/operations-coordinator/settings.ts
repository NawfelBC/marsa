import { z } from 'zod';

// The Operations Coordinator's own settings (02 §3.1 "Settings", `tenant_crew.settings`): extra reference
// patterns, free-mail domains and senders to ignore. Invalid entries are dropped, never fatal: a bad
// pattern typed by an operator must not stop the mailbox.

const Pattern = z.object({
  name: z.string().min(1).max(60),
  regex: z.string().min(1).max(300),
  strength: z.number().int().min(1).max(49),
});

export const CoordinatorSettings = z.object({
  extraRefPatterns: z.array(z.unknown()).default([]),
  freeMailDomains: z.array(z.string()).default([]),
  ignoreSenders: z.array(z.string()).default([]),
});

export interface ParsedCoordinatorSettings {
  extraRefPatterns: Array<z.infer<typeof Pattern>>;
  freeMailDomains: string[];
  ignoreSenders: string[];
}

export function coordinatorSettings(raw: unknown): ParsedCoordinatorSettings {
  const parsed = CoordinatorSettings.safeParse(raw ?? {});
  const value = parsed.success ? parsed.data : CoordinatorSettings.parse({});
  return {
    extraRefPatterns: value.extraRefPatterns.flatMap((p) => {
      const r = Pattern.safeParse(p);
      return r.success ? [r.data] : [];
    }),
    freeMailDomains: value.freeMailDomains.map((d) => d.trim().toLowerCase()).filter(Boolean),
    ignoreSenders: value.ignoreSenders.map((s) => s.trim().toLowerCase()).filter(Boolean),
  };
}

/** A sender on the ignore list: an exact address or a whole domain ("@noreply.example.com"). */
export function isIgnoredSender(address: string | null, ignore: string[]): boolean {
  if (!address) return false;
  const a = address.toLowerCase();
  return ignore.some((rule) => (rule.startsWith('@') ? a.endsWith(rule) : a === rule));
}
