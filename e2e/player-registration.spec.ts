import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { GameState, HostState } from '../shared/domain';

test('a removed player can rejoin with a fresh card and export the original phone keepsake',async ({page,request,baseURL})=>{
  if (!process.env.CYG_TEST_STATE || !baseURL || new URL(baseURL).hostname !== '127.0.0.1') {
    throw new Error('This rehearsal requires a disposable local D1 database.');
  }
  const headers = {Origin:new URL(baseURL).origin};
  const hostPost = async (action:string,data:unknown) => {
    const response = await request.post('/api/host/'+action,{headers,data});
    expect(response.ok()).toBe(true);
    return response;
  };
  await hostPost('login',{secret:process.env.E2E_HOST_SECRET});
  const hostState = await (await request.get('/api/host')).json() as HostState;
  if (hostState.round && hostState.round.phase !== 'ended') await hostPost('end',{roundId:hostState.round.id});
  const start = async () => {
    await hostPost('lobby',{});
    const response = await hostPost('start',{minutes:15,prizes:1,revision:hostState.revision});
    return ((await response.json()) as HostState).round!;
  };
  let round = await start();
  const nickname = 'Tala '+randomUUID().slice(0,8);
  const join = async () => {
    await page.getByLabel('Your leaderboard nickname').fill(nickname);
    const joined = page.waitForResponse(response => response.url().endsWith('/api/join'));
    await page.getByRole('button',{name:'Join game'}).click();
    const game = await (await joined).json() as GameState;
    expect(game.player?.nickname).toBe(nickname);
    return game.player!.id;
  };
  try {
    await page.goto('/');
    const originalId = await join();
    await page.getByRole('button',{name:new RegExp(round.prompts[0].title)}).click();
    await page.getByLabel('Partner’s nickname').fill('Bea');
    await page.getByLabel(round.prompts[0].detail,{exact:true}).fill('Spirited Away');
    // Keep a lost acknowledgement on this phone, even though D1 accepted the point.
    let claimsSent = 0;
    await page.route('**/api/claims',async route=>{
      claimsSent++;
      if (claimsSent === 1) expect((await route.fetch()).ok()).toBe(true);
      await route.abort();
    });
    await page.getByRole('button',{name:'Claim 1 point'}).click();
    await expect(page.getByText('Waiting for a connection.',{exact:false})).toBeVisible();
    await page.getByRole('button',{name:'My keepsake'}).click();
    await expect(page.locator('.pl-memory')).toContainText('Waiting for point confirmation');
    await hostPost('end',{roundId:round.id});
    await hostPost('players/remove',{playerId:originalId});
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await expect(page.getByRole('heading',{name:'Join the game'})).toBeVisible();
    const attemptsBeforeRejoin = claimsSent;
    const replacementId = await join();
    expect(replacementId).not.toBe(originalId);
    await page.getByRole('button',{name:'View keepsakes on this phone'}).click();
    await expect(page.locator('.pl-memory')).toContainText('Saved to keepsake · No point awarded');
    await expect(page.locator('.pl-memory')).toContainText('Spirited Away');
    await page.getByRole('button',{name:'Create keepsake image'}).click();
    const downloaded = page.waitForEvent('download');
    await page.getByRole('link',{name:'Download PNG'}).click();
    expect(await (await downloaded).failure()).toBeNull();
    await page.reload();
    await expect(page.locator('.pl-memory')).toContainText('Bea');
    await page.getByRole('button',{name:'Back to game'}).click();
    round = await start();
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await expect(page.getByRole('group',{name:'Round progress'})).toContainText('0 / '+round.prompts.length);
    await page.getByRole('button',{name:'My keepsake'}).click();
    await expect(page.locator('.pl-memory')).toHaveCount(0);
    const state = await (await page.request.get('/api/game')).json() as GameState;
    expect(state.claimed).toEqual([]);
    expect(claimsSent).toBe(attemptsBeforeRejoin);
  } finally {
    const latest = await (await request.get('/api/host')).json() as HostState;
    if (latest.round?.phase === 'playing') await hostPost('end',{roundId:latest.round.id});
  }
});
