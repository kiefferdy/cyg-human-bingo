import { expect, test, type Page } from '@playwright/test';
import { seedPrompts, type GameState } from '../shared/domain';

test.use({viewport:{width:360,height:640},isMobile:true,hasTouch:true});

async function phoneRound(page: Page, duration = 900_000) {
  const start = Date.now();
  const game: GameState = {
    round:{id:'first',phase:'playing',startsAt:start,endsAt:start+duration,prizes:3,prompts:seedPrompts},
    player:{id:'player',nickname:'Mika'},claimed:[seedPrompts[0].id],serverNow:start,
  };
  await page.route('**/api/game',route=>route.fulfill({json:game}));
  return game;
}

async function stickyAtTop(page: Page) {
  const progress = page.getByRole('group',{name:'Round progress'});
  await expect(progress).toContainText('Points 1 / 25');
  const box = await progress.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(-1);
  expect(box!.y).toBeLessThanOrEqual(1);
  expect(box!.height).toBeLessThan(55);
}

test('native Back, Forward, refresh and Back to card restore the filtered card at square 25',async ({page})=>{
  await phoneRound(page);
  await page.goto('/host');
  await page.getByRole('link',{name:'Player card',exact:true}).click();
  const actions = page.getByRole('button',{name:'Actions',exact:true});
  await actions.click();
  const prompt = seedPrompts[24];
  const tile = page.getByRole('button',{name:new RegExp(prompt.title)});
  await tile.scrollIntoViewIfNeeded();
  const top = await page.evaluate(()=>scrollY);
  expect(top).toBeGreaterThan(100);
  await stickyAtTop(page);
  await tile.click();
  const title = page.getByRole('heading',{name:prompt.title});
  await expect(title).toBeFocused();
  await expect(page.getByRole('timer')).toHaveAttribute('aria-live','off');
  const skip = page.getByRole('link',{name:'Skip to content'});
  await skip.focus();
  await skip.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await expect(title).toBeVisible();
  await page.goBack();
  const checkBoard = async () => {
    await expect(tile).toBeFocused();
    await expect(actions).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('.pl-square')).toHaveCount(13);
    expect(Math.abs(await page.evaluate(()=>scrollY)-top)).toBeLessThanOrEqual(2);
  };
  await checkBoard();
  await page.goForward();
  await expect(title).toBeFocused();
  await page.reload();
  await expect(title).toBeFocused();
  await page.setViewportSize({width:360,height:360});
  await page.getByLabel(prompt.detail,{exact:true}).fill('Mabuhay!');
  await page.getByLabel(prompt.detail,{exact:true}).evaluate(input=>input.scrollIntoView({block:'center'}));
  await stickyAtTop(page);
  await page.setViewportSize({width:360,height:640});
  await page.getByRole('button',{name:'Back to card',exact:true}).click();
  await checkBoard();

  const keepsake = page.getByRole('button',{name:'My keepsake'});
  await keepsake.click();
  const albumTitle = page.getByRole('heading',{name:/People who.*lit up my night/i});
  await expect(albumTitle).toBeVisible();
  await page.reload();
  await expect(albumTitle).toBeVisible();
  await page.goBack();
  await expect(keepsake).toBeFocused();
  await expect(actions).toHaveAttribute('aria-pressed','true');
  await page.goForward();
  await expect(albumTitle).toBeVisible();
  await page.getByRole('button',{name:'Back to game'}).click();
  await expect(keepsake).toBeFocused();
});

test('reopening a prompt belonging to a replaced round shows the new card',async ({page})=>{
  const game = await phoneRound(page);
  await page.goto('/');
  await page.getByRole('button',{name:new RegExp(seedPrompts[24].title)}).click();
  await expect(page.getByRole('heading',{name:seedPrompts[24].title})).toBeFocused();
  game.round = {...game.round!,id:'next',prompts:seedPrompts.map((p,i)=>i===24 ? {...p,title:'New edition'} : p)};
  await page.reload();
  await expect(page.getByRole('heading',{name:'Your squares'})).toBeVisible();
  await expect(page.getByRole('button',{name:/New edition/})).toHaveCount(1);
  await expect(page.locator('.pl-square')).toHaveCount(25);
});

test('the timer announces the final minute and cutoff without reading every second',async ({page})=>{
  const game = await phoneRound(page,66_000);
  const start = game.serverNow;
  await page.clock.install({time:start});
  await page.goto('/');
  await page.getByRole('button',{name:new RegExp(seedPrompts[24].title)}).click();
  const announcement = page.locator('.pl-announcement');
  await expect(announcement).toBeEmpty();
  await expect(page.getByRole('timer')).toHaveAttribute('aria-live','off');
  game.serverNow=start+8_000;
  await page.clock.fastForward(8_000);
  await expect(announcement).toHaveText('One minute or less remains.');
  game.serverNow=start+15_000;
  await page.clock.fastForward(7_000);
  await expect(announcement).toHaveText('One minute or less remains.');
  game.serverNow=start+67_000;
  await page.clock.fastForward(52_000);
  await expect(announcement).toHaveText('Scoring has closed.');
  await expect(page.getByRole('group',{name:'Round progress'})).toContainText('Scoring closed');
});

test('a 320px phone shows the public-name disclosure between the nickname and join action',async ({page})=>{
  await page.setViewportSize({width:320,height:640});
  await page.route('**/api/game',route=>route.fulfill({json:{player:null,round:null,claimed:[],serverNow:Date.now()}}));
  await page.goto('/');
  const input = page.getByLabel('Your leaderboard nickname');
  const disclosure = page.getByText('Your nickname appears on the public leaderboard.');
  const submit = page.getByRole('button',{name:'Join game',exact:true});
  await expect(input).toHaveAccessibleDescription('Your nickname appears on the public leaderboard.');
  const field = await input.boundingBox(), copy = await disclosure.boundingBox(), button = await submit.boundingBox();
  expect(copy!.y).toBeGreaterThanOrEqual(field!.y+field!.height);
  expect(button!.y).toBeGreaterThanOrEqual(copy!.y+copy!.height);
  expect(copy!.x+copy!.width).toBeLessThanOrEqual(320);
});
