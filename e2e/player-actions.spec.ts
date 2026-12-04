import { expect, test, type Page } from '@playwright/test';
import { seedPrompts, type GameState, type Prompt } from '../shared/domain';

test.use({viewport:{width:320,height:640},isMobile:true,hasTouch:true});

async function openCard(page: Page, prompts: Prompt[], claimed: string[]=[]) {
  const now = Date.now();
  const game: GameState = {
    player:{id:'student',nickname:'W'.repeat(26)},claimed,serverNow:now,
    round:{id:'live',prompts,phase:'playing',prizes:3,startsAt:now,endsAt:now+900000},
  };
  await page.route('**/api/game',route=>route.fulfill({json:game}));
  await page.goto('/');
  await expect(page.locator('.pl-square')).toHaveCount(prompts.length);
  return game;
}

test('Still to do preserves numbers, type and focus for ready drafts and excludes pending claims',async ({page})=>{
  const game = await openCard(page,seedPrompts,seedPrompts.slice(0,18).map(p=>p.id));
  const requests: string[]=[];
  let connected=false;
  await page.route('**/api/claims',route=>{
    const id=route.request().postDataJSON().promptId;
    requests.push(id);
    if (!connected) return route.abort('internetdisconnected');
    game.claimed.push(id);
    return route.fulfill({json:{accepted:true}});
  });
  const remaining=page.getByRole('button',{name:'Still to do',exact:true});
  const actions=page.getByRole('button',{name:'Actions',exact:true});
  const progress=page.getByRole('group',{name:'Round progress'});
  await remaining.click();
  await expect(page.locator('.pl-square')).toHaveCount(7);
  await expect(page.locator('.pl-square').first()).toContainText('19');
  await actions.click();
  const eligible=seedPrompts.slice(18).filter(p=>p.kind==='action');
  await expect(page.locator('.pl-square')).toHaveCount(eligible.length);
  const target=page.getByRole('button',{name:new RegExp(eligible[0].title)});
  await target.click();
  await page.getByLabel('Partner’s nickname').fill('Test Partner');
  await page.getByLabel(eligible[0].detail,{exact:true}).fill('  ');
  await page.goBack();
  await expect(target).toContainText('Draft');
  await expect(target).toBeFocused();
  await page.goForward();
  await page.getByLabel(eligible[0].detail,{exact:true}).fill('A shared memory');
  await page.getByRole('button',{name:'Back to card'}).click();
  await expect(target).toContainText('Ready to claim');
  await expect(target).toBeFocused();
  await page.reload();
  await expect(remaining).toHaveAttribute('aria-pressed','true');
  await expect(actions).toHaveAttribute('aria-pressed','true');
  await expect(progress).toContainText('18 / 25');
  await target.click();
  await page.getByRole('button',{name:'Claim 1 point'}).click();
  await expect(target).toHaveCount(0);
  await expect(page.getByRole('button',{name:new RegExp(eligible[1].title)})).toBeFocused();
  await expect(page.getByText('1 point is waiting for confirmation.')).toBeVisible();
  await expect(progress).toContainText('18 / 25');
  connected=true;
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await expect(progress).toContainText('19 / 25');
  expect(requests).toEqual([eligible[0].id,eligible[0].id]);
  await remaining.click();
  await expect(target).toContainText('Complete');
});

test('a single-category card supports Still to do and offers Show all squares when finished',async ({page})=>{
  const prompts=seedPrompts.slice(0,1);
  const game=await openCard(page,prompts);
  await page.route('**/api/claims',route=>{
    game.claimed=[prompts[0].id];
    return route.fulfill({json:{accepted:true}});
  });
  await expect(page.getByRole('group',{name:'Filter squares by type'})).toHaveCount(0);
  const remaining=page.getByRole('button',{name:'Still to do',exact:true});
  await remaining.click();
  await page.locator('.pl-square').click();
  await page.getByLabel('Partner’s nickname').fill('Test Partner');
  await page.getByLabel(prompts[0].detail,{exact:true}).fill('A test answer');
  const claim=page.getByRole('button',{name:'Claim 1 point'});
  await claim.evaluate((button: HTMLButtonElement)=>{
    // Two submit events before the browser finishes navigating should go back just once.
    button.form!.requestSubmit(button);
    button.form!.requestSubmit(button);
  });
  await expect(page.getByRole('group',{name:'Round progress'})).toContainText('1 / 1');
  const all=page.getByRole('button',{name:'Show all squares'});
  await expect(all).toBeFocused();
  await all.press('Enter');
  await expect(remaining).toBeFocused();
  await expect(remaining).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('.pl-square')).toContainText('Complete');
});

for (const width of [320,1280]) {
  test('the selfie precedes the full-width claim in reading and keyboard order at '+width+'px',async ({page})=>{
    await page.setViewportSize({width,height:850});
    await openCard(page,[seedPrompts[0]]);
    await page.locator('.pl-square').click();
    const name=page.getByLabel('Partner’s nickname');
    const answer=page.getByLabel(seedPrompts[0].detail,{exact:true});
    const camera=page.getByLabel('Take a selfie');
    const file=page.getByLabel('Choose an existing photo');
    const claim=page.getByRole('button',{name:'Claim 1 point'});
    await expect(camera).toBeVisible();
    await expect(file).toBeVisible();
    await expect(claim).toBeDisabled();
    await name.fill('Ari');
    await name.press('Tab');
    await expect(answer).toBeFocused();
    await answer.fill('   ');
    await expect(claim).toBeDisabled();
    await answer.fill('Moana');
    await expect(claim).toBeEnabled();
    await answer.press('Tab');
    await expect(camera).toBeFocused();
    await camera.press('Tab');
    await expect(file).toBeFocused();
    await file.press('Tab');
    await expect(claim).toBeFocused();
    const claimBox=await claim.boundingBox();
    const selfieBox=await page.getByRole('group',{name:'Selfie (optional)'}).boundingBox();
    expect(claimBox!.y).toBeGreaterThanOrEqual(selfieBox!.y+selfieBox!.height);
    expect(claimBox!.width).toBeCloseTo(selfieBox!.width,0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('the buzzer returns a filtered card to all results and keeps old rounds identifiable at 320px',async ({page})=>{
  const game=await openCard(page,seedPrompts,[seedPrompts[0].id]);
  await page.getByRole('button',{name:'Find someone',exact:true}).click();
  await page.getByRole('button',{name:'Still to do',exact:true}).click();
  await expect(page.locator('.pl-square')).toHaveCount(12);
  game.round={...game.round!,phase:'ended'};
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('heading',{name:'Time’s up'})).toBeVisible();
  await expect(page.locator('.pl-square')).toHaveCount(25);
  await expect(page.getByRole('button',{name:'Still to do',exact:true})).toHaveCount(0);
  game.round={...game.round,id:'next',phase:'playing'};
  game.claimed=[];
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('heading',{name:'Light Up Bingo'})).toBeVisible();
  await expect(page.getByRole('button',{name:'All',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('button',{name:'Still to do',exact:true})).toHaveAttribute('aria-pressed','false');
  await page.getByRole('button',{name:'My keepsake'}).click();
  const picker=page.getByRole('combobox',{name:'Round'});
  await expect(picker.locator('option')).toHaveCount(2);
  await expect(picker.locator('option').first()).toHaveText(/^Round 2 · .*W{26}$/);
  await expect(picker.locator('option').last()).toHaveText(/^Round 1 · /);
  await picker.selectOption({index:1});
  await expect(picker.locator('option:checked')).toHaveText(/^Round 1 · /);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
