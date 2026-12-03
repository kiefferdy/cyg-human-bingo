import { expect, test } from '@playwright/test'
import type { Album, Memory } from '../src/player/device'

for (const amount of [0, 1, 25]) {
  test('exports a readable keepsake PNG with '+amount+' '+(amount === 1 ? 'photo' : 'photos'), async ({page}) => {
    await page.goto('/')
    const result = await page.evaluate(async count => {
      // Import the same module Vite serves to the mobile client.
      const mediaUrl = new URL('/src/player/media.ts',location.href).href
      const {makeImages} = await import(mediaUrl) as typeof import('../src/player/media')
      const album: Album = {key:'album',playerId:'guest',nickname:'Ada',when:0,round:{
        id:'round',phase:'ended',startsAt:0,endsAt:1000,prizes:3,
        prompts:Array.from({length:count},(_,i)=>({id:'p'+i,kind:'action',title:'Activity',instruction:'Exchange a greeting.',detail:'Greeting',example:'Hello'}))
      }}
      const rows: Memory[] = []
      for (let i=0;i<count;i++) {
        const photo = document.createElement('canvas')
        photo.width = 80; photo.height = 40
        const ctx = photo.getContext('2d')!
        // The two halves stand in for two faces. Every saved entry gets its own pair.
        ctx.fillStyle = 'rgb(7,'+(34+i*6)+',239)'
        ctx.fillRect(0,0,40,40)
        ctx.fillStyle = 'rgb(239,'+(34+i*6)+',7)'
        ctx.fillRect(40,0,40,40)
        const blob = await new Promise<Blob>((ok,fail)=>photo.toBlob(b=>b?ok(b):fail(new Error('Could not create test photo')),'image/png'))
        rows.push({key:'m'+i,album:album.key,promptId:'p'+i,partner:'Friend '+(i+1),answer:'Kumusta?',photo:blob,when:i,status:'accepted'})
      }
      const files = await makeImages(album,rows)
      const sizes: number[][] = []
      const found = new Set<number>()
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
        for(let y=0;y<c.height;y++){
          const j=4*y
          if(left[j]===7 && left[j+2]===239 && right[j]===239 && right[j+2]===7 && left[j+1]===right[j+1]){
            const marker = (left[j+1]-34)/6
            // Scaling the frame can blend edge pixels. Only count the actual fixture palette.
            if (Number.isInteger(marker) && marker >= 0 && marker < count) found.add(marker)
          }
        }
        c.width=c.height=1
      }
      return {sizes,types:files.map(f=>f.type),found:[...found].sort((a,b)=>a-b)}
    },amount)
    expect(result.sizes.length).toBeGreaterThan(0)
    expect(result.sizes.every(([w,h])=>w===1080 && h>=1350)).toBe(true)
    expect(result.types.every(type=>type==='image/png')).toBe(true)
    expect(result.found).toEqual(Array.from({length:amount},(_,i)=>i))
  })
}
