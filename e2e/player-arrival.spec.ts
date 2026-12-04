import { expect, test, type Page } from '@playwright/test';
import { seedPrompts, type GameState, type Round } from '../shared/domain';

const player = {id:'student',nickname:'Mika'};
const welcome = 'You’re checked in. Your card will open here when the host starts a round.';
function makeRound(id: string, phase: Round['phase']): Round {
  const now = Date.now();
  return {id,phase,startsAt:now-900_000,endsAt:phase==='ended' ? now-1000 : now+900_000,prizes:3,prompts:seedPrompts};
}
async function openGame(page: Page, game: GameState) {
  await page.route('**/api/game',route=>route.fulfill({json:game}));
  await page.goto('/');
}

test('a first arrival after the buzzer checks in and opens the next card within five seconds',async ({page})=>{
  const game: GameState = {round:makeRound('missed','ended'),player:null,claimed:[],serverNow:Date.now()};
  await page.clock.install({time:game.serverNow});
  await page.route('**/api/join',route=>{
    game.player = player;
    return route.fulfill({json:game});
  });
  await openGame(page,game);
  await page.getByLabel('Your leaderboard nickname').fill(player.nickname);
  await page.getByRole('button',{name:'Join game'}).click();
  await expect(page.getByText(welcome)).toBeVisible();
  await expect(page.getByRole('heading',{name:'How to play'})).toBeVisible();
  await expect(page.getByRole('button',{name:/keepsake/i})).toHaveCount(0);
  await expect(page.getByRole('group',{name:'Round progress'})).toHaveCount(0);
  await page.getByRole('button',{name:'Check for start'}).click();
  await page.reload();
  await expect(page.getByText(welcome)).toBeVisible();
  expect(await page.evaluate(async ()=>{
    const path = new URL('/src/player/device.ts',location.href).href;
    const {readDevice} = await import(path) as typeof import('../src/player/device');
    return Object.keys((await readDevice()).albums);
  })).toEqual([]);
  // Wait until the reload's first network response is applied and its poll is scheduled.
  await page.waitForLoadState('networkidle');
  game.round=makeRound('new','playing');
  await page.clock.fastForward(5000);
  await expect(page.locator('.pl-square')).toHaveCount(25);
  await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
  await expect(page.getByText(/Keep this tab open to retry/)).toContainText('before the buzzer');
});

for (const evidence of ['cached live round','cached claims','server claims','photo-only draft'] as const) {
  test('older device data identifies a returning player through '+evidence,async ({page})=>{
    const round = makeRound('ended','ended');
    const game: GameState = {round,player,claimed:[],serverNow:Date.now()};
    await openGame(page,game);
    await expect(page.getByText(welcome)).toBeVisible();
    await page.evaluate(async ({game,round,player,evidence})=>{
      const path = new URL('/src/player/device.ts',location.href).href;
      const {albumKey,newMemory,writeDevice} = await import(path) as typeof import('../src/player/device');
      const key = albumKey(round.id,player.id);
      // v1 albums had no participation flag, even if a late arrival had never played.
      await writeDevice('albums',{key,round,playerId:player.id,nickname:player.nickname,when:Date.now()});
      if (evidence==='photo-only draft') {
        const canvas = document.createElement('canvas');
        const photo = await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve));
        await writeDevice('memories',{...newMemory(key,round.prompts[0]),photo});
      } else if (evidence==='cached live round' || evidence==='cached claims') {
        const cached = evidence==='cached live round' ? {...game,round:{...round,phase:'playing'}} : {...game,claimed:[round.prompts[0].id]};
        await writeDevice('meta',{key:'last',value:cached});
      }
    },{game,round,player,evidence});
    if (evidence==='server claims') game.claimed=[round.prompts[0].id];
    await page.reload();
    await expect(page.getByRole('heading',{name:'Time’s up'})).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading',{name:'Time’s up'})).toBeVisible();
    await expect(page.getByRole('group',{name:'Round progress'})).toContainText((game.claimed.length || 0)+' / 25');
    if (evidence==='photo-only draft') {
      await page.getByRole('button',{name:'My keepsake'}).click();
      await expect(page.getByRole('heading',{name:'Finish your conversations'})).toBeVisible();
      await page.getByText(round.prompts[0].title,{exact:true}).click();
      await expect(page.getByAltText('Your selected keepsake photo')).toBeVisible();
    }
  });
}

test('waiting opens this player’s latest saved conversation, skipping empty and other-player albums',async ({page})=>{
  const missed = makeRound('missed','ended');
  const saved = makeRound('saved','ended');
  const game: GameState = {round:missed,player,claimed:[],serverNow:Date.now()};
  await openGame(page,game);
  await expect(page.getByText(welcome)).toBeVisible();
  await page.evaluate(async ({missed,saved,player})=>{
    const path = new URL('/src/player/device.ts',location.href).href;
    const {albumKey,newMemory,writeDevice} = await import(path) as typeof import('../src/player/device');
    for (const [i,round] of [saved,missed,saved].entries()) {
      const owner = i===2 ? {id:'another-player',nickname:'Other'} : player;
      const key = albumKey(round.id,owner.id);
      await writeDevice('albums',{key,round,playerId:owner.id,nickname:owner.nickname,when:Date.now()+i});
      const draft = newMemory(key,round.prompts[0]);
      if (i===1) await writeDevice('memories',{...draft,answer:' '});
      else await writeDevice('memories',{...draft,partner:i===0 ? 'Tala' : 'Nico',answer:'Up',status:'local'});
    }
  },{missed,saved,player});
  await page.reload();
  await expect(page.getByText(welcome)).toBeVisible();
  await expect(page.locator('.pl-square')).toHaveCount(0);
  await page.getByRole('button',{name:'View latest keepsake'}).click();
  await expect(page.locator('.pl-memory')).toContainText('Tala');
  await expect(page.getByRole('combobox',{name:'Round'})).toHaveCount(0);
  await page.getByRole('button',{name:'Back to game'}).click();
  game.player=null;
  await page.reload();
  await page.getByRole('button',{name:'View keepsakes on this phone'}).click();
  await expect(page.locator('.pl-memory')).toContainText('Nico');
  await expect(page.getByRole('combobox',{name:'Round'}).locator('option')).toHaveCount(2);
});

test('a 320px player can read a full nickname, instruction and answer label without panning',async ({page})=>{
  await page.setViewportSize({width:320,height:640});
  const prompt = {...seedPrompts[0],title:'M'.repeat(100),instruction:'https://example.com/'+'a'.repeat(280),detail:'W'.repeat(80)};
  const nickname = 'W'.repeat(26);
  const game: GameState = {round:{...makeRound('narrow','playing'),prompts:[prompt]},player:{...player,nickname},claimed:[],serverNow:Date.now()};
  const fits = async () => {
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  };
  await openGame(page,game);
  await expect(page.getByText(nickname,{exact:true})).toBeVisible();
  await fits();
  await page.getByRole('button',{name:new RegExp(prompt.title)}).click();
  await expect(page.getByText(prompt.instruction,{exact:true})).toBeVisible();
  await expect(page.getByLabel(prompt.detail,{exact:true})).toBeVisible();
  await fits();
  await page.getByLabel('Partner’s nickname').fill('Bea');
  game.round={...game.round!,phase:'ended'};
  await page.reload();
  await page.getByRole('button',{name:'Back to card'}).click();
  await page.getByRole('button',{name:'My keepsake'}).click();
  await page.getByText(prompt.title,{exact:true}).click();
  await expect(page.getByLabel(prompt.detail,{exact:true})).toBeVisible();
  await fits();
});
