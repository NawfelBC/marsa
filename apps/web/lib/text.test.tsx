import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { keepHyphenatedWords } from './text';

const html = (text: string) => renderToStaticMarkup(<p>{keepHyphenatedWords(text)}</p>);

describe('keepHyphenatedWords', () => {
  it('keeps hyphenated words whole and leaves the rest as it is', () => {
    expect(html('AED 6,692 all-in')).toBe('<p>AED 6,692 <span class="m-nowrap">all-in</span></p>');
    expect(html('KCS-10318 - ready')).toBe('<p>KCS-10318 - ready</p>');
    expect(html('door-to-door, all-in')).toBe(
      '<p><span class="m-nowrap">door-to-door</span>, <span class="m-nowrap">all-in</span></p>',
    );
  });
});
