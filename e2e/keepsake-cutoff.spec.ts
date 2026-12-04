import { expect, test, type Page } from '@playwright/test';
import { seedPrompts, type GameState } from '../shared/domain';

async function rehearsal(page: Page) {
  const start = Date.now();
  const original = { id: 'rehearsal', phase: 'playing' as const, startsAt: start, endsAt: start + 60_000, prizes: 1, prompts: seedPrompts };
  const game: GameState = { round: original, player: { id: 'player', nickname: 'Bea' }, claimed: [], serverNow: start };
  await page.clock.install({time: start});
  await page.route('**/api/game', route => route.fulfill({json: game}));
  const requests: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/claims')) requests.push(request.method());
  });
  await page.goto('/');
  await expect(page.locator('.pl-square')).toHaveCount(25);
  async function refreshState() {
    const response = page.waitForResponse(r => r.url().endsWith('/api/game'));
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await response;
  }
  return {start,original,game,requests,refreshState};
}

async function openSquare(page: Page, index: number) {
  await page.getByRole('button',{name:new RegExp(seedPrompts[index].title)}).click();
}
async function verifyExport(page: Page, names: string[], excluded: string[] = []) {
  await page.evaluate(() => {
    const painted: string[] = [];
    Object.assign(window,{paintedKeepsakeText:painted});
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(...args) {
      if (this.canvas.width === 1080) painted.push(args[0]);
      original.apply(this,args);
    };
  });
  await page.getByRole('button',{name:'Create keepsake image'}).click();
  await expect(page.getByRole('img',{name:'People who lit up my night'})).toBeVisible();
  const painted = await page.evaluate(() => (window as Window & {paintedKeepsakeText:string[]}).paintedKeepsakeText);
  for (const name of names) expect(painted.filter(s=>s===name)).toHaveLength(1);
  for (const missing of excluded) expect(painted).not.toContain(missing);
}

async function stagePhoto(page: Page) {
  // Hold the JPEG encoder so submission or cutoff can win the race.
  const data = await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function(callback,type,quality) {
      if(type !== 'image/jpeg') return original.call(this,callback,type,quality);
      original.call(this,blob => Object.assign(window,{finishTestPhoto:()=>callback(blob)}),type,quality);
    };
    const canvas = document.createElement('canvas');
    canvas.width=120; canvas.height=60;
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#fa13ce'; ctx.fillRect(0,0,120,60);
    return canvas.toDataURL().split(',')[1];
  });
  await page.getByLabel('Choose an existing photo').setInputFiles({name:'parol.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});
  await page.waitForFunction(()=>'finishTestPhoto' in window);
}

test('claiming during photo preparation keeps the photo through an immediate refresh', async ({page}) => {
  const {game,requests} = await rehearsal(page);
  await page.route('**/api/claims', route => {
    game.claimed=[seedPrompts[0].id];
    return route.fulfill({json:{accepted:true,promptId:seedPrompts[0].id}});
  });
  await openSquare(page,0);
  await page.getByLabel('Partner’s nickname').fill('Mika');
  await page.getByLabel(seedPrompts[0].detail,{exact:true}).fill('Spirited Away');
  await stagePhoto(page);
  await page.getByRole('button',{name:'Claim 1 point'}).click();
  await expect(page.locator('.pl-square.pl-done')).toHaveCount(1);
  // Reload before releasing the encoder. The original file must already be on this phone.
  await page.reload();
  await openSquare(page,0);
  await expect(page.getByText('✓ Point recorded')).toBeVisible();
  await expect(page.getByAltText('Your selected keepsake photo')).toBeVisible();
  await expect.poll(()=>page.evaluate(async ()=>{
    const path=new URL('/src/player/device.ts',location.href).href;
    const {readDevice}=await import(path) as typeof import('../src/player/device');
    const saved=Object.values((await readDevice()).memories)[0];
    return saved?.photo?.type;
  })).toBe('image/jpeg');
  expect(requests).toEqual(['POST']);
});

test('the buzzer keeps a complete unclaimed conversation and its processing photo', async ({page}) => {
  const {start,game,requests} = await rehearsal(page);
  await openSquare(page,0);
  await page.getByLabel('Partner’s nickname').fill('Mika');
  await page.getByLabel(seedPrompts[0].detail,{exact:true}).fill('Spirited Away');
  await stagePhoto(page);
  await expect(page.getByRole('button',{name:/Claim 1 point/})).toBeEnabled();
  game.serverNow = start+61_000;
  await page.clock.fastForward(61_000);
  await expect(page.getByText('Saved to keepsake · No point awarded',{exact:true}).first()).toBeVisible();
  await page.evaluate(()=>(window as Window & {finishTestPhoto:()=>void}).finishTestPhoto());
  await expect(page.getByAltText('Your selected keepsake photo')).toBeVisible();
  await page.getByRole('button',{name:'Back to card'}).click();
  await expect(page.locator('.pl-square.pl-done')).toHaveCount(0);
  await expect(page.locator('.pl-square').nth(1)).toBeDisabled();
  game.round = {...game.round!,phase:'ended'};
  await page.reload();
  await page.getByRole('button',{name:'My keepsake'}).click();
  const memory=page.locator('.pl-memory').filter({hasText:'Mika'});
  await expect(memory).toContainText('Spirited Away');
  await expect(memory.locator('img')).toHaveCount(1);
  await verifyExport(page,['Mika']);
  expect(requests).toEqual([]);
});

test('a draft can be finished in its original album after an early end and the next round', async ({page})=>{
  const {game,original,requests,refreshState} = await rehearsal(page);
  await openSquare(page,0);
  await page.getByLabel('Partner’s nickname').fill('Tala');
  await page.getByRole('button',{name:'Back to card'}).click();
  await openSquare(page,1);
  await page.getByLabel(seedPrompts[1].detail,{exact:true}).fill('Gold frames');
  await page.getByRole('button',{name:'Back to card'}).click();
  game.round={...original,phase:'ended'};
  await refreshState();
  await page.getByRole('button',{name:'My keepsake'}).click();
  await expect(page.getByRole('heading',{name:'Finish your conversations'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Create keepsake image'})).toHaveCount(0);
  game.round={...original,id:'next',startsAt:original.startsAt!+100,endsAt:original.endsAt!+100};
  await page.reload();
  const picker=page.getByLabel('Round',{exact:true});
  await expect(picker.locator('option')).toHaveCount(2);
  await picker.selectOption({index:1});
  await page.getByText(seedPrompts[0].title,{exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Partner’s nickname'})).toHaveValue('Tala');
  await page.getByLabel(seedPrompts[0].detail,{exact:true}).fill('Up');
  await page.getByRole('button',{name:'Save to keepsake',exact:true}).click();
  await expect(page.locator('.pl-memory')).toHaveCount(1);
  await expect(page.locator('.pl-memory')).toContainText('Saved to keepsake · No point awarded');
  await verifyExport(page,['Tala'],['Gold frames']);
  await page.reload();
  await picker.selectOption({index:1});
  await expect(page.locator('.pl-memory')).toHaveCount(1);
  await expect(page.getByText(seedPrompts[1].title,{exact:true})).toBeVisible();
  expect(requests).toEqual([]);
});

test('reopening the existing device database recovers finished and photo-only drafts',async ({page})=>{
  const {game,original,requests}=await rehearsal(page);
  // Write records in the format used before this release, with no new status or clock fields.
  await page.evaluate(async ({original,prompts})=>{
    const album=JSON.stringify([original.id,'player']);
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=8;
    const photo=await new Promise<Blob | null>(resolve=>canvas.toBlob(resolve));
    await new Promise<void>((resolve,reject)=>{
      const connection=indexedDB.open('cyg-light-up-bingo-device-v1',1);
      connection.onerror=()=>reject(connection.error);
      connection.onsuccess=()=>{
        const db=connection.result;
        const tx=db.transaction('memories','readwrite');
        const store=tx.objectStore('memories');
        for(const [i,prompt] of prompts.slice(0,3).entries()){
          store.put({key:JSON.stringify([album,prompt.id]),album,promptId:prompt.id,
            partner:i===0?'Bea':'',answer:i===0?'Moana':'',photo:i===1?photo:null,status:'draft',when:Date.now()+i});
        }
        tx.oncomplete=()=>{db.close();resolve();};
        tx.onerror=()=>reject(tx.error);
      };
    });
  },{original,prompts:seedPrompts});
  game.round={...original,phase:'ended'};
  await page.reload();
  await expect(page.getByRole('heading',{name:'Time’s up'})).toBeVisible();
  await expect(page.locator('.pl-square').nth(2)).toBeDisabled();
  await expect(page.locator('.pl-square.pl-done')).toHaveCount(0);
  await page.getByRole('button',{name:'My keepsake'}).click();
  await expect(page.locator('.pl-memory')).toHaveCount(1);
  await expect(page.locator('.pl-memory')).toContainText('Bea');
  await page.getByText(seedPrompts[1].title,{exact:true}).click();
  await expect(page.getByAltText('Your selected keepsake photo')).toBeVisible();
  await page.getByLabel('Partner’s nickname').fill('Nico');
  await page.getByLabel(seedPrompts[1].detail,{exact:true}).fill('Round frames');
  await page.getByRole('button',{name:'Save to keepsake',exact:true}).click();
  await expect(page.locator('.pl-memory')).toHaveCount(2);
  await verifyExport(page,['Bea','Nico']);
  expect(requests).toEqual([]);
});

for (const accepted of [true,false]) {
  test(accepted ? 'a dropped acknowledgment recovers one confirmed point' : 'an offline claim arriving late keeps the memory without a point',async ({page})=>{
    const {game,original,refreshState}=await rehearsal(page);
    let reconnect=false;
    let attempts=0;
    await page.route('**/api/claims',async route=>{
      attempts++;
      if(!reconnect) return route.abort('internetdisconnected');
      if(accepted) game.claimed=[seedPrompts[0].id];
      await route.fulfill(accepted ? {json:{accepted:true,promptId:seedPrompts[0].id}} : {status:409,json:{error:'Scoring is closed for this round.'}});
    });
    await openSquare(page,0);
    await page.getByLabel('Partner’s nickname').fill('Luz');
    await page.getByLabel(seedPrompts[0].detail,{exact:true}).fill('Coco');
    await page.getByRole('button',{name:/Claim 1 point/}).click();
    await expect(page.getByText(/1 point is waiting for confirmation/)).toBeVisible();
    await expect.poll(()=>attempts).toBeGreaterThan(0);
    game.round={...original,phase:'ended'};
    reconnect=true;
    await refreshState();
    await expect(page.locator('.pl-square').first()).toContainText(accepted?'Complete':'Keepsake only');
    await expect(page.locator('.pl-square.pl-done')).toHaveCount(accepted?1:0);
    await page.getByRole('button',{name:'My keepsake'}).click();
    await expect(page.locator('.pl-memory')).toHaveCount(1);
    await expect(page.locator('.pl-memory')).toContainText('Luz');
    expect(attempts).toBeGreaterThan(1);
  });
}
