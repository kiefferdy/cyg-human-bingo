import { drawKeepsake, type PrintEntry } from './draw';
import type { Album, Memory } from './device';
import { manilaDate } from '../manilaDate';

function imageAt(url: string, errorMessage = 'Your phone could not read that photo. Try another image.'): Promise<HTMLImageElement> {
  return new Promise((resolve,reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(errorMessage));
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
  const roundDate = manilaDate(album.round.startsAt ?? album.when, 'keepsake');
  const prompts = new Map(album.round.prompts.map(prompt => [prompt.id,prompt]));
  const artwork = await parol();
  async function render(rows: Memory[], pageNumber?: number) {
    const urls: string[] = [];
    const entries: PrintEntry[] = [];
    const canvas = document.createElement('canvas');
    try {
      for (const row of rows) {
        const entry: PrintEntry = {name:row.partner, note:row.answer, label:prompts.get(row.promptId)?.detail || ''};
        if (row.photo) {
          const url = URL.createObjectURL(row.photo);
          urls.push(url);
          entry.image = await imageAt(url,'Your phone could not read the photo for '+row.partner+'. Replace or remove that photo and try again.');
        }
        entries.push(entry);
      }
      drawKeepsake(canvas,entries,roundDate,artwork,pageNumber);
      return await toBlob(canvas,'image/png');
    } finally {
      for (const url of urls) URL.revokeObjectURL(url);
      canvas.width = canvas.height = 1;
    }
  }
  if (!memories.length) return [await render([])];
  const pageSize = 25;
  const smallerPageSize = 5;
  const pages: Blob[] = [];
  for (let start=0;start<memories.length;start+=pageSize) {
    const rows = memories.slice(start,start+pageSize);
    try {
      pages.push(await render(rows,memories.length > pageSize ? pages.length+1 : undefined));
    } catch (error) {
      if (rows.length <= smallerPageSize) throw error;
      for (let i=0;i<rows.length;i+=smallerPageSize) {
        pages.push(await render(rows.slice(i,i+smallerPageSize),pages.length+1));
      }
    }
  }
  return pages;
}
