// "Open in {TMS}" (11-milestones M7): the TMS connection may carry a link template such as
// "https://tms.example.com/jobs/{ref}". Only https links are used, and the reference is URL-encoded, so a
// stored reference can never turn the link into something else.

export function tmsDeepLink(config: Record<string, unknown>, tmsRef: string | null): string | null {
  const template = config.deepLinkTemplate;
  if (!tmsRef || typeof template !== 'string' || !template.includes('{ref}')) return null;
  let url: URL;
  try {
    url = new URL(template.replace('{ref}', encodeURIComponent(tmsRef)));
  } catch {
    return null;
  }
  return url.protocol === 'https:' ? url.toString() : null;
}
