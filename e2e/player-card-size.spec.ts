import { expect, test } from '@playwright/test'
import { seedPrompts, type GameState } from '../shared/domain'

for (const kind of ['action', 'partner', 'shared'] as const) {
  test('an all-'+kind+' card opens every square without redundant filters', async ({page}) => {
    const prompts = seedPrompts.filter(p => p.kind === kind)
    const now = Date.now()
    const game: GameState = {
      round:{id:'custom',phase:'playing',startsAt:now,endsAt:now+900000,prizes:3,prompts},
      player:{id:'player',nickname:'Bea'}, claimed:[prompts[0].id], serverNow:now,
    }
    await page.route('**/api/game', route => route.fulfill({json:game}))
    await page.goto('/')
    const squares = page.locator('.pl-square')
    await expect(squares).toHaveCount(prompts.length)
    await expect(page.getByRole('group',{name:'Filter squares by type'})).toHaveCount(0)
    const progress = page.getByRole('group',{name:'Round progress'})
    await expect(progress).toContainText('Points 1 / '+prompts.length)
    await squares.last().click()
    await expect(page.getByRole('heading',{name:prompts[prompts.length-1].title})).toBeVisible()
    await expect(progress).toContainText('Points 1 / '+prompts.length)
  })
}
