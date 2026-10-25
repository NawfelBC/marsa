import sanitizeHtml from 'sanitize-html';

// Email HTML is hostile input: scripts, trackers, forms and styles that break the app. Only a small
// formatting subset is kept for display (02 §3.1 "sanitised HTML"), and remote images are dropped (they
// leak that the email was opened). The text version feeds the reference regexes and the AI.

const ALLOWED_TAGS = [
  'p',
  'br',
  'div',
  'span',
  'b',
  'strong',
  'i',
  'em',
  'u',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'h1',
  'h2',
  'h3',
  'h4',
  'hr',
  'a',
];

export function sanitizeEmailHtml(html: string | null): string | null {
  if (!html) return null;
  const clean = sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href', 'rel', 'target'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['https', 'http', 'mailto'],
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer nofollow', target: '_blank' }),
    },
    nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'title', 'head'],
  }).trim();
  return clean || null;
}

const BLOCK = /<\/?(p|div|br|li|h[1-6]|blockquote|pre|table|hr)\b[^>]*>|<\/tr\s*>/gi;

/** Plain text from HTML: blocks become line breaks, tags and entities are removed. */
export function htmlToText(html: string | null): string | null {
  if (!html) return null;
  // Table cells keep their columns (rate replies are tables, 10-testing §5 edge case 7): " | " between
  // cells, one row per line.
  const marked = html.replace(/<\/t[dh]\s*>/gi, ' | ').replace(BLOCK, '\n');
  const text = sanitizeHtml(marked, {
    allowedTags: [],
    allowedAttributes: {},
    nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'title', 'head'],
  });
  const decoded = text
    .replace(/&nbsp;|\u00a0/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return decoded
    .split('\n')
    .map((l) =>
      l
        .replace(/[ \t]+/g, ' ')
        .trim()
        .replace(/\s*\|$/, ''),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
