import { expect, test } from '@playwright/test';
import { seedPrompts, type HostState, type Round } from '../shared/domain';

const serverTime = Date.UTC(2026, 11, 12, 8);
const lost = 'Connection lost · showing the last round update';
const checking = 'Scoring time reached · checking round status';

function snapshot(phase: Round['phase'], remaining = 600_000): HostState {
  return {
    serverNow: serverTime, draft: seedPrompts, revision: 1,
    round: { id: 'host-test', phase, startsAt: serverTime, endsAt: phase === 'lobby' ? null : serverTime + remaining, prizes: 3, prompts: seedPrompts },
  };
}

for (const skew of [-5, 5]) {
  test('host uses server time when device is ' + skew + ' minutes off', async ({ page }) => {
    await page.clock.install({ time: serverTime + skew * 60_000 });
    await page.route('**/api/host', route => route.fulfill({ json: snapshot('playing') }));
    await page.goto('/host');
    const clock = page.locator('.host-clock span');
    await expect(clock).toHaveText('10:00');
    // A later change to the laptop clock also leaves elapsed scoring time intact.
    await page.clock.setSystemTime(serverTime + 86_400_000);
    await page.clock.fastForward(2_000);
    await expect(clock).toHaveText('9:58');
  });
}

test('a failed host poll across the buzzer keeps edits and Retry confirms the final phase', async ({ page }) => {
  let state = snapshot('playing', 7_500);
  let fail = false;
  let failures = 0;
  await page.clock.install({ time: serverTime });
  await page.route('**/api/host', route => {
    if (fail) { failures++; return route.abort('internetdisconnected'); }
    return route.fulfill({ json: state });
  });
  await page.goto('/host');
  const title = page.getByLabel('Card title');
  await title.fill('My unfinished host edit');
  fail = true;
  await page.clock.fastForward(5_100);
  await expect(page.getByText(lost)).toBeVisible();
  const failedBeforeCutoff = failures;
  await page.clock.fastForward(3_050);
  await expect(page.getByRole('heading', { name: checking })).toBeVisible();
  await expect(page.getByRole('button', { name: 'End round early' })).toBeDisabled();
  await expect.poll(() => failures).toBeGreaterThan(failedBeforeCutoff);
  await expect(title).toHaveValue('My unfinished host edit');
  state = snapshot('ended', 7_500);
  state.serverNow += 8_150;
  fail = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('heading', { name: 'Round ended' })).toBeVisible();
  await expect(page.getByText(lost)).toHaveCount(0);
  await expect(title).toHaveValue('My unfinished host edit');
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
});

test('reconnect and returning to the tab refresh immediately and ignore superseded polls', async ({ page }) => {
  let state = snapshot('playing');
  let holdNext = false;
  let release: (() => void) | undefined;
  await page.route('**/api/host', async route => {
    const atRequest = state;
    if (holdNext) {
      holdNext = false;
      await new Promise<void>(resolve => { release = resolve; });
    }
    await route.fulfill({ json: atRequest });
  });
  await page.goto('/host');
  await expect(page.getByRole('heading', { name: 'Round in progress' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(page.getByText(lost)).toBeVisible();
  holdNext = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => Boolean(release)).toBe(true);
  state = snapshot('ended');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const ended = page.getByRole('heading', { name: 'Round ended' });
  await expect(ended).toBeVisible();
  await expect(page.getByText(lost)).toHaveCount(0);
  const original = page.waitForResponse(response => response.url().endsWith('/api/host'));
  release!();
  await (await original).finished();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  await expect(ended).toBeVisible();
});

test('host confirmations return keyboard focus on Escape, Cancel and round changes', async ({ page }) => {
  let state = snapshot('lobby');
  await page.route('**/api/host', route => route.fulfill({ json: state }));
  await page.route('**/api/host/start', route => {
    state = snapshot('playing');
    return route.fulfill({ json: state });
  });
  await page.goto('/host');
  const start = page.getByRole('button', { name: 'Start round', exact: true });
  const dialog = page.getByRole('dialog');
  await start.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(start).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByText('Host’s run of show')).toBeFocused();
  const actions = page.getByRole('button', { name: 'Actions for '+seedPrompts[0].title, exact: true });
  await actions.click();
  await page.getByRole('menuitem', { name: 'Remove from draft' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(actions).toBeFocused();
  await start.click();
  await dialog.getByRole('button', { name: 'Start round' }).click();
  await expect(page.getByRole('heading', { name: 'Round in progress' })).toBeFocused();
});

test('the phone save bar stays above an open keyboard while editing', async ({ page }) => {
  await page.setViewportSize({width:390,height:844});
  await page.route('**/api/host', route => route.fulfill({json:snapshot('lobby')}));
  await page.goto('/host');
  await page.locator('.host-pick').first().click();
  const title = page.getByLabel('Card title');
  await title.fill('Greetings from Makati');
  // Simulate a phone that resizes the visual viewport only when the keyboard opens.
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperties(viewport,{
      height:{configurable:true,value:440},
      offsetTop:{configurable:true,value:24},
    });
    viewport.dispatchEvent(new Event('resize'));
  });
  const save = page.getByRole('button',{name:'Save draft',exact:true});
  await expect(save).toBeEnabled();
  const saveBox = (await save.boundingBox())!;
  expect(saveBox.y).toBeGreaterThanOrEqual(24);
  expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(464);
  const fieldBox = (await title.boundingBox())!;
  expect(fieldBox.y + fieldBox.height).toBeLessThan(saveBox.y);
  await expect(title).toBeFocused();
  await expect(page.getByText('Unsaved changes',{exact:true})).toBeVisible();
});
