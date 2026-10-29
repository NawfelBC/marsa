import { describe, expect, it } from 'vitest';
import { committedFixture } from './committed-file';

const tenant = '00000000-0000-4000-8000-000000000001';

describe('committedFixture', () => {
  it('reads a committed PDF named by a demo storage key', async () => {
    const bytes = await committedFixture(`fixture/${tenant}/kcs-10342/draft-bill-of-lading.pdf`);
    expect(bytes && new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
  });

  it('reads nothing outside committed/, nothing but PDFs, and nothing for other keys', async () => {
    expect(await committedFixture(`fixture/${tenant}/../package.json`)).toBeNull();
    expect(await committedFixture(`fixture/${tenant}/kcs-10342/../../package.json`)).toBeNull();
    expect(
      await committedFixture(`fixture/${tenant}/kcs-10342/draft-bill-of-lading.extraction.json`),
    ).toBeNull();
    expect(await committedFixture(`demo/${tenant}/KCS-10342/1-draft.pdf`)).toBeNull();
    expect(await committedFixture(`fixture/${tenant}/kcs-10342/missing.pdf`)).toBeNull();
  });
});
