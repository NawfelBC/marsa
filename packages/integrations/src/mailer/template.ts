import type { SystemMail } from './types';

// One plain, light email layout (email clients are unreliable with dark themes). Text and HTML carry the
// same content; the HTML escapes everything it interpolates.

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export interface SystemEmailContent {
  subject: string;
  heading: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  footer?: string;
}

export function renderSystemEmail(content: SystemEmailContent): SystemMail {
  const footer = content.footer ?? 'Marsa · your AI crew, supervised by your team.';
  const text = [
    content.heading,
    '',
    ...content.paragraphs.flatMap((p) => [p, '']),
    ...(content.action ? [`${content.action.label}: ${content.action.url}`, ''] : []),
    '—',
    footer,
  ].join('\n');
  const button = content.action
    ? `<p style="margin:28px 0"><a href="${escapeHtml(content.action.url)}" style="background:#F26B3A;color:#1A0E08;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:999px;display:inline-block">${escapeHtml(content.action.label)}</a></p>`
    : '';
  const html = `<!doctype html><html><body style="margin:0;background:#F3F2EF;font-family:Manrope,Segoe UI,Arial,sans-serif;color:#16171A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border-radius:20px;padding:32px">
<tr><td>
<p style="margin:0 0 20px;font-weight:700;font-size:18px">Marsa</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${escapeHtml(content.heading)}</h1>
${content.paragraphs.map((p) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${escapeHtml(p)}</p>`).join('\n')}
${button}
<p style="margin:24px 0 0;font-size:12px;color:#6B6F76">${escapeHtml(footer)}</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject: content.subject, text, html };
}
