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
    ? `<p style="margin:28px 0"><a href="${escapeHtml(content.action.url)}" style="background:#18191B;color:#FFFFFF;font-weight:600;font-size:14px;text-decoration:none;padding:11px 18px;border-radius:6px;display:inline-block">${escapeHtml(content.action.label)}</a></p>`
    : '';
  const html = `<!doctype html><html><body style="margin:0;background:#F6F6F4;font-family:Geist,-apple-system,Segoe UI,Arial,sans-serif;color:#18191B">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border:1px solid #E8E7E3;border-radius:8px;padding:32px">
<tr><td>
<p style="margin:0 0 20px;font-weight:600;font-size:16px;letter-spacing:-0.01em">Marsa</p>
<h1 style="margin:0 0 16px;font-size:20px;font-weight:600;line-height:1.3;letter-spacing:-0.01em">${escapeHtml(content.heading)}</h1>
${content.paragraphs.map((p) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${escapeHtml(p)}</p>`).join('\n')}
${button}
<p style="margin:24px 0 0;font-size:12px;color:#686B73">${escapeHtml(footer)}</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject: content.subject, text, html };
}
