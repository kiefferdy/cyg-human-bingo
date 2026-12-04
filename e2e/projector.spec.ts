import { expect, test, type Page, type TestInfo } from '@playwright/test'
import type { LeaderboardState, Standing } from '../shared/domain'

const sizes = [[1024, 600], [1280, 575], [1280, 720], [1920, 1080]]
const longNames = Array.from({ length: 12 }, (_, i) => String.fromCharCode(65 + i) + 'W'.repeat(25))

function scoreboard(phase: 'lobby' | 'playing' | 'ended', rows: Standing[], id = 'test-round'): LeaderboardState {
  const start = Date.now()
  return { round: { id, phase, startsAt: start, endsAt: start + 15 * 60000, prizes: 3 }, standings: rows, serverNow: start }
}

async function assertFits(page: Page, height: number) {
  const box = await page.locator('.stage-heading, .stage-clock, .stage-status, .stage-reminder, .stage-table tbody tr, .stage-qr, .stage-url, .stage-full, .stage-pages, .stage-draw').evaluateAll(nodes =>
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
  const clipped = await page.locator('.stage-table td').evaluateAll(cells => cells.filter(cell => {
    const range = document.createRange()
    range.selectNodeContents(cell)
    const text = range.getBoundingClientRect(), bounds = cell.getBoundingClientRect()
    return text.left < bounds.left - 1 || text.right > bounds.right + 1 ||
      text.top < bounds.top - 1 || text.bottom > bounds.bottom + 1
  }).map(cell => cell.textContent))
  expect(clipped).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height + 1)
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  const body = await page.screenshot({path:info.outputPath(name+'.png'), animations:'disabled'})
  await info.attach(name, {body, contentType:'image/png'})
}

for (const [width, height] of sizes) {
  test('all eight names, clock and join QR fit at ' + width + '×' + height, async ({ page }, info) => {
    await page.setViewportSize({ width, height })
    const standings = longNames.slice(0, 9).map((nickname, i) => ({ nickname, score: 218 - i, rank: i + 1 }))
    let data = scoreboard('lobby', [])
    let offline = false
    await page.route('**/api/leaderboard', route => offline ? route.abort('internetdisconnected') : route.fulfill({ json: data }))
    await page.goto('/leaderboard')
    await expect(page.getByRole('heading', {name:'Ready to meet someone?'})).toBeVisible()
    await expect(page.getByAltText('QR code to join Light Up Bingo')).toBeVisible()
    await screenshot(page, info, 'lobby-'+height+'p')
    await assertFits(page, height)
    data = scoreboard('playing', standings)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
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
  test('all tied finalists remain accessible across pages and refreshes at '+width+'×'+height, async ({ page }, info) => {
    await page.setViewportSize({width, height})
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
    await expect(page.getByRole('heading',{name:'Save your keepsake'})).toBeVisible()
    for (const selector of ['.stage-winner','.stage-tied']) {
      const size = await page.locator(selector).first().evaluate(el => parseFloat(getComputedStyle(el).fontSize))
      expect(size).toBeGreaterThanOrEqual(18)
    }
    await assertFits(page, height)
    await screenshot(page, info, 'finals-'+height+'p-page-1')
    await next.focus()
    await next.press('Enter')
    await expect(next).toBeDisabled()
    await expect(page.getByText('Page 2 of 2')).toBeVisible()
    await expect(page.locator('.stage-table tbody tr')).toHaveCount(4)
    await expect(page.getByRole('row').filter({ hasText: longNames[11] })).toContainText('Tied for draw')
    await assertFits(page, height)
    await screenshot(page, info, 'finals-'+height+'p-page-2')
    await page.waitForResponse(r => r.url().endsWith('/api/leaderboard'))
    await expect(page.getByText('Page 2 of 2')).toBeVisible()
    await previous.click()
    await expect(previous).toBeDisabled()
    await next.click()
    data = scoreboard('ended', standings, 'next-round')
    await expect(previous).toBeDisabled({ timeout: 10000 })
    await expect(page.getByText('Page 1 of 2')).toBeVisible()
  })
}

test('narrow screens can scroll the final standings and reach the prize controls', async ({page}) => {
  const rows = longNames.map((nickname, i) => ({nickname, score: i === 0 ? 15 : 8, rank: i === 0 ? 1 : 2}))
  await page.route('**/api/leaderboard', route => route.fulfill({json:scoreboard('ended', rows)}))
  for (const width of [320, 390]) {
    await page.setViewportSize({width, height:640})
    await page.goto('/leaderboard')
    await expect(page.locator('.stage-table tbody tr')).toHaveCount(8)
    const next = page.getByRole('button', {name:'Next', exact:true})
    await next.focus()
    await next.press('Space')
    await expect(page.getByText('Page 2 of 2')).toBeVisible()
    await page.getByRole('cell', {name:longNames[11], exact:true}).scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})
