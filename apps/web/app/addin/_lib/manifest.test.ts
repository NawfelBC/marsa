import { describe, expect, it } from 'vitest';
import { manifestXml } from '../_lib/manifest';

describe('Outlook add-in manifest', () => {
  it('points every URL at the app and opens the pane on read messages', () => {
    const xml = manifestXml('https://app.marsa.example/', '1.2.0.0');
    expect(xml).toContain('<SourceLocation DefaultValue="https://app.marsa.example/addin/outlook"/>');
    expect(xml).toContain('<AppDomain>https://app.marsa.example</AppDomain>');
    expect(xml).toContain('<Version>1.2.0.0</Version>');
    expect(xml).toContain('<Permissions>ReadItem</Permissions>');
    expect(xml).not.toContain('localhost');
    expect(xml.match(/https:\/\/app\.marsa\.example\/icons\/icon-\d+\.png/g)?.length).toBeGreaterThanOrEqual(
      5,
    );
  });
});
