import { expect, test } from '@playwright/test';

// B131: a tap on a phone opens one list, the phone's own picker; a mouse gets the kit listbox.

test('a select opens exactly one list at each width', async ({ page }, info) => {
  await page.goto('/dev/kit');
  const wrap = page.locator('.m-select-wrap').first();
  await wrap.scrollIntoViewIfNeeded();
  if (info.project.name === 'mobile') {
    await expect(page.locator('.m-select-wrap[data-enhanced]')).toHaveCount(0);
    await wrap.tap();
    // The kit list is never rendered, so nothing can sit on top of the native picker.
    await expect(page.locator('.m-select-list')).toHaveCount(0);
  } else {
    await expect(wrap).toHaveAttribute('data-enhanced', '');
    await wrap.click();
    await expect(page.locator('.m-select-list[data-open]')).toHaveCount(1);
  }
});
