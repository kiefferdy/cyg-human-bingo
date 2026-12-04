import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { seedPrompts, type HostState, type Round } from '../shared/domain';

async function confirmDialog(page: Page, button: string) {
  await page.getByRole('dialog').getByRole('button',{name:button,exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
async function openLobby(host: Page) {
  await host.getByRole('button',{name:/^Open (next )?waiting room$/}).click();
  await confirmDialog(host,'Open waiting room');
  await expect(host.getByRole('heading',{name:'Waiting room open'})).toBeVisible();
}
async function start(host: Page, promptCount: number) {
  await host.getByLabel('Round minutes').fill('15');
  await host.getByLabel('Prize places').fill('1');
  await host.getByRole('button',{name:'Start round',exact:true}).click();
  await expect(host.getByRole('dialog')).toContainText(promptCount+' prompts');
  await confirmDialog(host,'Start round');
  await expect(host.getByRole('heading',{name:'Round in progress'})).toBeVisible();
}
async function end(host: Page) {
  await host.getByRole('button',{name:'End round early'}).click();
  await confirmDialog(host,'End round now');
  await expect(host.getByRole('heading',{name:'Round ended'})).toBeVisible();
}
async function saveDraft(host: Page) {
  const saved = host.waitForResponse(r => r.url().endsWith('/api/host/draft') && r.request().method()==='PUT');
  await host.getByRole('button',{name:'Save draft',exact:true}).click();
  expect((await saved).status()).toBe(200);
  await expect(host.getByRole('button',{name:'Save draft',exact:true})).toBeDisabled();
}
async function join(page: Page, nickname: string) {
  await page.goto('/');
  await page.getByLabel('Your leaderboard nickname').fill(nickname);
  await page.getByRole('button',{name:/^Join game/}).click();
  await expect(page.getByRole('heading',{name:new RegExp(nickname)})).toBeVisible();
}
async function phoneFits(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}
async function submitClaim(page: Page) {
  const accepted = page.waitForResponse(r => r.url().endsWith('/api/claims') && r.request().method()==='POST');
  await page.getByRole('button',{name:/^Claim 1 point/}).click();
  const resp = await accepted;
  expect(resp.status()).toBe(200);
  const sent = resp.request().postDataJSON();
  expect(Object.keys(sent).sort()).toEqual(['answerLength','partnerLength','promptId','roundId']);
  expect(sent.answerLength).toBeGreaterThan(0);
  expect(sent.partnerLength).toBeGreaterThan(0);
  await expect(page.locator('.pl-square.pl-done')).toHaveCount(1);
}
async function photoFixture(page: Page) {
  const encoded = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ff00ed'; ctx.fillRect(0,0,160,100);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return {name:'synthetic-photo.png',mimeType:'image/png',buffer:Buffer.from(encoded,'base64')};
}
async function verifyKeepsake(page: Page, partner: string, answer: string, hasPhoto: boolean) {
  await page.getByRole('button',{name:/My keepsake/}).click();
  const row = page.locator('.pl-memory').filter({hasText:partner});
  await expect(row).toContainText(answer);
  await expect(row.locator('img')).toHaveCount(hasPhoto ? 1 : 0);
  await page.getByRole('button',{name:'Create keepsake image'}).click();
  const image = page.getByRole('img',{name:'People who lit up my night'});
  await expect(image).toBeVisible();
  const metrics = await image.evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    const canvas = document.createElement('canvas');
    canvas.width = element.naturalWidth; canvas.height = element.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(element,0,0);
    const pixels = context.getImageData(0,0,canvas.width,canvas.height).data;
    let photoPixels = 0;
    for (let i=0;i<pixels.length;i+=16) if (pixels[i]>215 && pixels[i+1]<50 && pixels[i+2]>170) photoPixels++;
    return {width:canvas.width,height:canvas.height,photoPixels};
  });
  expect(metrics.width).toBeGreaterThanOrEqual(720);
  expect(metrics.height).toBeGreaterThan(metrics.width);
  if (hasPhoto) expect(metrics.photoPixels).toBeGreaterThan(50);
  else expect(metrics.photoPixels).toBe(0);
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('link',{name:'Download PNG'}).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  expect(await download.failure()).toBeNull();
  await phoneFits(page);
  await page.getByRole('button',{name:/Back to game/}).click();
}

test('organizer rehearsal, two-device scoring, private keepsakes and the next deck', async ({page:host,browser,baseURL}) => {
  test.setTimeout(135_000);
  if (!baseURL || !['localhost','127.0.0.1','[::1]'].includes(new URL(baseURL).hostname)) throw new Error('Run the rehearsal against a local test database.');
  const secret = process.env.E2E_HOST_SECRET;
  if (!secret) throw new Error('Set E2E_HOST_SECRET to the local test server’s host password.');
  const origin = new URL(baseURL).origin;
  const contexts = await Promise.all([320,375,1024,390,320].map(width => browser.newContext({baseURL,viewport:{width,height:850},acceptDownloads:true})));
  const [first,second,projector,observer,lateArrival] = await Promise.all(contexts.map(context => context.newPage()));
  const suffix = randomUUID().slice(0,7);
  const alice = 'Alex '+suffix, bo = 'Bo '+suffix;
  const rehearsal = 'Trade a snack recommendation';
  const extraPrompt = 'Invent a fellowship snack';
  const nextEdition = 'Plan a holiday merienda';
  const answerLabel = 'Snack we chose';
  const privatePartner = 'Private friend '+suffix;
  const privateAnswer = 'Turon with langka '+suffix;
  const api = async (): Promise<HostState> => {
    const response = await host.request.get('/api/host');
    expect(response.status()).toBe(200);
    return response.json();
  };
  let signedIn = false;
  try {
    await test.step('open a clean local waiting room and join on two phones', async () => {
      await host.goto('/host');
      await host.getByLabel('Organizer password').fill(secret);
      await host.getByRole('button',{name:'Sign in',exact:true}).click();
      await expect(host.getByRole('heading',{name:'Organizer desk'})).toBeVisible();
      signedIn = true;
      // An interrupted earlier local run can leave an open round or an edited draft.
      const state = await api();
      if (state.round && state.round.phase !== 'ended') {
        const res = await host.request.post('/api/host/end',{headers:{Origin:origin},data:{roundId:state.round.id}});
        expect(res.status()).toBe(200);
      }
      const reset = await host.request.put('/api/host/draft',{headers:{Origin:origin},data:{draft:seedPrompts,revision:state.revision}});
      expect(reset.status()).toBe(200);
      await host.reload();
      await openLobby(host);
      await Promise.all([join(first,alice),join(second,bo),join(observer,'Jo '+suffix)]);
      await phoneFits(first);
      await projector.goto('/leaderboard');
      await expect(projector.getByAltText('QR code to join Light Up Bingo')).toBeVisible();
      await expect(projector.locator('.stage-url')).toHaveAttribute('href',origin+'/');
    });
    await test.step('save and reopen an invalid draft, fix it and preview the reordered edition', async () => {
      const title = host.getByLabel('Card title',{exact:true});
      await title.fill('');
      await host.getByLabel('Prompt type').selectOption('partner');
      await saveDraft(host);
      await host.reload();
      await expect(title).toHaveValue('');
      await expect(host.getByLabel('Prompt type')).toHaveValue('partner');
      await expect(host.getByRole('button',{name:'Start round',exact:true})).toBeDisabled();
      await expect(host.getByText('Deck needs attention')).toBeVisible();
      await host.getByLabel('Prompt type').selectOption('action');
      await title.fill(rehearsal);
      await host.getByLabel('Player instructions').fill('Which snack would you both like to share?');
      await host.getByLabel('Detail to remember').fill(answerLabel);
      await host.getByLabel(/Example answer/).fill('Banana cue');
      await expect(host.locator('.host-memory')).toContainText(answerLabel);
      await expect(host.locator('.host-memory')).toContainText('Banana cue');
      await host.getByRole('button',{name:'Actions for '+rehearsal,exact:true}).click();
      await host.getByRole('menuitem',{name:'Move to position…'}).click();
      await host.getByLabel('New position').fill('2');
      await confirmDialog(host,'Move prompt');
      await expect(host.locator('.host-list>li').nth(1)).toContainText(rehearsal);
      await host.getByRole('button',{name:'Preview player card'}).click();
      const preview = host.frameLocator('iframe[title="Participant card"]');
      await expect(preview.locator('.pl-square').nth(1)).toContainText(rehearsal);
      await preview.locator('.pl-square').nth(1).click();
      await expect(preview.getByText('Which snack would you both like to share?')).toBeVisible();
      await host.getByRole('button',{name:'Close preview'}).click();
      expect((await api()).draft[0].title).toBe('');
      await host.getByRole('button',{name:'Add prompt',exact:true}).click();
      await expect(title).toBeFocused();
      await expect(host.getByLabel('Prompt type')).toHaveValue('action');
      await title.fill(extraPrompt);
      await host.getByLabel('Player instructions').fill('Invent a snack together. What would you call it?');
      await host.getByLabel('Detail to remember').fill(answerLabel);
      await saveDraft(host);
      await start(host,26);
      await Promise.all([first,second,observer].map(p => expect(p.locator('.pl-square')).toHaveCount(26,{timeout:12_000})));
      await expect(first.locator('.pl-square').nth(1)).toContainText(rehearsal);
      await expect(second.locator('.pl-square').last()).toContainText(extraPrompt);
      await phoneFits(first);
      await phoneFits(second);
    });
    await test.step('score independent text and photo matches; restore a phone draft and a credited match', async () => {
      await first.getByRole('button',{name:new RegExp(extraPrompt)}).click();
      await first.getByLabel('Partner’s nickname').fill(privatePartner);
      await first.getByLabel(answerLabel).fill(privateAnswer);
      await first.getByRole('button',{name:/Back to card/}).click();
      await first.reload();
      await first.getByRole('button',{name:new RegExp(extraPrompt)}).click();
      await expect(first.getByLabel('Partner’s nickname')).toHaveValue(privatePartner);
      await expect(first.getByLabel(answerLabel)).toHaveValue(privateAnswer);
      const progress = first.getByRole('group',{name:'Round progress'});
      await expect(progress).toContainText('0 / 26');
      const beforeClaim = await first.request.get('/api/game');
      const payloads: unknown[] = [];
      // A poll started before the claim can arrive on reconnect. Until the retry,
      // replay that response so the client exercises its pending-claim path.
      await first.route('**/api/game',route=>payloads.length<2 ? route.fulfill({response:beforeClaim}) : route.continue());
      await first.route('**/api/claims',async route=>{
        payloads.push(route.request().postDataJSON());
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        // The real Worker saved the first attempt, but its response never reached the phone.
        if (payloads.length===1) return route.abort('internetdisconnected');
        await route.fulfill({response});
      });
      const dropped = first.waitForEvent('requestfailed',request=>request.url().endsWith('/api/claims'));
      await first.getByRole('button',{name:/^Claim 1 point/}).click();
      await dropped;
      await first.evaluate(()=>window.dispatchEvent(new Event('online')));
      await expect(progress).toContainText('1 / 26',{timeout:22_000});
      expect(payloads).toHaveLength(2);
      expect(payloads[1]).toEqual(payloads[0]);
      await first.unroute('**/api/game');
      await first.reload();
      await expect(first.locator('.pl-square.pl-done')).toHaveCount(1);
      await second.getByRole('button',{name:new RegExp(extraPrompt)}).click();
      await second.getByLabel('Partner’s nickname').fill('Second private friend');
      await second.getByLabel(answerLabel).fill('Puto and cheese');
      await second.getByRole('button',{name:'Add optional selfie'}).click();
      await second.getByLabel('Choose an existing photo').setInputFiles(await photoFixture(second));
      await expect(second.getByAltText('Your selected keepsake photo')).toBeVisible();
      await submitClaim(second);
      await second.reload();
      await expect(second.locator('.pl-square.pl-done')).toHaveCount(1);
      await expect(projector.getByText(alice,{exact:true})).toBeVisible({timeout:12_000});
      await expect(projector.getByText(bo,{exact:true})).toBeVisible({timeout:12_000});
      await expect(projector.locator('body')).not.toContainText(privatePartner);
      await expect(projector.locator('body')).not.toContainText(privateAnswer);
    });
    await test.step('preserve the playing deck, close a cutoff tie, and download both keepsakes', async () => {
      await host.locator('.host-pick').filter({hasText:extraPrompt}).click();
      await host.getByRole('button',{name:'Actions for '+extraPrompt,exact:true}).click();
      await host.getByRole('menuitem',{name:'Remove from draft'}).click();
      await expect(host.getByRole('dialog')).toContainText(extraPrompt);
      await confirmDialog(host,'Remove prompt');
      await expect(host.locator('.host-pick[aria-current=true]')).toContainText(seedPrompts[24].title);
      await host.locator('.host-pick').filter({hasText:rehearsal}).click();
      await host.getByLabel('Card title',{exact:true}).fill(nextEdition);
      await host.getByLabel('Detail to remember').fill('Holiday snack to share');
      await saveDraft(host);
      await first.reload();
      await expect(first.getByRole('button',{name:new RegExp(rehearsal)})).toBeVisible();
      await expect(first.locator('.pl-square.pl-done')).toContainText(extraPrompt);
      await expect(first.getByRole('group',{name:'Round progress'})).toContainText('1 / 26');
      await expect(first.getByRole('button',{name:new RegExp(nextEdition)})).toHaveCount(0);
      await end(host);
      await expect(first.getByRole('heading',{name:'Time’s up'})).toBeVisible({timeout:22_000});
      await expect(first.locator('.pl-square:not(.pl-done)').first()).toBeDisabled();
      await expect(projector.getByText('Draw for 1 remaining prize',{exact:true})).toBeVisible({timeout:12_000});
      await expect(projector.getByRole('row').filter({hasText:alice})).toContainText('Tied for draw');
      await expect(projector.getByRole('row').filter({hasText:bo})).toContainText('Tied for draw');
      await expect(projector.locator('.stage-winner')).toHaveCount(0);
      const projection = await projector.request.get('/api/leaderboard');
      const snapshot = await projection.json() as {round:Round;standings:{score:number;nickname:string;rank:number}[]};
      expect(snapshot.round.phase).toBe('ended');
      expect(snapshot.round.prizes).toBe(1);
      expect(snapshot.standings.map(p => p.rank)).toEqual([1,1]);
      expect(snapshot.standings.map(p => p.score)).toEqual([1,1]);
      expect(JSON.stringify(snapshot)).not.toContain(privateAnswer);
      await Promise.all([verifyKeepsake(first,privatePartner,privateAnswer,false),verifyKeepsake(second,'Second private friend','Puto and cheese',true)]);
    });
    await test.step('distinguish a returning zero-point player from a student joining after cutoff', async () => {
      await observer.reload();
      await expect(observer.getByRole('heading',{name:'Time’s up'})).toBeVisible();
      await expect(observer.getByRole('group',{name:'Round progress'})).toContainText('0 / 26');
      await lateArrival.goto('/');
      await lateArrival.getByLabel('Your leaderboard nickname').fill('Pia '+suffix);
      await lateArrival.getByRole('button',{name:'Join game'}).click();
      const welcome = lateArrival.getByText('You’re checked in. Your card will open here when the host starts a round.');
      await expect(welcome).toBeVisible();
      await lateArrival.reload();
      await expect(welcome).toBeVisible();
      await expect(lateArrival.getByRole('button',{name:'Check for start'})).toBeVisible();
      await expect(lateArrival.locator('.pl-square')).toHaveCount(0);
      await expect(projector.getByRole('row').filter({hasText:alice})).toContainText('Tied for draw');
    });
    await test.step('the subsequent round starts with fresh scores and preserves the previous album', async () => {
      await openLobby(host);
      await start(host,25);
      await expect(lateArrival.locator('.pl-square')).toHaveCount(25,{timeout:10_000});
      await first.reload();
      await expect(first.getByRole('button',{name:new RegExp(nextEdition)})).toBeVisible();
      await expect(first.getByRole('button',{name:new RegExp(extraPrompt)})).toHaveCount(0);
      await expect(first.getByRole('group',{name:'Round progress'})).toContainText('0 / 25');
      await expect(first.locator('.pl-square.pl-done')).toHaveCount(0);
      await first.getByRole('button',{name:/My keepsake/}).click();
      const rounds = first.getByLabel('Round',{exact:true});
      await expect(rounds.locator('option')).toHaveCount(2);
      await rounds.selectOption({index:1});
      await expect(first.locator('.pl-memory')).toContainText(privatePartner);
      await expect(first.locator('.pl-memory')).toContainText(answerLabel);
      await expect(first.locator('.pl-memory')).not.toContainText('Holiday snack to share');
      await phoneFits(first);
    });
  } finally {
    if (signedIn) {
      const state = await api();
      if (state.round && state.round.phase !== 'ended') await host.request.post('/api/host/end',{headers:{Origin:origin},data:{roundId:state.round.id}});
      await host.request.put('/api/host/draft',{headers:{Origin:origin},data:{revision:state.revision,draft:seedPrompts}});
    }
    await Promise.all(contexts.map(c => c.close()));
  }
});
