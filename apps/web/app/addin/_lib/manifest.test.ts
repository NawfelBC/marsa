import { describe, expect, it } from 'vitest';
import { manifestVersion, manifestXml } from '../_lib/manifest';

describe('Outlook add-in manifest', () => {
  it('points every URL at the app and opens the pane on read messages', () => {
    const xml = manifestXml('https://app.marsa.example/', '1.2.0.0');
    expect(xml).toContain('<SourceLocation DefaultValue="https://app.marsa.example/addin/outlook"/>');
    expect(xml).toContain('<AppDomain>https://app.marsa.example</AppDomain>');
    expect(xml).toContain('<Version>1.2.0.0</Version>');
    expect(xml).toContain('<Permissions>ReadItem</Permissions>');
    expect(xml).not.toContain('localhost');
    expect(xml.match(/https:\/\/app\.marsa\.example\/brand\/icon-\d+\.png/g)?.length).toBeGreaterThanOrEqual(
      5,
    );
  });
});

describe('the manifest version', () => {
  it.each([
    ['1.2', '1.2.0.0'],
    ['1.2.3.4', '1.2.3.4'],
    [' 2.0.1 ', '2.0.1.0'],
    // Deployments set MARSA_VERSION to the image tag, a git SHA.
    ['0ed83d85cae4afb67c74cfeea089b6034af878dd', '1.0.0.0'],
    ['0ed83d85', '1.0.0.0'],
    ['1.2.3.4.5', '1.0.0.0'],
    ['123456.0', '1.0.0.0'],
    ['', '1.0.0.0'],
    [undefined, '1.0.0.0'],
  ])('%j becomes %s', (raw, expected) => {
    expect(manifestVersion(raw)).toBe(expected);
  });
});

describe('the draft put into an Outlook reply', () => {
  it('is escaped HTML that keeps its paragraphs and line breaks', async () => {
    const { draftHtml } = await import('../outlook/pane');
    expect(draftHtml('Dear Hassan,\n\nOption A: AED 6,692 <all-in> & fast\nValid 31 Oct')).toBe(
      '<p>Dear Hassan,</p><p>Option A: AED 6,692 &lt;all-in&gt; &amp; fast<br>Valid 31 Oct</p>',
    );
  });
});
