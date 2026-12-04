import { expect, test } from '@playwright/test';

test.use({timezoneId:'America/Los_Angeles'});

for (const path of ['/', '/host', '/leaderboard']) {
  test('the masthead uses Manila midnight and catches up after suspension on '+path, async ({page}) => {
    await page.clock.install({time: new Date('2026-12-31T15:59:50Z')});
    await page.goto(path);
    const date = page.locator('.mast .event-date');
    await expect(date).toHaveText('31 December 2026');
    await page.clock.fastForward(10_000);
    await expect(date).toHaveText('1 January 2027');
    await page.clock.setSystemTime(new Date('2027-01-03T18:00:00Z'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(date).toHaveText('4 January 2027');
  });
}
