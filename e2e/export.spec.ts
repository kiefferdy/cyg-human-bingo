import { expect, test } from '@playwright/test'
import type { Album, Memory } from '../src/player/device'
import { seedPrompts, type Round } from '../shared/domain'

test.use({timezoneId:'America/Los_Angeles'})

const cases = [
  {count:0, pages:[0]}, {count:1, pages:[1]}, {count:25, pages:[25]},
  {count:26, pages:[25,1]}, {count:51, pages:[25,25,1]},
  {count:25, pages:[5,5,5,5,5], failedPage:1},
  {count:51, pages:[25,5,5,5,5,5,1], failedPage:2},
]

for (const {count, pages, failedPage} of cases) {
  test('exports '+count+' conversations and photos in order'+(failedPage ? ' when page '+failedPage+' exceeds device capacity' : ''), async ({page}) => {
    await page.clock.setFixedTime(new Date('2027-01-11T23:00:00Z'))
    await page.goto('/')
    const result = await page.evaluate(async ({count,failedPage}) => {
      // Import the same module Vite serves to the mobile client.
      const mediaUrl = new URL('/src/player/media.ts',location.href).href
      const {makeImages} = await import(mediaUrl) as typeof import('../src/player/media')
      // A legacy album without a round start uses its saved timestamp.
      const when = Date.parse('2026-12-07T17:00:00Z')
      const startsAt = count === 1 ? null : Date.parse('2026-12-02T16:05:00Z')
      const album: Album = {key:'album',playerId:'guest',nickname:'Ada',when,round:{
        id:'round',phase:'ended',startsAt,endsAt:(startsAt ?? when) + 900000,prizes:3,
        prompts:Array.from({length:count},(_,i)=>({id:'p'+i,kind:'action',title:'Activity',instruction:'Exchange a greeting.',detail:'Greeting '+i,example:'Hello'}))
      }}
      const rows: Memory[] = []
      for (let i=0;i<count;i++) {
        const photo = document.createElement('canvas')
        photo.width = 80; photo.height = 40
        const ctx = photo.getContext('2d')!
        // The two halves stand in for two faces. Every saved entry gets its own pair.
        ctx.fillStyle = 'rgb(7,'+(34+i*4)+',239)'
        ctx.fillRect(0,0,40,40)
        ctx.fillStyle = 'rgb(239,'+(34+i*4)+',7)'
        ctx.fillRect(40,0,40,40)
        const blob = await new Promise<Blob>((ok,fail)=>photo.toBlob(b=>b?ok(b):fail(new Error('Could not create test photo')),'image/png'))
        rows.push({key:'m'+i,album:album.key,promptId:'p'+i,partner:'Friend '+i,answer:'Answer '+i,photo:blob,when:i,status:'accepted'})
      }
      // Capture each page's drawn text together with the PNG that actually encoded.
      const textByCanvas = new WeakMap<HTMLCanvasElement,string[]>()
      const textByImage = new Map<Blob,string[]>()
      const nativeFillText = CanvasRenderingContext2D.prototype.fillText
      CanvasRenderingContext2D.prototype.fillText = function (...args) {
        const text = textByCanvas.get(this.canvas) || []
        text.push(args[0])
        textByCanvas.set(this.canvas,text)
        nativeFillText.apply(this,args)
      }
      const nativeEncode = HTMLCanvasElement.prototype.toBlob
      let attempts = 0
      HTMLCanvasElement.prototype.toBlob = function(callback, type, quality) {
        if (++attempts === failedPage) { callback(null); return }
        nativeEncode.call(this, blob => {
          if (blob) textByImage.set(blob,textByCanvas.get(this) || [])
          callback(blob)
        }, type, quality)
      }
      const files = await makeImages(album,rows)
      const sizes: number[][] = []
      const found: number[][] = []
      for (const file of files) {
        const image = await createImageBitmap(file)
        sizes.push([image.width,image.height])
        const c=document.createElement('canvas')
        c.width=image.width; c.height=image.height
        const ctx=c.getContext('2d',{willReadFrequently:true})!
        ctx.drawImage(image,0,0)
        image.close()
        // Both edges of every photo must survive, on the same row in the exported image.
        const left=ctx.getImageData(120,0,1,c.height).data
        const right=ctx.getImageData(365,0,1,c.height).data
        const markers: number[] = []
        let lastMarker: number | null = null
        for(let y=0;y<c.height;y++){
          const j=4*y
          if(left[j]===7 && left[j+2]===239 && right[j]===239 && right[j+2]===7 && left[j+1]===right[j+1]){
            const marker = (left[j+1]-34)/4
            if (Number.isInteger(marker) && marker >= 0 && marker < count) {
              if (marker !== lastMarker) markers.push(marker)
              lastMarker=marker
              continue
            }
          }
          // Reset between photo frames. Ignore blended or privacy-adjusted pixels within a frame.
          if (left[j]>200 && left[j+1]>200 && left[j+2]>200) lastMarker=null
        }
        found.push(markers)
        c.width=c.height=1
      }
      return {sizes,types:files.map(f=>f.type),found,text:files.map(blob=>textByImage.get(blob) || [])}
    },{count,failedPage})
    expect(result.sizes).toHaveLength(pages.length)
    expect(result.sizes.every(([w,h])=>w===1080 && h>=1350)).toBe(true)
    expect(result.types.every(type=>type==='image/png')).toBe(true)
    let offset = 0
    for (const [i,size] of pages.entries()) {
      const ids = Array.from({length:size},(_,j)=>offset+j)
      expect(result.found[i]).toEqual(ids)
      for (const field of ['Friend','Greeting','Answer']) {
        expect(result.text[i].filter(s=>s.startsWith(field+' '))).toEqual(ids.map(id=>field+' '+id))
      }
      expect(result.text[i].filter(s=>s.startsWith('Page '))).toEqual(pages.length > 1 ? ['Page '+(i+1)] : [])
      expect(result.text[i]).toContain(count === 1 ? 'Dec 8, 2026' : 'Dec 3, 2026')
      offset+=size
    }
  })
}

test('the gallery identifies an unreadable photo and downloads every numbered page after it is removed',async ({page})=>{
  const now = Date.now()
  const prompts = [...seedPrompts,{...seedPrompts[0],id:'extra',title:'Meet another friend'}]
  const round: Round = {id:'gallery',phase:'ended',startsAt:now-900000,endsAt:now,prizes:3,prompts}
  const player = {id:'guest',nickname:'Ada'}
  await page.route('**/api/game',route=>route.fulfill({json:{round,player,claimed:[],serverNow:now}}))
  await page.goto('/')
  await page.getByRole('button',{name:'Check for start'}).waitFor()
  await page.evaluate(async ({round,player})=>{
    const storageUrl = new URL('/src/player/device.ts',location.href).href
    const {albumKey,newMemory,writeDevice} = await import(storageUrl) as typeof import('../src/player/device')
    const album = albumKey(round.id,player.id)
    for (const [i,prompt] of round.prompts.entries()) {
      const memory: Memory = {
        ...newMemory(album,prompt),when:i,status:'local',partner:'Friend '+(i+1),answer:'Mabuhay!',
        photo:i===25 ? new Blob(['invalid photo'],{type:'image/jpeg'}) : null,
      }
      await writeDevice('memories',memory)
    }
  },{round,player})
  await page.reload()
  await page.getByRole('button',{name:'My keepsake'}).click()
  const generate = page.getByRole('button',{name:'Create keepsake image'})
  await generate.click()
  await expect(page.getByRole('alert')).toContainText('could not read the photo for Friend 26')
  await expect(page.getByRole('link',{name:/Download/})).toHaveCount(0)
  const last = page.locator('.pl-memory').last()
  await last.getByRole('button',{name:'Edit photo'}).click()
  await last.getByRole('button',{name:'Remove photo'}).click()
  await generate.click()
  for (const i of [1,2]) {
    const link = page.getByRole('link',{name:'Download page '+i})
    await expect(link).toHaveAttribute('download','light-up-bingo-'+i+'.png')
    const downloaded = page.waitForEvent('download')
    await link.click()
    expect((await downloaded).suggestedFilename()).toBe('light-up-bingo-'+i+'.png')
  }
})
