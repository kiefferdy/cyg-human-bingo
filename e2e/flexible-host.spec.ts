import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { seedPrompts, type HostState, type Prompt } from '../shared/domain';

test.beforeEach(async ({page,baseURL}) => {
  if (!baseURL || !['localhost','127.0.0.1','[::1]'].includes(new URL(baseURL).hostname)) {
    throw new Error('Host rehearsals require a local game database.');
  }
  const secret = process.env.E2E_HOST_SECRET;
  if (!secret) throw new Error('The local host password is missing.');
  const response = await page.request.post('/api/host/login',{headers:{Origin:baseURL},data:{secret}});
  expect(response.status()).toBe(200);
});

async function hostState(page: Page): Promise<HostState> {
  const response = await page.request.get('/api/host');
  expect(response.status()).toBe(200);
  return response.json();
}
async function setDraft(page: Page, origin: string, draft: Prompt[], revision: number) {
  const response = await page.request.put('/api/host/draft',{headers:{Origin:origin},data:{draft,revision}});
  expect(response.status()).toBe(200);
}
async function clickSave(page: Page, expectedStatus: number) {
  const saved = page.waitForResponse(r=>r.url().endsWith('/api/host/draft') && r.request().method()==='PUT');
  await page.getByRole('button',{name:'Save draft',exact:true}).click();
  expect((await saved).status()).toBe(expectedStatus);
}

test('two organizer tabs can add independent prompts without losing either addition', async ({page,context,baseURL}) => {
  const previous = await hostState(page);
  try {
    await setDraft(page,baseURL!,[],previous.revision);
    const other = await context.newPage();
    await Promise.all([page.goto('/host'),other.goto('/host')]);
    for (const [tab,title] of [[page,'Offer a greeting'],[other,'Share a game']] as const) {
      await tab.getByRole('button',{name:'Add prompt',exact:true}).click();
      await expect(tab.getByLabel('Card title',{exact:true})).toBeFocused();
      await tab.getByLabel('Card title',{exact:true}).fill(title);
    }
    await clickSave(page,200);
    await clickSave(other,409);
    await other.getByRole('button',{name:'Combine drafts'}).click();
    await clickSave(other,200);
    await page.reload();
    await expect(page.locator('.host-pick')).toHaveCount(2);
    await expect(page.locator('.host-pick').filter({hasText:'Offer a greeting'})).toHaveCount(1);
    await expect(page.locator('.host-pick').filter({hasText:'Share a game'})).toHaveCount(1);
    await other.close();
  } finally {
    await setDraft(page,baseURL!,previous.draft,(await hostState(page)).revision);
  }
});

test('an oversized multibyte edit remains available to shorten and save', async ({page,baseURL}) => {
  const previous = await hostState(page);
  const draft = [{...seedPrompts[0],instruction:'A'}];
  const filler = {...seedPrompts[0],title:'Test prompt',instruction:'界'.repeat(150),detail:'Answer',example:''};
  for (;;) {
    const candidate = {...filler,id:randomUUID()};
    const body = JSON.stringify({draft:[...draft,candidate],revision:previous.revision});
    if (Buffer.byteLength(body)>96*1024-32) break;
    draft.push(candidate);
  }
  try {
    await setDraft(page,baseURL!,draft,previous.revision);
    await page.goto('/host');
    const instructions = page.getByLabel('Player instructions');
    const longText = '燈'.repeat(300);
    await instructions.fill(longText);
    const save = page.getByRole('button',{name:'Save draft',exact:true});
    // The implementation can flag the limit as the host types or when they try to save.
    if (await save.isEnabled()) await save.click();
    await expect(page.getByText(/96 KiB.*shorten/i).first()).toBeVisible();
    await expect(instructions).toHaveValue(longText);
    expect((await hostState(page)).draft[0].instruction).toBe('A');
    await instructions.fill('Shorter text');
    await clickSave(page,200);
    await page.reload();
    await expect(instructions).toHaveValue('Shorter text');
  } finally {
    await setDraft(page,baseURL!,previous.draft,(await hostState(page)).revision);
  }
});
