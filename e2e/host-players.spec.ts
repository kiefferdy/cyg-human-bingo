import { expect, test, type APIRequestContext } from '@playwright/test';
import type { GameState, HostRoster, HostState, LeaderboardState } from '../shared/domain';

test('two organizers review the roster, release nicknames and update final standings', async ({page:host,browser,baseURL}) => {
  if (!process.env.CYG_TEST_STATE || !baseURL || !['127.0.0.1','localhost','[::1]'].includes(new URL(baseURL).hostname)) {
    throw new Error('Roster cleanup rehearsal requires a disposable local D1 database.');
  }
  const origin = new URL(baseURL).origin;
  const post = async <T>(client: APIRequestContext,path:string,data: object): Promise<T> => {
    const response = await client.post(path,{headers:{origin},data});
    expect(response.status(),path).toBe(200);
    return response.json();
  };
  const clients = await Promise.all(Array.from({length:5},() => browser.newContext({baseURL})));
  const [otherHost,bea,mika,zed,late] = clients;
  const secret = process.env.E2E_HOST_SECRET;
  if (!secret) throw new Error('Missing local host secret.');
  const roster = async (): Promise<HostRoster> => (await host.request.get('/api/host/players')).json();
  const state = async (): Promise<HostState> => (await host.request.get('/api/host')).json();
  const standings = async (): Promise<LeaderboardState> => (await host.request.get('/api/leaderboard')).json();
  try {
    await Promise.all([host.request,otherHost.request].map(client => post(client,'/api/host/login',{secret})));
    const existing = (await state()).round;
    if (existing && existing.phase !== 'ended') await post(host.request,'/api/host/end',{roundId:existing.id});
    const initial = await roster();
    if (initial.players.length) await post(host.request,'/api/host/players/clear',{rosterToken:initial.rosterToken,confirmation:'CLEAR'});
    await post(host.request,'/api/host/lobby',{});
    const [z,b,m] = await Promise.all(([[zed,'Zed'],[bea,'Bea'],[mika,'Mika']] as const).map(([context,name]) =>
      post<GameState>(context.request,'/api/join',{nickname:name})));
    expect([z.player,m.player,b.player].every(Boolean)).toBe(true);
    await host.goto('/host');
    await host.getByLabel('Card title',{exact:true}).fill('Still editing my prompt');
    const playersTab = host.getByRole('tab',{name:'Players'});
    await playersTab.click();
    await expect(host.getByRole('rowheader')).toHaveText(['Bea','Mika','Zed']);
    const remove = host.getByRole('button',{name:'Remove player Bea',exact:true});
    await expect(remove).toHaveText('Remove player',{useInnerText:true});
    await expect(host.getByRole('row').filter({hasText:'Zed'}).getByRole('cell').first()).toHaveText('0');
    await host.getByRole('tab',{name:'Prompts'}).click();
    await expect(host.getByLabel('Card title',{exact:true})).toHaveValue('Still editing my prompt');
    await expect(host.getByText('Unsaved changes',{exact:true})).toBeVisible();
    await playersTab.click();
    await host.setViewportSize({width:320,height:740});
    await host.getByLabel('Search by nickname').fill('be');
    await expect(host.getByRole('rowheader')).toHaveText(['Bea']);
    await expect(remove).toHaveText('Remove',{useInnerText:true});
    const layout = await remove.evaluate(button => {
      const label = document.createRange();
      label.selectNodeContents(button);
      const bounds = button.getBoundingClientRect();
      const cell = button.closest('td')!.getBoundingClientRect();
      return {
        singleLine:label.getBoundingClientRect().height <= parseFloat(getComputedStyle(button).lineHeight) + 1,
        height:bounds.height,
        fits:bounds.left >= cell.left && bounds.right <= cell.right,
      };
    });
    expect(layout.singleLine).toBe(true);
    expect(layout.height).toBeGreaterThanOrEqual(44);
    expect(layout.fits).toBe(true);
    expect(await host.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const clear = host.getByRole('button',{name:'Clear all players',exact:true});
    await clear.click();
    const dialog = host.getByRole('dialog');
    const confirmClear = dialog.getByRole('button',{name:'Clear all players'});
    const input = dialog.getByLabel('Type CLEAR to confirm');
    await expect(dialog.getByRole('heading')).toHaveText('Clear all 3 players?');
    await input.fill('CLEAR');
    await post(late.request,'/api/join',{nickname:'Luz'});
    // A registration after opening the dialog requires a fresh confirmation.
    await expect(dialog.getByRole('heading')).toHaveText('Clear all 4 players?',{timeout:12_000});
    await expect(input).toHaveValue('');
    await expect(confirmClear).toBeDisabled();
    await input.fill('CLEAR');
    const review = await state();
    // The second organizer starts after the first reviewed the roster but before the deletion arrives.
    let releaseStart!: () => void;
    const startFinished = new Promise<void>(resolve => { releaseStart = resolve; });
    await host.route('**/api/host/players/clear',async route => {
      await post(otherHost.request,'/api/host/start',{minutes:15,prizes:1,revision:review.revision});
      releaseStart();
      await route.continue();
    }, {times:1});
    const refused = host.waitForResponse(r => r.url().endsWith('/api/host/players/clear') && r.request().method()==='POST');
    await confirmClear.click(); await startFinished;
    expect((await refused).status()).toBe(409);
    await expect(dialog.getByText(/Scoring is open/)).toBeVisible();
    await dialog.getByRole('button',{name:'Cancel'}).click();
    await expect(clear).toBeDisabled();
    expect((await roster()).players).toHaveLength(4);
    const live = (await state()).round!;
    for (const [client,count] of [[bea.request,2],[mika.request,1]] as const) {
      for (const p of live.prompts.slice(0,count)) {
        await post(client,'/api/claims',{roundId:live.id,promptId:p.id,partnerLength:3,answerLength:4});
      }
    }
    await post(otherHost.request,'/api/host/end',{roundId:live.id});
    expect((await standings()).standings.map(row => row.nickname)).toEqual(['Bea','Mika']);
    const projector = await late.newPage();
    await projector.goto('/leaderboard');
    await expect(projector.getByRole('row').filter({hasText:'Bea'})).toContainText('Winner');
    await expect(remove).toBeEnabled({timeout:12_000});
    await expect(host.getByRole('columnheader',{name:/Round \d+ points/})).toBeVisible();
    await expect(host.getByRole('row').filter({hasText:'Bea'}).getByRole('cell').first()).toHaveText('2');
    await remove.click();
    await expect(dialog.getByRole('heading')).toHaveText('Remove Bea?');
    await dialog.press('Escape');
    await expect(remove).toBeFocused();
    await remove.click(); await dialog.getByRole('button',{name:'Remove player',exact:true}).click();
    await expect(host.getByText('Bea was removed.')).toBeVisible();
    expect((await standings()).standings).toEqual([{rank:1,nickname:'Mika',score:1}]);
    await expect(projector.getByRole('row').filter({hasText:'Mika'})).toContainText('Winner',{timeout:12_000});
    await expect(projector.getByRole('row').filter({hasText:'Bea'})).toHaveCount(0);
    const replacement = await post<GameState>(bea.request,'/api/join',{nickname:'Bea'});
    expect(replacement.player!.id).not.toBe(b.player!.id);
    expect(replacement.claimed).toEqual([]);
    await expect(host.getByRole('rowheader',{name:'Bea'})).toBeVisible({timeout:12_000});
    await clear.click();
    await expect(dialog.getByRole('heading')).toHaveText('Clear all 4 players?');
    await input.fill('clear'); await expect(confirmClear).toBeDisabled();
    await input.fill('CLEAR'); await confirmClear.click();
    await expect(host.getByText('No players registered yet.')).toBeVisible();
    expect((await roster()).players).toEqual([]);
    expect((await standings()).standings).toEqual([]);
    await host.setViewportSize({width:1200,height:800});
    await host.getByRole('tab',{name:'Prompts'}).click();
    await expect(host.getByLabel('Card title',{exact:true})).toHaveValue('Still editing my prompt');
  } finally {
    await Promise.all(clients.map(context => context.close()));
  }
});
