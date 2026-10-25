import { describe, expect, it } from 'vitest';
import { htmlToText, sanitizeEmailHtml } from './sanitize';

// Email HTML is hostile input (02 §3.1 "sanitised HTML").

describe('sanitizeEmailHtml', () => {
  it('removes scripts, styles, event handlers, forms and remote images', () => {
    const html =
      '<style>p{color:red}</style><p onclick="steal()">Hello <b>Sana</b></p><script>alert(1)</script>' +
      '<img src="https://tracker.example/pixel.gif"><form action="/x"><input name="p"></form>' +
      '<a href="javascript:alert(1)">bad</a> <a href="https://bluewave.in/track">track</a>';
    const clean = sanitizeEmailHtml(html)!;
    expect(clean).toContain('<p>Hello <b>Sana</b></p>');
    expect(clean).not.toMatch(/script|style|onclick|<img|<form|<input|javascript:/i);
    expect(clean).toContain(
      '<a href="https://bluewave.in/track" rel="noopener noreferrer nofollow" target="_blank">',
    );
  });

  it('returns null for empty input', () => {
    expect(sanitizeEmailHtml(null)).toBeNull();
    expect(sanitizeEmailHtml('<script>x</script>')).toBeNull();
  });
});

describe('htmlToText', () => {
  it('keeps line structure and decodes entities, without style text', () =>
    expect(
      htmlToText(
        '<style>.a{}</style><div>Dear team,</div><p>Container&nbsp;MSCU6612083 &amp; B/L</p><br>Thanks',
      ),
    ).toBe('Dear team,\n\nContainer MSCU6612083 & B/L\n\nThanks'));
});
