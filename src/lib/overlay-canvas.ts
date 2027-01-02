/**
 * Renderiza overlays do remix como PNGs transparentes em pixels de saída, reproduzindo a
 * aparência do preview (OverlaysLayer): texto com quebra/align/sombra, imagem com contain
 * e formas preenchidas (rect com raio / círculo). Usado pela renderização ffmpeg.wasm e
 * enviado como PNG pela ponte local (Rota B) — fonte única de fidelidade visual.
 */
import type { Overlay } from '../types';

export interface RenderedOverlay {
  /** centro em pixels de saída */
  x: number;
  y: number;
  width: number;
  height: number;
  enter: number;
  exit: number | null;
  blob: Blob;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Falha ao gerar PNG do overlay.'));
    }, 'image/png');
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Não foi possível carregar a imagem do overlay.'));
    img.src = src;
  });
}

interface TextLayout {
  lines: string[];
}

function layoutText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): TextLayout {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(' ');
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (current && ctx.measureText(candidate).width > maxWidth) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    lines.push(current);
  }
  return { lines };
}

async function renderTextOverlay(o: Extract<Overlay, { kind: 'text' }>, W: number, H: number): Promise<RenderedOverlay> {
  const scale = W / 1080; // fontSize foi desenhado para um palco de 1080px de largura
  const fontSize = Math.max(1, o.fontSize * scale);
  const boxW = Math.max(1, Math.round(o.w * W));
  const pad = Math.ceil(fontSize * 0.2) + 6;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas indisponível para renderizar texto.');
  const font = `${fontSize}px ${o.font}`;
  ctx.font = font;
  const { lines } = layoutText(ctx, o.text, boxW - pad * 2);
  const lineHeight = fontSize * 1.2;
  const height = Math.max(1, Math.ceil(lines.length * lineHeight + pad * 2));
  canvas.width = boxW;
  canvas.height = height;

  ctx.font = font; // canvas redimensiona e reseta o contexto
  ctx.textBaseline = 'top';
  ctx.globalAlpha = Math.max(0, Math.min(1, o.opacity));
  ctx.shadowColor = 'rgba(0,0,0,0.8)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = o.color;
  ctx.textAlign = o.align;
  const textX = o.align === 'left' ? pad : o.align === 'right' ? boxW - pad : boxW / 2;
  lines.forEach((line, i) => {
    ctx.fillText(line, textX, pad + i * lineHeight);
  });

  return { x: o.x * W, y: o.y * H, width: boxW, height, enter: o.enter, exit: o.exit, blob: await canvasToBlob(canvas) };
}

async function renderImageOverlay(o: Extract<Overlay, { kind: 'image' }>, W: number, H: number): Promise<RenderedOverlay> {
  const width = Math.max(1, Math.round(o.w * W));
  const height = Math.max(1, Math.round(o.h * H));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas indisponível para renderizar imagem.');
  ctx.globalAlpha = Math.max(0, Math.min(1, o.opacity));
  if (o.src) {
    const img = await loadImage(o.src);
    // objectFit: contain
    const s = Math.min(width / img.naturalWidth, height / img.naturalHeight);
    const dw = img.naturalWidth * s;
    const dh = img.naturalHeight * s;
    ctx.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh);
  }
  return { x: o.x * W, y: o.y * H, width, height, enter: o.enter, exit: o.exit, blob: await canvasToBlob(canvas) };
}

async function renderShapeOverlay(o: Extract<Overlay, { kind: 'shape' }>, W: number, H: number): Promise<RenderedOverlay> {
  const width = Math.max(1, Math.round(o.w * W));
  const height = Math.max(1, Math.round(o.h * H));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas indisponível para renderizar forma.');
  ctx.globalAlpha = Math.max(0, Math.min(1, o.opacity));
  ctx.fillStyle = o.color;
  ctx.beginPath();
  if (o.shape === 'circle') {
    ctx.ellipse(width / 2, height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
  } else if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(0, 0, width, height, Math.max(1, 8 * (W / 1080)));
  } else {
    ctx.rect(0, 0, width, height);
  }
  ctx.fill();
  return { x: o.x * W, y: o.y * H, width, height, enter: o.enter, exit: o.exit, blob: await canvasToBlob(canvas) };
}

/** Renderiza todos os overlays visíveis do projeto em pixels de saída (W×H). */
export async function renderOverlays(overlays: Overlay[], W: number, H: number): Promise<RenderedOverlay[]> {
  const out: RenderedOverlay[] = [];
  for (const o of overlays) {
    if (o.kind === 'text') out.push(await renderTextOverlay(o, W, H));
    else if (o.kind === 'image') out.push(await renderImageOverlay(o, W, H));
    else out.push(await renderShapeOverlay(o, W, H));
  }
  return out;
}