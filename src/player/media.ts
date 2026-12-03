import { drawKeepsake, type PrintEntry } from './draw';
import type { Album, Memory } from './device';

function imageAt(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve,reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Your phone could not read that photo. Try another image.'));
    image.src = url;
  });
}
let artwork: Promise<HTMLImageElement | null> | undefined;
function parol() {
  if (!artwork) {
    artwork = new Promise(resolve => {
      const timer = window.setTimeout(() => resolve(null),1800);
      imageAt('/parol.webp').then(resolve,() => resolve(null)).finally(()=>clearTimeout(timer));
    });
  }
  return artwork;
}
function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve,reject) => canvas.toBlob(
    blob => blob && blob.size ? resolve(blob) : reject(new Error('The image could not be saved at this size.')),
    type, quality
  ));
}
export async function reducePhoto(file: File) {
  const url = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    const photo = await imageAt(url);
    const ratio = Math.min(1,640 / Math.max(photo.naturalWidth,photo.naturalHeight));
    canvas.width = Math.max(1,Math.round(photo.naturalWidth * ratio));
    canvas.height = Math.max(1,Math.round(photo.naturalHeight * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Your phone could not prepare that photo.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(photo,0,0,canvas.width,canvas.height);
    return await toBlob(canvas,'image/jpeg',.83);
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 1;
  }
}
export async function makeImages(album: Album, memories: Memory[]): Promise<Blob[]> {
  const prompts = new Map(album.round.prompts.map(prompt => [prompt.id,prompt]));
  const artwork = await parol();
  async function render(rows: Memory[]) {
    const urls: string[] = [];
    const entries: PrintEntry[] = [];
    const canvas = document.createElement('canvas');
    try {
      for (const row of rows) {
        const entry: PrintEntry = {name:row.partner, note:row.answer, label:prompts.get(row.promptId)?.detail || ''};
        if (row.photo) {
          const url = URL.createObjectURL(row.photo);
          urls.push(url);
          try { entry.image = await imageAt(url); } catch { /* An unreadable photo still leaves a complete text memory. */ }
        }
        entries.push(entry);
      }
      drawKeepsake(canvas,entries,artwork);
      return await toBlob(canvas,'image/png');
    } finally {
      for (const url of urls) URL.revokeObjectURL(url);
      canvas.width = canvas.height = 1;
    }
  }
  try { return [await render(memories)]; }
  catch (error) {
    if (memories.length <= 5) throw error;
    const pages: Blob[] = [];
    for (let i=0;i<memories.length;i+=5) pages.push(await render(memories.slice(i,i+5)));
    return pages;
  }
}
