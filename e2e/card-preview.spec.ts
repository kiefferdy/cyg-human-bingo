import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { seedPrompts, type Prompt } from '../shared/domain';

async function openEditor(page: Page, draft: Prompt[]) {
  const unexpected: string[] = [];
  await page.route('**/api/**', route => {
    const request = route.request();
    if (request.method() === 'GET' && new URL(request.url()).pathname === '/api/host' && request.frame() === page.mainFrame()) {
      return route.fulfill({ json: { draft, revision: 1, round: null, serverNow: Date.now() } });
    }
    unexpected.push(request.method() + ' ' + request.url());
    return route.abort();
  });
  await page.goto('/host');
  await expect(page.getByRole('button', { name: 'Preview player card' })).toBeVisible();
  return unexpected;
}

async function openPreview(page: Page) {
  await page.getByRole('button', { name: 'Preview player card' }).click();
  await expect(page.getByRole('dialog', { name: 'Player card preview' })).toBeVisible();
  return page.frameLocator('iframe[title="Participant card"]');
}

async function playerCard(page: Page, prompts: Prompt[]) {
  await page.route('**/api/game', route => {
    const now = Date.now();
    return route.fulfill({ json: { round: { id: 'preview-comparison', phase: 'playing',
      startsAt: now, endsAt: now + 900_000, prizes: 3, prompts }, player: { id: 'sample', nickname: 'Bea' }, claimed: [], serverNow: now } });
  });
  await page.goto('/');
  await expect(page.locator('.pl-square')).toHaveCount(prompts.length);
}

async function gridGeometry(scope: Page | FrameLocator) {
  return scope.locator('.pl-grid').evaluate(grid => {
    const dims = (el: Element) => {
      const { width, height } = el.getBoundingClientRect();
      return [width, height];
    };
    return {
      columns: getComputedStyle(grid).gridTemplateColumns.split(' '),
      gap: getComputedStyle(grid).gap,
      tiles: [...grid.querySelectorAll('button')].map(el => ({
        text: el.innerText, size: dims(el), titleSize: dims(el.querySelector('strong')!),
        color: getComputedStyle(el).backgroundColor, padding: getComputedStyle(el).padding,
      })),
    };
  });
}

test('the current draft previews without writing to the server or creating participant records', async ({ page }) => {
  const prompts = [...seedPrompts, { ...seedPrompts[0], id: 'extra-prompt', title: 'Square twenty-six' }];
  await page.setViewportSize({ width: 1100, height: 800 });
  const unexpected = await openEditor(page, prompts);
  const title = page.getByLabel('Card title', { exact: true });
  await title.fill('Fresh unsaved question');
  await page.getByRole('button', { name: 'Reorder Fresh unsaved question' }).click();
  await page.getByLabel('New position').fill('2');
  await page.getByRole('button', { name: 'Move prompt', exact: true }).click();
  const opener = page.getByRole('button', { name: 'Preview player card' });
  await opener.focus();
  const scrollBefore = await page.evaluate(() => scrollY);
  const deviceBefore = await page.evaluate(async () => ({ databases: await indexedDB.databases(), local: localStorage.length, session: sessionStorage.length }));
  const view = await openPreview(page);
  const tiles = view.locator('.pl-square');
  await expect(tiles).toHaveCount(26);
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden');
  await expect(tiles.nth(1)).toContainText('Fresh unsaved question');
  await expect(view.getByRole('timer')).toHaveText('15:00');
  await expect(view.getByRole('group', { name: 'Round progress' })).toContainText('Points 0 / 26');
  await expect(view.getByRole('button', { name: 'My keepsake' })).toBeDisabled();
  await view.getByRole('button', { name: 'Actions', exact: true }).click();
  const lastTile = view.getByRole('button', { name: /26 Square twenty-six/ });
  await lastTile.scrollIntoViewIfNeeded();
  const scrollInCard = await lastTile.evaluate(tile => tile.ownerDocument.scrollingElement!.scrollTop);
  await lastTile.click();
  await expect(view.getByRole('heading', { name: 'Square twenty-six' })).toBeFocused();
  await expect(view.getByText(prompts[25].instruction)).toBeVisible();
  await expect(view.getByLabel(prompts[25].detail)).toHaveAttribute('placeholder', prompts[25].example);
  await expect(view.getByLabel('Partner’s nickname')).toHaveAttribute('readonly', '');
  await expect(view.getByRole('button', { name: /Claim 1 point/ })).toBeDisabled();
  await view.getByRole('button', { name: 'Add optional selfie' }).click();
  await expect(view.getByLabel('Take a selfie')).toBeDisabled();
  await expect(view.getByLabel('Choose an existing photo')).toBeDisabled();
  await view.getByRole('button', { name: 'Back to card' }).click();
  await expect(lastTile).toBeFocused();
  await expect(view.getByRole('button', { name: 'Actions', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await lastTile.evaluate(tile => tile.ownerDocument.scrollingElement!.scrollTop)).toBeCloseTo(scrollInCard, 0);
  await lastTile.click();
  await page.goBack();
  await expect(lastTile).toBeFocused();
  expect(await lastTile.evaluate(tile => tile.ownerDocument.scrollingElement!.scrollTop)).toBeCloseTo(scrollInCard, 0);
  await page.goForward();
  await expect(view.getByRole('heading', { name: 'Square twenty-six' })).toBeFocused();
  await page.getByRole('button', { name: 'Close preview' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(scrollBefore, 0);
  await expect(title).toHaveValue('Fresh unsaved question');
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeEnabled();
  await openPreview(page);
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(title).toHaveValue('Fresh unsaved question');
  expect(await page.evaluate(async () => ({ databases: await indexedDB.databases(), local: localStorage.length, session: sessionStorage.length }))).toEqual(deviceBefore);
  expect(unexpected).toEqual([]);
});

test('empty, incomplete and single-category drafts preview before saving', async ({ page }) => {
  await openEditor(page, []);
  await openPreview(page);
  await expect(page.getByRole('heading', { name: 'No prompts yet' })).toBeVisible();
  await page.getByRole('button', { name: 'Close preview' }).click();
  await page.getByRole('button', { name: 'Add prompt' }).click();
  await page.getByLabel('Card title', { exact: true }).fill('   ');
  await page.getByLabel('Player instructions').fill('  ');
  const view = await openPreview(page);
  await expect(view.locator('.pl-square')).toHaveCount(1);
  await expect(view.getByRole('group', { name: 'Filter squares by type' })).toHaveCount(0);
  await view.getByRole('button', { name: /Untitled prompt/ }).click();
  await expect(view.getByText('Add player instructions.')).toBeVisible();
  await expect(view.getByLabel('Add an answer label.')).toHaveAttribute('placeholder', 'A short answer');
  await page.getByRole('button', { name: 'Close preview' }).click();
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeEnabled();
});

test('the frame uses the live card geometry at phone, tablet and desktop breakpoints', async ({ page, context }, info) => {
  const probes = seedPrompts.slice(0, 6).map((p, i) => i === 0 ? { ...p, title: 'Swap a favorite movie and tell a story about a friendship' } : p);
  const actual = await context.newPage();
  await playerCard(actual, probes);
  await openEditor(page, probes);
  for (const width of [320, 390, 393, 490, 491, 691, 720, 721, 1120]) {
    await page.setViewportSize({ width, height: 850 });
    const frame = await openPreview(page);
    await expect(frame.locator('.pl-square')).toHaveCount(probes.length);
    const frameWidth = () => frame.locator('body').evaluate(el => el.ownerDocument.defaultView!.innerWidth);
    expect(await frameWidth()).toBe(width <= 490 ? width : 393);
    if (width === 1120) {
      await page.screenshot({ path: info.outputPath('desktop-phone-preview.png'), animations: 'disabled' });
    }
    if (width > 490) {
      await page.getByRole('button', { name: 'Wide', exact: true }).click();
      expect(await frameWidth()).toBe(width);
    }
    if (width === 1120) {
      await page.screenshot({ path: info.outputPath('desktop-wide-preview.png'), animations: 'disabled' });
    }
    await actual.setViewportSize({ width, height: 850 });
    const geometry = await gridGeometry(frame);
    expect(geometry.columns).toHaveLength(width <= 490 ? 2 : width <= 720 ? 3 : 5);
    expect(geometry).toEqual(await gridGeometry(actual));
    if ([320, 390, 393, 691, 1120].includes(width)) {
      const preview = await frame.locator('.pl-grid').screenshot({ animations: 'disabled', path: info.outputPath('preview-grid-' + width + '.png') });
      const real = await actual.locator('.pl-grid').screenshot({ animations: 'disabled', path: info.outputPath('player-grid-' + width + '.png') });
      await info.attach('preview-grid-' + width, { body: preview, contentType: 'image/png' });
      await info.attach('player-grid-' + width, { body: real, contentType: 'image/png' });
    }
    await page.getByRole('button', { name: 'Close preview' }).click();
  }
  await actual.close();
});

test('a phone editor keeps its draft, sticky save and focus through a preview', async ({ page }, info) => {
  await page.setViewportSize({ width: 393, height: 690 });
  await openEditor(page, seedPrompts);
  await page.locator('.host-pick').nth(7).click();
  const title = page.getByLabel('Card title', { exact: true });
  await title.fill('Phone draft still here');
  const save = page.getByRole('button', { name: 'Save draft' });
  await page.getByLabel(/Example answer/).scrollIntoViewIfNeeded();
  const bottomBar = await save.boundingBox();
  expect(bottomBar!.y + bottomBar!.height).toBeLessThanOrEqual(690);
  expect(bottomBar!.y).toBeGreaterThan(600);
  const shot = async (name: string) => {
    const image = await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
    await info.attach(name, { body: image, contentType: 'image/png' });
  };
  await shot('phone-unsaved-editor');
  const opener = page.getByRole('button', { name: 'Preview player card' });
  await opener.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  const preview = await openPreview(page);
  await expect(preview.locator('.pl-square')).toHaveCount(25);
  await shot('phone-preview-overview');
  await preview.getByRole('button', { name: /Phone draft still here/ }).click();
  await preview.getByRole('button', { name: 'Add optional selfie' }).click();
  await expect(preview.getByLabel('Choose an existing photo')).toBeDisabled();
  await shot('phone-preview-detail');
  await preview.getByLabel('Choose an existing photo').scrollIntoViewIfNeeded();
  await shot('phone-preview-photo');
  await preview.getByRole('button', { name: 'Back to card' }).press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(title).toHaveValue('Phone draft still here');
  await expect(save).toBeEnabled();
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(before, 0);
});
