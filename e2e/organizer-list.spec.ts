import { expect, test, type Page } from '@playwright/test';
import { seedPrompts, type HostState, type Prompt } from '../shared/domain';

function hostState(draft: Prompt[]): HostState {
  return { draft, revision:5,serverNow:Date.now(),round:{id:'deck-editor-test', phase:'lobby',startsAt:null,endsAt:null,prizes:3,prompts:[]} };
}
async function stub(page: Page, draft: Prompt[] = seedPrompts) {
  let state = hostState(structuredClone(draft));
  let fail = false;
  await page.route('**/api/host',route => route.fulfill({json:{...state,serverNow:Date.now()}}));
  await page.route('**/api/host/draft',route => {
    if (fail) return route.abort('internetdisconnected');
    const body = route.request().postDataJSON();
    if (body.revision !== state.revision) return route.fulfill({status:409,json:{error:'Draft changed'}});
    state = {...state,draft:body.draft,revision:state.revision+1};
    return route.fulfill({json:state});
  });
  await page.goto('/host');
  await expect(page.getByRole('list',{name:'Prompt order'})).toBeVisible();
  return {setOffline(value:boolean){fail=value;},saved:()=>state};
}
const pick = (page:Page,id:string) => page.locator('#deck-pick-'+id);
async function remove(page:Page,p:Prompt) {
  await page.getByRole('button',{name:'Actions for '+p.title,exact:true}).click();
  await page.getByRole('menuitem',{name:'Remove from draft'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText(p.title);
  await dialog.getByRole('button',{name:'Remove prompt',exact:true}).click();
}
async function move(page:Page,p:Prompt,position:number) {
  const actions=page.getByRole('button',{name:'Actions for '+p.title,exact:true});
  await actions.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem',{name:'Move to position…'})).toBeFocused();
  await page.keyboard.press('Enter');
  const input=page.getByRole('spinbutton',{name:'New position'});
  await expect(input).toBeFocused();
  await input.fill(String(position));
  await page.keyboard.press('Enter');
  await expect(pick(page,p.id)).toBeFocused();
}

test('drag prompt 25 to 1 with the desktop pointer and list autoscroll; move it back with the keyboard',async({page})=>{
  await page.setViewportSize({width:1280,height:850});
  await stub(page);
  const last=seedPrompts[24], list=page.getByRole('list',{name:'Prompt order'});
  await list.evaluate(el=>{el.scrollIntoView({block:'start'});el.scrollTop=el.scrollHeight;});
  const handle=page.getByRole('button',{name:'Reorder '+last.title,exact:true});
  const from=(await handle.boundingBox())!,listBox=(await list.boundingBox())!;
  const x=from.x+from.width/2;
  await page.mouse.move(x,from.y+from.height/2);
  await page.mouse.down();
  await page.mouse.move(x,Math.max(4,listBox.y+4),{steps:10});
  await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBe(0);
  await page.mouse.up();
  await expect(list.locator('.host-pick').first()).toHaveId('deck-pick-'+last.id);
  await expect(pick(page,last.id)).toBeFocused();
  await expect(page.getByRole('status').filter({hasText:'prompt 1 of 25'})).toBeVisible();
  await move(page,last,25);
  await move(page,last,1);
  await expect(list.locator('.host-pick').first()).toHaveId('deck-pick-'+last.id);
});

for(const width of [320,390,760]) {
  test('at '+width+'px Back restores the prompt, list offset and focus; Save stays reachable',async({page})=>{
    const height=width===320?640:844;
    await page.setViewportSize({width,height});
    await stub(page);
    const last=seedPrompts[24],row=pick(page,last.id);
    await expect(page.getByLabel('Card title')).toBeHidden();
    await row.scrollIntoViewIfNeeded();
    const y=await page.evaluate(()=>scrollY);
    await row.click();
    await expect(page.getByRole('heading',{name:last.title})).toBeVisible();
    await expect(page.getByRole('list',{name:'Prompt order'})).toBeHidden();
    const title=page.getByLabel('Card title',{exact:true});
    await title.fill('My unsaved revision');
    await page.getByLabel('Example answer (optional)').focus();
    const save=page.getByRole('button',{name:'Save draft',exact:true});
    const rect=(await save.boundingBox())!;
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y+rect.height).toBeLessThanOrEqual(height);
    await expect(page.getByText('Unsaved changes',{exact:true})).toBeInViewport();
    const type=page.getByLabel('Prompt type');
    expect((await type.boundingBox())!.width).toBeCloseTo((await title.boundingBox())!.width,0);
    await expect(type.locator('option')).toHaveText(['Action','Partner clue','Shared connection']);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    await page.goBack();
    await expect(row).toBeFocused();
    expect(Math.abs(await page.evaluate(()=>scrollY)-y)).toBeLessThanOrEqual(2);
    await page.goForward();
    await expect(title).toHaveValue('My unsaved revision');
    await page.getByRole('button',{name:'Back to prompts'}).click();
    await expect(row).toBeFocused();
    expect(Math.abs(await page.evaluate(()=>scrollY)-y)).toBeLessThanOrEqual(2);
    await move(page,{...last,title:'My unsaved revision'},24);
    await expect(page.getByRole('button',{name:'Preview player card'})).toBeInViewport();
    await expect(save).toBeInViewport();
    await expect(page.getByText('Unsaved changes',{exact:true})).toBeInViewport();
    const bar=(await page.locator('.host-save').boundingBox())!, moved=(await row.boundingBox())!;
    expect(moved.y+moved.height).toBeLessThanOrEqual(bar.y+1);
  });
}

for (const width of [320, 390]) {
  test('at '+width+'px Undo stays in the save bar after removing prompt 25', async ({page}) => {
    await page.setViewportSize({width, height:width === 320 ? 640 : 844});
    const server = await stub(page);
    const last = seedPrompts[24];
    const neighbor = pick(page, seedPrompts[23].id);
    const toolbar = page.locator('.host-save');
    const undo = toolbar.getByRole('button', {name:'Undo removal'});
    const save = toolbar.getByRole('button', {name:'Save draft'});

    await remove(page, last);
    await expect(neighbor).toBeFocused();
    await expect(undo).toBeInViewport({ratio:1});
    await expect(save).toBeInViewport({ratio:1});
    await expect(toolbar.getByText('Unsaved changes', {exact:true})).toBeInViewport({ratio:1});
    await expect(neighbor).toBeInViewport({ratio:1});
    const neighborBox = (await neighbor.boundingBox())!;
    const toolbarBox = (await toolbar.boundingBox())!;
    expect(neighborBox.y + neighborBox.height).toBeLessThanOrEqual(toolbarBox.y + 1);

    await undo.click();
    const restored = page.getByRole('list', {name:'Prompt order'}).locator('.host-pick').nth(24);
    await expect(restored).toHaveId('deck-pick-'+last.id);
    await expect(restored).toContainText(last.title);
    await expect(restored).toBeFocused();
    await expect(save).toBeDisabled();

    await remove(page, last);
    await save.click();
    await expect(toolbar.getByText('Draft saved', {exact:true})).toBeVisible();
    await expect(page.getByRole('button', {name:'Undo removal'})).toHaveCount(0);
    expect(server.saved().draft.map(prompt => prompt.id)).toEqual(seedPrompts.slice(0,24).map(prompt => prompt.id));
  });
}

test('touch dragging only the handle moves 25 to 1 with page autoscroll',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,baseURL:test.info().project.use.baseURL as string});
  try {
    const page=await context.newPage();
    await stub(page);
    const last=seedPrompts[24];
    const handle=page.getByRole('button',{name:'Reorder '+last.title});
    await handle.scrollIntoViewIfNeeded();
    const initial=await page.evaluate(()=>scrollY);
    expect(initial).toBeGreaterThan(500);
    const rect=(await handle.boundingBox())!, x=rect.x+rect.width/2;
    const session=await context.newCDPSession(page);
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:rect.y+rect.height/2}]});
    await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:16}]});
    const first=pick(page,seedPrompts[0].id);
    await expect.poll(()=>first.evaluate(el=>el.getBoundingClientRect().bottom)).toBeGreaterThan(16);
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await expect(page.locator('.host-pick').first()).toHaveId('deck-pick-'+last.id);
    await expect(pick(page,last.id)).toBeInViewport();
  } finally {await context.close();}
});

test('Undo keeps later field edits through a failed save and last-prompt removal points to Add',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const [a,b]=seedPrompts;
  const server=await stub(page,[a,b]);
  await remove(page,a);
  await expect(pick(page,b.id)).toBeFocused();
  await pick(page,b.id).click();
  const title=page.getByLabel('Card title',{exact:true});
  await title.fill('Edited while A was removed');
  server.setOffline(true);
  await page.getByRole('button',{name:'Save draft'}).click();
  await expect(page.getByRole('alert')).toContainText('reach the game');
  await expect(title).toHaveValue('Edited while A was removed');
  expect(server.saved().revision).toBe(5);
  await page.getByRole('button',{name:'Undo removal'}).click();
  await expect(title).toHaveValue('Edited while A was removed');
  await expect(page.getByRole('heading',{name:'Edited while A was removed'})).toBeFocused();
  await page.getByRole('button',{name:'Back to prompts'}).click();
  await expect(pick(page,b.id)).toBeFocused();
  await expect(page.locator('.host-pick').first()).toHaveId('deck-pick-'+a.id);
  server.setOffline(false);
  await remove(page,a);
  await page.getByRole('button',{name:'Save draft'}).click();
  await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Undo removal'})).toHaveCount(0);
  expect(server.saved().draft.map(p=>[p.id,p.title])).toEqual([[b.id,'Edited while A was removed']]);
  await remove(page,{...b,title:'Edited while A was removed'});
  const add=page.getByRole('button',{name:'Add prompt',exact:true});
  await expect(add).toBeFocused();
  await page.getByRole('button',{name:'Add at least one prompt to start a round.'}).click();
  await expect(add).toBeFocused();
  await add.click();
  await expect(title).toBeFocused();
  await expect(page.getByRole('button',{name:'Undo removal'})).toHaveCount(0);
});

test('validation opens the exact field in a long incomplete deck and exposes its row on return',async({page})=>{
  await page.setViewportSize({width:320,height:640});
  const deck=seedPrompts.map(p=>({...p,detail:''})), last=deck[24];
  await stub(page,deck);
  await page.getByRole('button',{name:'Review 25 deck issues'}).click();
  await page.getByRole('button',{name:/Detail to remember.*Edit prompt 25$/}).click();
  const input=page.getByLabel('Detail to remember');
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport();
  await expect(input).toHaveAttribute('aria-invalid','true');
  await input.fill('My answer label');
  await expect(input).not.toHaveAttribute('aria-invalid','true');
  await page.getByRole('button',{name:'Back to prompts'}).click();
  await expect(pick(page,last.id)).toBeFocused();
  await expect(pick(page,last.id)).toBeInViewport();
});

test('concurrent saved revisions preserve both additions when resolving conflicting moves',async({page,context,baseURL})=>{
  if (!baseURL || !['127.0.0.1','localhost','[::1]'].includes(new URL(baseURL).hostname)) throw Error('This rehearsal requires a local database.');
  const secret=process.env.E2E_HOST_SECRET;
  if (!secret) throw Error('Set a local organizer password before the rehearsal.');
  const headers={Origin:baseURL};
  expect((await page.request.post('/api/host/login',{headers,data:{secret}})).status()).toBe(200);
  async function read():Promise<HostState>{
    const response=await page.request.get('/api/host');
    expect(response.status()).toBe(200);
    return response.json();
  }
  async function put(draft:Prompt[],revision:number){
    expect((await page.request.put('/api/host/draft',{headers,data:{draft,revision}})).status()).toBe(200);
  }
  async function save(tab:Page,status:number){
    const response=tab.waitForResponse(r=>r.url().endsWith('/api/host/draft'));
    await tab.getByRole('button',{name:'Save draft',exact:true}).click();
    expect((await response).status()).toBe(status);
  }
  const original=await read(),[a,b,c]=seedPrompts;
  const other=await context.newPage();
  try{
    await put([a,b,c],original.revision);
    await Promise.all([page.goto('/host'),other.goto('/host')]);
    await move(page,c,1);
    await move(other,b,1);
    for (const [tab,title] of [[page,'Organizer A addition'],[other,'Organizer B addition']] as const){
      await tab.getByRole('button',{name:'Add prompt',exact:true}).click();
      await tab.getByLabel('Card title',{exact:true}).fill(title);
    }
    await save(page,200);
    await save(other,409);
    await expect(other.getByRole('heading',{name:'Review concurrent edits'})).toBeFocused();
    await other.getByRole('radio',{name:/Your draft/}).check();
    await other.getByRole('button',{name:'Combine drafts'}).click();
    await save(other,200);
    const saved=await read();
    expect(saved.draft.filter(p=>[a.id,b.id,c.id].includes(p.id)).map(p=>p.id)).toEqual([b.id,a.id,c.id]);
    expect(saved.draft.filter(p=>p.title.startsWith('Organizer ')).map(p=>p.title).sort()).toEqual(['Organizer A addition','Organizer B addition']);
    expect(new Set(saved.draft.map(p=>p.id)).size).toBe(5);
  }finally{
    await other.close();
    await put(original.draft,(await read()).revision);
  }
});
