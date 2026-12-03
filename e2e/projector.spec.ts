import { expect, test, type Page, type TestInfo } from '@playwright/test'
import type { LeaderboardState, Standing } from '../shared/domain'

const longNames = Array.from({ length: 12 }, (_, i) => String.fromCharCode(65 + i) + 'W'.repeat(25))

function scoreboard(phase: 'playing' | 'ended', rows: Standing[], id = 'test-round'): LeaderboardState {
  const start = Date.now()
  return { round: { id, phase, startsAt: start, endsAt: start + 15 * 60000, prizes: 3 }, standings: rows, serverNow: start }
}

async function assertFits(page: Page, height: number) {
  const box = await page.locator('.stage-heading, .stage-clock, .stage-table tbody tr, .stage-qr, .stage-url, .stage-full, .stage-pages').evaluateAll(nodes =>
    nodes.map(el => {
      const r = el.getBoundingClientRect()
      return [r.left, r.top, r.right, r.bottom]
    })
  )
  const width = await page.evaluate(() => innerWidth)
  for (const [left, top, right, bottom] of box) {
    expect(left).toBeGreaterThanOrEqual(0)
    expect(top).toBeGreaterThanOrEqual(0)
    expect(right).toBeLessThanOrEqual(width + 1)
    expect(bottom).toBeLessThanOrEqual(height + 1)
  }
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height + 1)
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(name + '.png')
  await page.screenshot({ path, animations: 'disabled' })
  await info.attach(name, { path, contentType: 'image/png' })
}

for (const [width, height] of [[1280, 720], [1920, 1080]]) {
  test('all eight names, clock and join QR fit at ' + width + '×' + height, async ({ page }, info) => {
    await page.setViewportSize({ width, height })
    const standings = longNames.slice(0, 9).map((nickname, i) => ({ nickname, score: 18 - i, rank: i + 1 }))
    const data = scoreboard('playing', standings)
    let offline = false
    await page.route('**/api/leaderboard', route => offline ? route.abort('internetdisconnected') : route.fulfill({ json: data }))
    await page.goto('/leaderboard')
    await expect(page.getByRole('heading', { name: 'Live leaderboard' })).toBeVisible()
    const table = page.locator('.stage-table')
    await expect(table.locator('tbody tr')).toHaveCount(8)
    await expect(table.getByRole('cell', { name: longNames[7], exact: true })).toBeVisible()
    await expect(table.getByRole('cell', { name: longNames[8], exact: true })).toHaveCount(0)
    const qr = page.getByAltText('QR code to join Light Up Bingo')
    await expect(qr).toBeVisible()
    const qrBox = await qr.boundingBox()
    expect(qrBox!.width).toBeGreaterThanOrEqual(180)
    expect(qrBox!.height).toBeCloseTo(qrBox!.width)
    await expect(page.locator('.stage-url')).toHaveAttribute('href', new URL('/', page.url()).href)
    expect(await table.locator('tbody tr:first-child td:nth-child(2)').evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(24)
    expect(await table.locator('tbody tr:first-child td:nth-child(3)').evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(24)
    await assertFits(page, height)
    await screenshot(page, info, 'live-' + height + 'p')

    const enter = page.getByRole('button', { name: 'Enter full screen' })
    const exit = page.getByRole('button', { name: 'Exit full screen' })
    await enter.click()
    await expect(exit).toBeVisible()
    expect(await page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)
    await assertFits(page, height)
    await screenshot(page, info, 'live-' + height + 'p-fullscreen')
    await exit.click()
    await expect(enter).toBeVisible()
    // The browser's own exit, including Escape, does not click our toggle.
    await enter.click()
    await expect(exit).toBeVisible()
    await page.evaluate(() => document.exitFullscreen())
    await expect(enter).toBeVisible()

    const beforeWarning = await table.boundingBox()
    offline = true
    await expect(page.getByRole('status')).toContainText('Showing the last update.', { timeout: 10000 })
    const afterWarning = await table.boundingBox()
    expect(afterWarning!.y).toBe(beforeWarning!.y)
    await assertFits(page, height)
    offline = false
    await expect(page.getByRole('status')).toBeEmpty({ timeout: 10000 })
    await expect(table.locator('tbody tr')).toHaveCount(8)
  })
}

test('all tied finalists remain accessible across pages and refreshes', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const standings = longNames.map((nickname, i) => ({ nickname, score: i === 0 ? 15 : 8, rank: i === 0 ? 1 : 2 }))
  let data = scoreboard('ended', standings)
  await page.route('**/api/leaderboard', route => route.fulfill({ json: data }))
  await page.goto('/leaderboard')
  await expect(page.getByText('Draw for 2 remaining prizes')).toBeVisible()
  const next = page.getByRole('button', { name: 'Next', exact: true })
  const previous = page.getByRole('button', { name: 'Previous', exact: true })
  await expect(previous).toBeDisabled()
  await expect(page.getByText('Page 1 of 2')).toBeVisible()
  await expect(page.locator('.stage-table tbody tr')).toHaveCount(8)
  await expect(page.locator('.stage-winner')).toHaveCount(1)
  await expect(page.locator('.stage-tied')).toHaveCount(7)
  await assertFits(page, 720)
  await screenshot(page, info, 'finals-720p-page-1')
  await next.click()
  await expect(next).toBeDisabled()
  await expect(page.getByText('Page 2 of 2')).toBeVisible()
  await expect(page.locator('.stage-table tbody tr')).toHaveCount(4)
  await expect(page.getByRole('row').filter({ hasText: longNames[11] })).toContainText('Tied for draw')
  await screenshot(page, info, 'finals-720p-page-2')
  await page.waitForResponse(r => r.url().endsWith('/api/leaderboard'))
  await expect(page.getByText('Page 2 of 2')).toBeVisible()
  await previous.click()
  await expect(previous).toBeDisabled()
  await next.click()
  data = scoreboard('ended', standings, 'next-round')
  await expect(previous).toBeDisabled({ timeout: 10000 })
  await expect(page.getByText('Page 1 of 2')).toBeVisible()
})
