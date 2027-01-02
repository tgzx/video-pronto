/**
 * Harness empírico F2.4 (temporário): roda no navegador real (Vite dev) e valida
 * o pipeline de exportação com input sintético gerado pelo próprio ffmpeg.wasm:
 *   1. carregamento do core ST 0.13 (jsdelivr esm);
 *   2. geração de synth.mp4 (lavfi color+sine → libx264/aac) — prova os codecs do core;
 *   3. ffprobe do synth (dimensões/codec/fps);
 *   4. EDL real via buildFiltergraph (2 segmentos, speed 1.5/1, fade, mute) → out.mp4;
 *   5. ffprobe do out (duração esperada 5s, h264/yuv420p/30fps, aac 44k stereo);
 *   6. ducking com sidechaincompress (trilha sobre o áudio principal);
 *   7. renderOverlays (texto/rect/círculo/imagem) → PNGs válidos com pixels;
 *   8. checagem da cadeia atempo em velocidades fora de 0.5–100.
 * Resultado em window.__F24_RESULT__ (JSON) para o runner Playwright.
 */
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { buildFiltergraph } from '../src/lib/filtergraph';
import { renderOverlays } from '../src/lib/overlay-canvas';
import type { Overlay } from '../src/types';

interface StepResult {
  name: string;
  ok: boolean;
  detail: unknown;
}

const results: StepResult[] = [];

function record(name: string, ok: boolean, detail: unknown): void {
  results.push({ name, ok, detail });
  const pre = document.querySelector('#result pre');
  if (pre) pre.textContent = JSON.stringify({ ok: results.every((r) => r.ok), results }, null, 2);
  console.log(`[f24] ${name}: ${ok ? 'OK' : 'FALHOU'}`);
}

async function blobUrl(url: string, mime: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} ao baixar ${url}`);
  const buf = await res.arrayBuffer();
  return URL.createObjectURL(new Blob([buf], { type: mime }));
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  pix_fmt?: string;
  sample_rate?: string;
  channels?: number;
}

async function probe(ff: FFmpeg, file: string): Promise<{ streams: ProbeStream[]; duration: number }> {
  await ff.ffprobe(
    [
      '-v', 'error',
      '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,pix_fmt,sample_rate,channels',
      '-show_entries', 'format=duration',
      '-of', 'json',
      file,
      '-o', 'p.json',
    ],
    30000,
  );
  const raw = await ff.readFile('p.json', 'utf8');
  const data = JSON.parse(String(raw)) as { streams?: ProbeStream[]; format?: { duration?: string } };
  return {
    streams: Array.isArray(data.streams) ? data.streams : [],
    duration: Number(data.format?.duration ?? NaN),
  };
}

async function main(): Promise<void> {
  // ---- 1. core ST ----
  let ff: FFmpeg;
  try {
    ff = new FFmpeg();
    const coreURL = await blobUrl('https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.13.0/dist/esm/ffmpeg-core.js', 'text/javascript');
    const wasmURL = await blobUrl('https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.13.0/dist/esm/ffmpeg-core.wasm', 'application/wasm');
    const loaded = await ff.load({ coreURL, wasmURL });
    record('load-core', loaded === true && ff.loaded, { loaded });
  } catch (err) {
    record('load-core', false, String(err));
    return;
  }

  // ---- 2. synth.mp4 via lavfi ----
  try {
    const code = await ff.exec([
      '-f', 'lavfi', '-i', 'color=c=0x2244aa:s=640x360:r=30:d=6',
      '-f', 'lavfi', '-i', 'sine=f=440:d=6',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-shortest', 'synth.mp4',
    ]);
    record('synth-source', code === 0, { code });
  } catch (err) {
    record('synth-source', false, String(err));
    return;
  }

  // ---- 3. probe synth ----
  let synth: { streams: ProbeStream[]; duration: number };
  try {
    synth = await probe(ff, 'synth.mp4');
    const v = synth.streams.find((s) => s.codec_type === 'video');
    const a = synth.streams.find((s) => s.codec_type === 'audio');
    const ok =
      v?.codec_name === 'h264' && v.width === 640 && v.height === 360 && v.r_frame_rate === '30/1' &&
      a?.codec_name === 'aac' && Math.abs(synth.duration - 6) < 0.2;
    record('probe-synth', ok, { streams: synth.streams, duration: synth.duration });
  } catch (err) {
    record('probe-synth', false, String(err));
    return;
  }

  // ---- 4. EDL real → out.mp4 ----
  const baseSegments = [
    { start: 0, end: 3, speed: 1.5, muted: false, fadeIn: 0.3, fadeOut: 0.3 },
    { start: 3, end: 6, speed: 1, muted: true, fadeIn: 0, fadeOut: 0 },
  ];
  const baseOpts = {
    width: 640,
    height: 360,
    fps: 30,
    segments: baseSegments,
    overlays: [],
    tracks: [],
    hasSourceAudio: true,
    totalDuration: 5,
  };
  try {
    const fg = buildFiltergraph(baseOpts);
    const code = await ff.exec(['-i', 'synth.mp4', ...fg.args, 'out.mp4']);
    record('render-edl', code === 0, { code, filtergraphChars: fg.args[1]?.length ?? 0 });
  } catch (err) {
    record('render-edl', false, String(err));
    return;
  }

  // ---- 5. probe out ----
  try {
    const out = await probe(ff, 'out.mp4');
    const v = out.streams.find((s) => s.codec_type === 'video');
    const a = out.streams.find((s) => s.codec_type === 'audio');
    const ok =
      Math.abs(out.duration - 5) < 0.3 &&
      v?.codec_name === 'h264' && v.pix_fmt === 'yuv420p' && v.width === 640 && v.height === 360 && v.r_frame_rate === '30/1' &&
      a?.codec_name === 'aac' && a.sample_rate === '44100' && a.channels === 2;
    record('probe-out', ok, { streams: out.streams, duration: out.duration });
  } catch (err) {
    record('probe-out', false, String(err));
  }

  // ---- 6. ducking (sidechaincompress) ----
  try {
    const fg = buildFiltergraph({
      ...baseOpts,
      tracks: [{ file: '', enter: 0, exit: null, offset: 0, volume: 0.5, ducking: true }],
    });
    const graph = fg.args[1] ?? '';
    console.log('[f24] duck graph:', graph);
    const code = await ff.exec(['-i', 'synth.mp4', '-i', 'synth.mp4', ...fg.args, 'duck.mp4']);
    let duration = NaN;
    let streamDurations: unknown = null;
    if (code === 0) {
      const d = await probe(ff, 'duck.mp4');
      duration = d.duration;
      await ff.ffprobe(
        ['-v', 'error', '-show_entries', 'stream=codec_type,duration,nb_frames', '-of', 'json', 'duck.mp4', '-o', 'pd.json'],
        30000,
      );
      streamDurations = JSON.parse(String(await ff.readFile('pd.json', 'utf8')));
    }
    record('ducking-sidechain', code === 0 && Math.abs(duration - 5) < 0.3, { code, duration, streamDurations, graph });
  } catch (err) {
    record('ducking-sidechain', false, String(err));
  }

  // ---- 7. renderOverlays ----
  try {
    const imgCanvas = document.createElement('canvas');
    imgCanvas.width = 8;
    imgCanvas.height = 8;
    const ictx = imgCanvas.getContext('2d');
    if (!ictx) throw new Error('sem ctx');
    ictx.fillStyle = '#ff0000';
    ictx.fillRect(0, 0, 8, 8);

    const overlays: Overlay[] = [
      { kind: 'text', id: 't1', x: 0.5, y: 0.3, opacity: 0.9, enter: 0, exit: null, text: 'Olá, mundo!\nLinha 2', w: 0.6, color: '#ffffff', fontSize: 48, font: 'system-ui', align: 'center' },
      { kind: 'shape', id: 's1', x: 0.2, y: 0.8, opacity: 1, enter: 0, exit: null, shape: 'rect', color: '#d6ff62', w: 0.3, h: 0.2 },
      { kind: 'shape', id: 's2', x: 0.5, y: 0.8, opacity: 0.5, enter: 1, exit: 3, shape: 'circle', color: '#ff6600', w: 0.3, h: 0.2 },
      { kind: 'image', id: 'i1', x: 0.8, y: 0.2, opacity: 1, enter: 0, exit: null, src: imgCanvas.toDataURL('image/png'), w: 0.1, h: 0.1 },
    ];
    const rendered = await renderOverlays(overlays, 640, 360);
    const details: Array<Record<string, unknown>> = [];
    let ok = rendered.length === 4;
    for (const r of rendered) {
      const bmp = await createImageBitmap(r.blob);
      // amostra de pixels não transparentes
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const cx = c.getContext('2d');
      let visible = 0;
      if (cx) {
        cx.drawImage(bmp, 0, 0);
        const data = cx.getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 0) visible += 1;
      }
      details.push({ type: r.blob.type, size: r.blob.size, w: bmp.width, h: bmp.height, x: r.x, y: r.y, visiblePixels: visible });
      if (r.blob.type !== 'image/png' || r.blob.size < 50 || visible < 50) ok = false;
    }
    record('overlays-png', ok, details);
  } catch (err) {
    record('overlays-png', false, String(err));
  }

  // ---- 8. atempo chain ----
  try {
    const fg = buildFiltergraph({ ...baseOpts, segments: [{ start: 0, end: 1, speed: 0.25, muted: false, fadeIn: 0, fadeOut: 0 }] });
    const graph = fg.args[1] ?? '';
    const ok = graph.includes('atempo=0.5,atempo=0.5');
    record('atempo-chain', ok, { snippet: graph.slice(0, 200) });
  } catch (err) {
    record('atempo-chain', false, String(err));
  }

  const ok = results.every((r) => r.ok);
  (window as unknown as Record<string, unknown>).__F24_RESULT__ = { ok, results };
  const pre = document.querySelector('#result pre');
  if (pre) pre.textContent = JSON.stringify({ ok, results }, null, 2);
}

void main().catch((err) => {
  (window as unknown as Record<string, unknown>).__F24_RESULT__ = { ok: false, fatal: String(err) };
});