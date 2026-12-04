export type PrintEntry = {name: string, note: string, label: string, image?: HTMLImageElement};
export function drawKeepsake(canvas: HTMLCanvasElement, entries: PrintEntry[], roundDate: string, artwork: HTMLImageElement | null, pageNumber?: number) {
  const width = 1080;
  const heroHeight = 488;
  const firstRow = 588;
  const pad = 68;
  const nameX = 102;
  const noteX = 440;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The image could not be prepared.");
  const measure = context;
  const fallback = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Arial Unicode MS", "PingFang SC", "Noto Sans CJK SC"';
  const serif = 'Georgia, "Times New Roman", ' + fallback + ', serif';
  const sans = 'Arial, "Helvetica Neue", ' + fallback + ', sans-serif';
  const nameFont = 'italic 47px ' + serif;
  const noteFont = '34px ' + sans;
  const promptFont = '27px ' + sans;
  const clean = (value: string | undefined) => typeof value === "string" ? value.trim().replace(/\s+/gu, " ") : "";
  const Segmenter = (Intl as unknown as {Segmenter?: new (locale: undefined, options: {granularity: string}) => {segment: (value: string) => Iterable<{segment: string}>}}).Segmenter;
  const segmenter = Segmenter ? new Segmenter(undefined, {granularity: "grapheme"}) : null;
  function chars(text: string): string[] {
    return segmenter ? Array.from(segmenter.segment(text), part => part.segment) : Array.from(text);
  }
  function wrap(text: string, font: string, maxWidth: number, maxLines: number) {
    measure.font = font;
    const lines = [];
    let line = "";
    for (const word of text.split(" ")) {
      const joined = line ? line + " " + word : word;
      if (measure.measureText(joined).width <= maxWidth) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const char of chars(word)) {
        if (line && measure.measureText(line + char).width > maxWidth) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    if (line) lines.push(line);
    if (lines.length > maxLines) {
      lines.length = maxLines;
      const last = chars(lines[maxLines - 1]);
      while (last.length && measure.measureText(last.join("") + "…").width > maxWidth) last.pop();
      lines[maxLines - 1] = last.join("") + "…";
    }
    return lines;
  }
  const rows = entries.map(entry => {
    const name = wrap(clean(entry?.name) || "A new friend", nameFont, noteX - nameX - 35, 5);
    const answer = clean(entry?.note);
    const label = clean(entry?.label);
    const noteWidth = width - noteX - pad;
    const note = wrap(answer || label || "We met at CYG.", noteFont, noteWidth, 8);
    const prompt = answer && label && answer !== label ? wrap(label, promptFont, noteWidth, 4) : [];
    const noteHeight = (prompt.length ? prompt.length * 34 + 8 : 0) + note.length * 43;
    const image = entry?.image;
    const sourceWidth = image?.naturalWidth || 0;
    const sourceHeight = image?.naturalHeight || 0;
    let photo = null;
    if (image && sourceWidth > 0 && sourceHeight > 0) {
      const scale = Math.min(288 / sourceWidth, 180 / sourceHeight);
      photo = {image, width: sourceWidth * scale, height: sourceHeight * scale};
    }
    const nameHeight = name.length * 52 + (photo ? photo.height + 16 : 0);
    return {name, note, prompt, photo, noteHeight, nameHeight, height: Math.max(115, 36 + Math.max(nameHeight, noteHeight))};
  });
  const contentHeight = rows.reduce((sum, row) => sum + row.height, 0);
  const height = Math.max(1350, firstRow + contentHeight + 154);
  canvas.width = width;
  canvas.height = height;
  const drawing = canvas.getContext("2d");
  if (!drawing) throw new Error("The image is too large for this device.");
  const ctx = drawing;
  const ink = "#193330";
  const paper = "#faf3e4";
  const muted = "#49605a";
  const gold = "#edae51";
  function line(x1: number, y1: number, x2: number, y2: number, color: string, thickness: number) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = thickness;
    ctx.stroke();
  }
  function write(text: string, x: number, y: number, font: string, color: string) {
    ctx.fillStyle = color;
    ctx.font = font;
    ctx.fillText(text, x, y);
  }
  function spaced(text: string, x: number, y: number, font: string, color: string, spacing: number) {
    ctx.fillStyle = color;
    ctx.font = font;
    for (const c of text) {
      ctx.fillText(c, x, y);
      x += ctx.measureText(c).width + spacing;
    }
  }
  function sparkle(x: number, y: number, size: number, color: string) {
    ctx.beginPath();
    ctx.moveTo(x, y - size);
    ctx.quadraticCurveTo(x + size * .1, y - size * .12, x + size * .66, y);
    ctx.quadraticCurveTo(x + size * .1, y + size * .12, x, y + size);
    ctx.quadraticCurveTo(x - size * .1, y + size * .12, x - size * .66, y);
    ctx.quadraticCurveTo(x - size * .1, y - size * .12, x, y - size);
    ctx.fillStyle = color;
    ctx.fill();
  }
  // Each triangle is an individual fold of the paper lantern.
  function lantern(cx: number, cy: number, r: number) {
    const corners = Array.from({length:10}, (_, i): [number, number] => {
      const angle = i * Math.PI / 5 - Math.PI / 2;
      const length = i % 2 ? r * .43 : r;
      return [cx + Math.cos(angle) * length, cy + Math.sin(angle) * length];
    });
    const folds = ["#fbd58a","#dc8930","#ffda72","#e8a044","#fff0ac","#d18a3d","#ffd16c","#eda63e","#f8c56e","#ffe8ac"];
    for (let i=0; i<10; i++) {
      const point = corners[i];
      const next = corners[(i+1) % 10];
      ctx.beginPath();
      ctx.moveTo(cx,cy);
      ctx.lineTo(...point);
      ctx.lineTo(...next);
      ctx.closePath();
      ctx.fillStyle = folds[i];
      ctx.fill();
      ctx.strokeStyle = folds[i];
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    for (const idx of [4, 6]) {
      const [x, y] = corners[idx];
      const side = idx === 4 ? 1 : -1;
      line(x, y, x + 3 * side, y + 14, "#ffdd99", 1.9);
      for (let i=-2; i<=2; i++) {
        ctx.beginPath();
        ctx.moveTo(x + side * 3, y + 12);
        ctx.bezierCurveTo(x + side * 5 + i * 2, y + 27, x + side * 10 + i * 5, y + 51, x + side * 2 + i * 6, y + 63 - Math.abs(i) * 3);
        ctx.strokeStyle = i % 2 ? "#f2bd71" : "#d69258";
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }
    }
  }
  ctx.fillStyle = paper;
  ctx.fillRect(0,0,width,height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0,0,width,heroHeight);
  ctx.clip();
  const bg = ctx.createLinearGradient(0,0,width,heroHeight);
  bg.addColorStop(0,"#092c2c"); bg.addColorStop(.56,"#113735"); bg.addColorStop(1,"#173331");
  ctx.fillStyle = bg;
  ctx.fillRect(0,0,width,heroHeight);
  const glow = ctx.createRadialGradient(870,210,4,870,210,290);
  glow.addColorStop(0,"rgba(255,179,67,0.34)"); glow.addColorStop(.52,"rgba(255,179,67,0.10)"); glow.addColorStop(1,"rgba(255,179,67,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(540,0,540,heroHeight);
  const sky = [[598,56,6],[735,62,10],[666,138,4],[967,69,5],[1006,145,8],[681,292,7],[742,378,10],[975,357,5],[1018,411,7],[697,427,4],[585,395,5],[915,415,4],[1028,264,4]];
  sky.forEach(([x,y,size]) => sparkle(x,y,size,"#ddb77d"));
  if (artwork?.naturalWidth && artwork.naturalHeight) {
    const scale = Math.min(295 / artwork.naturalWidth, 400 / artwork.naturalHeight);
    const artWidth = artwork.naturalWidth * scale;
    ctx.drawImage(artwork,869 - artWidth / 2,0,artWidth,artwork.naturalHeight * scale);
  } else {
    line(869,0,869,83,"#d7bf92",1.5);
    lantern(869,219,136);
  }
  sparkle(pad + 10,72,17,"#eed09a");
  spaced("CYG FELLOWSHIP",pad + 36,80,"600 22px " + sans,"#e9d8b4",2.4);
  write("People who",pad,224,"97px " + serif,"#fff6e2");
  write("lit up my night",pad,337,"italic 95px " + serif,"#fbd28a");
  line(pad,402,pad + 47,402,"#d6a961",2);
  spaced("LIGHT UP BINGO",pad + 63,411,"600 23px " + sans,"#f3e8d1",2.15);
  ctx.restore();
  ctx.fillStyle = gold;
  ctx.fillRect(0,heroHeight,width,5);

  spaced("WHO I MET",nameX,554,"600 22px " + sans,muted,1.7);
  spaced("WHAT I’LL REMEMBER",noteX,554,"600 22px " + sans,muted,1.7);
  line(pad,firstRow-13,width-pad,firstRow-13,"#9eaa98",1.5);
  const footerTop = height - 118;
  const remaining = Math.max(0,footerTop-35-firstRow-contentHeight);
  const extra = rows.length ? Math.min(20,remaining / rows.length) : 0;
  let top = firstRow;
  for (const row of rows) {
    const blockHeight = row.height + extra;
    const nameTop = top + (blockHeight - row.nameHeight) / 2 - 4;
    const nameY = nameTop + 40;
    const noteTop = top + (blockHeight - row.noteHeight) / 2 - 4;
    const noteY = noteTop + (row.prompt.length ? row.prompt.length * 34 + 8 : 0) + 32;
    sparkle(pad + 8, nameY - 13, 10, "#987237");
    row.name.forEach((text, i) => write(text,nameX,nameY + i * 52,nameFont,ink));
    if (row.photo) {
      const photoY = nameTop + row.name.length * 52 + 13;
      const {image, width: photoWidth, height: photoHeight} = row.photo;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(nameX - 3,photoY - 3,photoWidth + 6,photoHeight + 6);
      ctx.drawImage(image,nameX,photoY,photoWidth,photoHeight);
    }
    row.prompt.forEach((text, i) => write(text,noteX,noteTop + 26 + i * 34,promptFont,muted));
    row.note.forEach((text, i) => write(text,noteX,noteY + i * 43,noteFont,ink));
    top += blockHeight;
    line(pad,top-4,width-pad,top-4,"#ced0bb",1.5);
  }
  if (!rows.length) write("Your conversations go here.",nameX,698,"italic 41px " + serif,muted);
  line(pad,footerTop,width-pad,footerTop,"#9eaa98",1.5);
  write(roundDate,pad,footerTop + 66,"italic 34px " + serif,ink);
  ctx.font = "27px " + sans;
  if (pageNumber) {
    const pageLabel = "Page " + pageNumber;
    write(pageLabel,(width-ctx.measureText(pageLabel).width)/2,footerTop + 63,ctx.font,muted);
  }
  const venue = "Makati Gospel Church";
  write(venue,width-pad-ctx.measureText(venue).width,footerTop + 63,ctx.font,ink);
  return canvas;
}
