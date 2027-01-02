/**
 * Ponte local (Rota B) do video-pronto.
 *
 * Executar:  node server/bridge.ts   (Node >= 23.6 — type stripping nativo, zero deps npm)
 * Pré-requisitos no PATH: ffmpeg, ffprobe e yt-dlp (ou defina FFMPEG_BIN/FFPROBE_BIN/YTDLP_BIN).
 *
 * Contrato (idêntico ao plano 03_PLANO_FASE2.md):
 *   GET    /health            — versões ffmpeg/yt-dlp do PATH + status
 *   POST   /render            — {url, edl, options} → 202 {jobId} (X-Bridge-Token opcional via BRIDGE_TOKEN)
 *   GET    /jobs/:id/events   — SSE: estado/progresso/conclusão/erro
 *   GET    /files/:id.mp4     — download do resultado
 *   DELETE /jobs/:id          — cancela/remove (cache 24h, sweep on-start + timer)
 *   CORS: https://tgzx.github.io + http://localhost:* / 127.0.0.1:* + preflight com
 *   Access-Control-Allow-Private-Network: true; bind 127.0.0.1:8787.
 *
 * O filtro é o MESMO buildFiltergraph do frontend (fonte única wasm/ponte). Overlays chegam
 * como PNG base64 (renderizados no canvas do cliente) — o servidor não tem DOM.
 */
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { buildFiltergraph } from '../src/lib/filtergraph.ts';
import type { FgSegment, FgOverlay, FgTrack } from '../src/lib/filtergraph.ts';

// ---------------------------------------------------------------- config

const HOST = '127.0.0.1';
const PORT = Number(process.env.BRIDGE_PORT ?? 8787);
const TOKEN = process.env.BRIDGE_TOKEN ?? '';
const FFMPEG_BIN = process.env.FFMPEG_BIN ?? 'ffmpeg';
const YTDLP_BIN = process.env.YTDLP_BIN ?? 'yt-dlp';
const IS_WIN = process.platform === 'win32';

function siblingBin(base: string, name: string): string {
  const dir = path.dirname(base);
  if (path.isAbsolute(base) || dir !== '.') return path.join(dir, name + (IS_WIN ? '.exe' : ''));
  return name;
}
const FFPROBE_BIN = process.env.FFPROBE_BIN ?? siblingBin(FFMPEG_BIN, 'ffprobe');

const CACHE_DIR = path.join(os.tmpdir(), 'video-pronto-bridge');
const SOURCES_DIR = path.join(CACHE_DIR, 'sources');
const RENDERS_DIR = path.join(CACHE_DIR, 'renders');
const TTL_MS = 24 * 3600 * 1000;
const MAX_BODY_BYTES = 64 * 1024 * 1024;

/** Args base do yt-dlp: sem playlist + runtime JS do próprio node (a ponte roda em node). */
const YT_DLP_BASE_ARGS = ['--no-playlist', '--js-runtimes', `node:${process.execPath}`];

fs.mkdirSync(SOURCES_DIR, { recursive: true });
fs.mkdirSync(RENDERS_DIR, { recursive: true });

// ---------------------------------------------------------------- tipos

type JobStatus = 'queued' | 'downloading' | 'merging' | 'probing' | 'writing' | 'rendering' | 'done' | 'error' | 'cancelled';

interface OverlayReq {
  png: string; // dataURL image/png
  x: number;
  y: number;
  width: number;
  height: number;
  enter: number;
  exit: number | null;
}

interface TrackReq {
  name?: string;
  dataUrl: string;
  enter: number;
  exit: number | null;
  offset: number;
  volume: number;
  ducking: boolean;
}

interface RenderRequest {
  url: string;
  edl: {
    segments: Array<{ start: number; end: number; speed: number; muted: boolean; fadeIn: number; fadeOut: number }>;
    overlays?: OverlayReq[];
    tracks?: TrackReq[];
  };
  options?: {
    resolution?: 'source' | '1080' | '720' | '480';
    fps?: 'source' | 30 | 24;
    fileName?: string;
  };
}

interface Job {
  id: string;
  status: JobStatus;
  stage: string;
  progress: number | null;
  videoId: string;
  requestHash: string;
  createdAt: number;
  expiresAt: number | null;
  resultFile: string | null;
  resultName: string | null;
  error: string | null;
  child: ChildProcess | null;
  listeners: Set<(event: string, payload: unknown) => void>;
}

const jobs = new Map<string, Job>();
const renderCache = new Map<string, string>(); // requestHash → jobId
const sourceCache = new Map<string, { file: string; ts: number }>(); // videoId → arquivo baixado

// ---------------------------------------------------------------- helpers

function json(res: ServerResponse, status: number, body: unknown, corsOrigin: string | null): void {
  const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8' };
  if (corsOrigin) headers['Access-Control-Allow-Origin'] = corsOrigin;
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function snapshot(job: Job): Record<string, unknown> {
  return {
    id: job.id,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    error: job.error,
    resultUrl: job.status === 'done' && job.resultFile ? `/files/${job.id}.mp4` : null,
    resultName: job.resultName,
  };
}

function emit(job: Job, event: string, payload: unknown): void {
  for (const fn of job.listeners) fn(event, payload);
}

function setState(job: Job, status: JobStatus, stage: string, progress: number | null = null): void {
  job.status = status;
  job.stage = stage;
  job.progress = progress;
  emit(job, 'state', snapshot(job));
}

function finish(job: Job, status: 'done' | 'error' | 'cancelled', error?: string): void {
  job.status = status;
  job.error = error ?? null;
  if (status === 'done' && job.expiresAt === null) job.expiresAt = Date.now() + TTL_MS;
  emit(job, status, snapshot(job));
  for (const fn of [...job.listeners]) {
    try {
      fn('__close', null);
    } catch {
      // listener pode ter saído
    }
  }
  job.listeners.clear();
}

function extractVideoId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtu.be')) return u.pathname.slice(1).split('/')[0] || null;
    if (u.hostname.includes('youtube.com') || u.hostname.includes('youtube-nocookie.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      const m = u.pathname.match(/^\/(shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
      if (m) return m[2];
    }
    return null;
  } catch {
    return null;
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('payload acima de 64MB'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const DATAURL_RE = /^data:([\w/+.-]+);base64,(.+)$/;

function dataUrlToBuffer(dataUrl: string): Buffer {
  const m = dataUrl.match(DATAURL_RE);
  if (!m) throw new Error('dataURL inválido');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length === 0) throw new Error('dataURL vazio');
  return buf;
}

function mimeToAudioExt(mime: string): string {
  if (mime.includes('webm') || mime.includes('opus')) return 'webm';
  if (mime.includes('ogg') || mime.includes('vorbis')) return 'ogg';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('flac')) return 'flac';
  if (mime.includes('mp4') || mime.includes('aac') || mime.includes('m4a')) return 'm4a';
  return 'm4a';
}

/** Executa um binário; resolve com stdout+stderr, rejeita com código/sinal. */
function runBin(bin: string, args: string[], opts: { onLine?: (line: string) => void } = {}): Promise<{ code: number; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    let out = '';
    const pushLine = (line: string): void => {
      out += line + '\n';
      if (opts.onLine) opts.onLine(line);
    };
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      for (const line of d.toString('utf8').split(/\r?\n/)) if (line) pushLine(line);
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) => reject(new Error(`falha ao executar ${bin}: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve({ code: 0, out });
      else {
        const tail = stderr.trim().split('\n').slice(-5).join('\n');
        reject(new Error(`${bin} saiu com código ${code}${tail ? ` — ${tail}` : ''}`));
      }
    });
  });
}

function parseRate(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// ---------------------------------------------------------------- fontes (yt-dlp)

async function ensureSource(videoId: string, url: string, job: Job): Promise<string> {
  const cached = sourceCache.get(videoId);
  if (cached && fs.existsSync(cached.file)) return cached.file;

  setState(job, 'downloading', 'baixando vídeo (yt-dlp)');
  const args = [
    ...YT_DLP_BASE_ARGS,
    '--force-overwrites',
    '--ffmpeg-location',
    path.dirname(FFMPEG_BIN),
    '-f',
    'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b',
    '-o',
    path.join(SOURCES_DIR, `${videoId}.%(ext)s`),
    url,
  ];
  const child = spawn(YTDLP_BIN, args, { windowsHide: true });
  job.child = child;
  let stderr = '';
  let progress: number | null = null;

  await new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (d: Buffer) => {
      const text = d.toString('utf8');
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
        if (m) {
          progress = Math.min(99, Math.round(Number(m[1]) * 0.6));
          emit(job, 'progress', { stage: 'downloading', progress });
        }
      }
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) => reject(new Error(`yt-dlp indisponível: ${err.message}. Instale yt-dlp no PATH ou defina YTDLP_BIN.`)));
    child.on('close', (code) => {
      job.child = null;
      if (code === 0) resolve();
      else reject(new Error(`yt-dlp falhou (código ${code}): ${stderr.trim().split('\n').slice(-3).join('\n')}`));
    });
  });

  // localiza o arquivo final (yt-dlp pode mesclar em .mp4)
  const entries = await fsp.readdir(SOURCES_DIR);
  const final = entries
    .filter((f) => f.startsWith(videoId + '.') && !f.endsWith('.part') && !f.endsWith('.ytdl'))
    .map((f) => path.join(SOURCES_DIR, f))
    .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  if (final.length === 0) throw new Error(`yt-dlp não retornou arquivo para ${videoId}`);
  const file = final[0];
  sourceCache.set(videoId, { file, ts: Date.now() });
  emit(job, 'progress', { stage: 'downloading', progress: 60 });
  return file;
}

async function probeSource(file: string, job: Job): Promise<{ width: number; height: number; fps: number; hasAudio: boolean; duration: number }> {
  setState(job, 'probing', 'analisando mídia (ffprobe)');
  const { code, out } = await runBin(FFPROBE_BIN, [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type,width,height,r_frame_rate:format=duration',
    '-of',
    'json',
    file,
  ]);
  if (code !== 0) throw new Error('ffprobe falhou na fonte');
  const data = JSON.parse(out) as {
    streams?: Array<{ codec_type?: string; width?: number; height?: number; r_frame_rate?: string }>;
    format?: { duration?: string };
  };
  const streams = data.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video');
  const a = streams.find((s) => s.codec_type === 'audio');
  if (!v) throw new Error('fonte sem vídeo');
  return {
    width: v.width ?? 1280,
    height: v.height ?? 720,
    fps: parseRate((v.r_frame_rate ?? '30/1').split('/')[0]) || 30,
    hasAudio: Boolean(a),
    duration: Number(data.format?.duration ?? 0) || 0,
  };
}

// ---------------------------------------------------------------- render (ffmpeg)

function targetSize(src: { width: number; height: number }, resolution: string): { W: number; H: number } {
  if (resolution === 'source') return { W: src.width, H: src.height };
  const h = Number(resolution);
  if (!Number.isFinite(h) || h <= 0) return { W: src.width, H: src.height };
  const w = Math.max(2, Math.round((h * src.width) / src.height / 2) * 2);
  return { W: w, H: h };
}

function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 120) : 'remix';
}

async function runRender(job: Job, req: RenderRequest): Promise<void> {
  try {
    if (!req.url) throw new Error('URL de origem ausente.');
    const videoId = extractVideoId(req.url);
    if (!videoId) throw new Error(`URL do YouTube não reconhecida: ${req.url}`);
    job.videoId = videoId;

    const sourceFile = await ensureSource(videoId, req.url, job);
    const probe = await probeSource(sourceFile, job);

    const segments: FgSegment[] = (req.edl.segments ?? []).map((s) => ({
      start: Number(s.start),
      end: Number(s.end),
      speed: Number(s.speed) || 1,
      muted: Boolean(s.muted),
      fadeIn: Number(s.fadeIn) || 0,
      fadeOut: Number(s.fadeOut) || 0,
    }));
    if (segments.length === 0 || segments.some((s) => !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end <= s.start)) {
      throw new Error('EDL inválido: é preciso ao menos um segmento com start < end.');
    }

    const opts = req.options ?? {};
    const resolution = opts.resolution ?? 'source';
    const fpsSel = opts.fps ?? 'source';
    const { W, H } = targetSize(probe, resolution);
    const outFps = fpsSel === 'source' ? probe.fps : Number(fpsSel) || 30;

    setState(job, 'writing', `escrevendo overlays e trilhas (${(req.edl.overlays ?? []).length + (req.edl.tracks ?? []).length})`);
    const renderDir = path.join(RENDERS_DIR, job.id);
    await fsp.mkdir(renderDir, { recursive: true });

    const overlays = req.edl.overlays ?? [];
    const overlayFiles: string[] = [];
    for (let k = 0; k < overlays.length; k += 1) {
      const buf = dataUrlToBuffer(overlays[k].png);
      const file = path.join(renderDir, `ov${k}.png`);
      await fsp.writeFile(file, buf);
      overlayFiles.push(file);
    }

    const tracks = req.edl.tracks ?? [];
    const trackFiles: string[] = [];
    for (let j = 0; j < tracks.length; j += 1) {
      const mime = (tracks[j].dataUrl.match(/^data:([^;,]+)/) ?? [, 'audio/mp4'])[1];
      const buf = dataUrlToBuffer(tracks[j].dataUrl);
      const file = path.join(renderDir, `trk${j}.${mimeToAudioExt(mime)}`);
      await fsp.writeFile(file, buf);
      trackFiles.push(file);
    }

    const totalDuration = segments.reduce((acc, s) => acc + (s.end - s.start) / s.speed, 0);

    setState(job, 'rendering', 'renderizando (ffmpeg)');
    const fg = buildFiltergraph({
      width: W,
      height: H,
      fps: outFps,
      segments,
      overlays: overlays.map((ov, k) => ({
        file: overlayFiles[k],
        x: Number(ov.x),
        y: Number(ov.y),
        width: Number(ov.width),
        height: Number(ov.height),
        enter: Number(ov.enter),
        exit: ov.exit === null || ov.exit === undefined ? null : Number(ov.exit),
      })),
      tracks: tracks.map((trk, j) => ({
        file: trackFiles[j],
        enter: Number(trk.enter),
        exit: trk.exit === null || trk.exit === undefined ? null : Number(trk.exit),
        offset: Number(trk.offset),
        volume: Number(trk.volume),
        ducking: Boolean(trk.ducking),
      })),
      hasSourceAudio: probe.hasAudio,
      totalDuration,
    });

    const outName = sanitizeFileName(opts.fileName ?? 'remix');
    const outFile = path.join(renderDir, `${outName}.mp4`);

    const args: string[] = ['-i', sourceFile];
    overlayFiles.forEach((f) => args.push('-i', f));
    trackFiles.forEach((f) => args.push('-i', f));
    args.push(...fg.args);
    args.push('-progress', 'pipe:1', '-nostats', outFile);

    const child = spawn(FFMPEG_BIN, args, { windowsHide: true });
    job.child = child;
    let stderr = '';
    let renderRatio = 0;

    await new Promise<void>((resolve, reject) => {
      child.stdout.on('data', (d: Buffer) => {
        for (const line of d.toString('utf8').split(/\r?\n/)) {
          const m = line.match(/^out_time_ms=(\d+)$/);
          if (m && totalDuration > 0) {
            renderRatio = Math.min(1, Number(m[1]) / 1e6 / totalDuration);
            emit(job, 'progress', { stage: 'rendering', progress: 60 + Math.round(renderRatio * 39) });
          }
        }
      });
      child.stderr.on('data', (d: Buffer) => {
        stderr += d.toString('utf8');
      });
      child.on('error', (err) => reject(new Error(`ffmpeg indisponível: ${err.message}. Instale ffmpeg no PATH ou defina FFMPEG_BIN.`)));
      child.on('close', (code) => {
        job.child = null;
        if (code === 0) resolve();
        else {
          const tail = stderr.trim().split('\n').slice(-5).join('\n');
          reject(new Error(`ffmpeg saiu com código ${code}${tail ? ` — ${tail}` : ''}`));
        }
      });
    });

    job.resultFile = outFile;
    job.resultName = `${outName}.mp4`;
    job.expiresAt = Date.now() + TTL_MS;
    renderCache.set(job.requestHash, job.id);
    setState(job, 'done', 'concluído', 100);
    finish(job, 'done');
  } catch (err) {
    if (job.status === 'cancelled') return;
    const message = err instanceof Error ? err.message : String(err);
    job.resultFile = null;
    finish(job, 'error', message);
  } finally {
    job.child = null;
  }
}

// ---------------------------------------------------------------- cache sweep

async function sweep(): Promise<void> {
  const now = Date.now();
  for (const [videoId, entry] of sourceCache) {
    if (now - entry.ts > TTL_MS) {
      await fsp.rm(entry.file, { force: true }).catch(() => {});
      sourceCache.delete(videoId);
    }
  }
  for (const [jobId, job] of jobs) {
    if (job.expiresAt !== null && now > job.expiresAt) {
      if (job.child) job.child.kill('SIGKILL');
      await fsp.rm(path.join(RENDERS_DIR, jobId), { recursive: true, force: true }).catch(() => {});
      jobs.delete(jobId);
      for (const [hash, id] of renderCache) if (id === jobId) renderCache.delete(hash);
    }
  }
  // pastas órfãs (jobs removidos externamente)
  const dirs = await fsp.readdir(RENDERS_DIR).catch(() => [] as string[]);
  for (const dir of dirs) {
    if (!jobs.has(dir)) await fsp.rm(path.join(RENDERS_DIR, dir), { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------------------------------------------------------- CORS / PNA

const GITHUB_ORIGIN = 'https://tgzx.github.io';
const LOCAL_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function allowedOrigin(origin: string | undefined): string | null {
  if (!origin) return null;
  if (origin === GITHUB_ORIGIN) return origin;
  return LOCAL_ORIGIN_RE.test(origin) ? origin : null;
}

function corsHeaders(res: ServerResponse, origin: string | null): void {
  if (!origin) return;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Vary', 'Origin');
}

function checkAuth(req: IncomingMessage): boolean {
  if (!TOKEN) return true;
  const provided = req.headers['x-bridge-token'];
  return typeof provided === 'string' && provided === TOKEN;
}

// ---------------------------------------------------------------- rotas

async function handleHealth(res: ServerResponse, origin: string | null): Promise<void> {
  const probeBin = async (bin: string, args: string[]): Promise<{ available: boolean; version: string | null }> => {
    try {
      const { out } = await runBin(bin, args);
      const firstLine = out.split('\n').find((l) => l.trim().length > 0) ?? '';
      return { available: true, version: firstLine.trim().slice(0, 120) };
    } catch {
      return { available: false, version: null };
    }
  };
  const [ffmpeg, ffprobe, ytdlp] = await Promise.all([
    probeBin(FFMPEG_BIN, ['-version']),
    probeBin(FFPROBE_BIN, ['-version']),
    probeBin(YTDLP_BIN, ['--version']),
  ]);
  json(res, 200, {
    ok: ffmpeg.available,
    name: 'video-pronto-bridge',
    host: HOST,
    port: PORT,
    auth: Boolean(TOKEN),
    ffmpeg: { path: FFMPEG_BIN, ...ffmpeg },
    ffprobe: { path: FFPROBE_BIN, ...ffprobe },
    ytdlp: { path: YTDLP_BIN, ...ytdlp },
  }, origin);
}

/**
 * Metadados da fonte sem download (yt-dlp --simulate). O cliente usa para dimensionar os
 * overlays em pixels de saída antes do POST /render — extensão do contrato (F2.5).
 */
async function handleProbe(req: IncomingMessage, res: ServerResponse, origin: string | null, targetUrl: string): Promise<void> {
  if (!checkAuth(req)) {
    json(res, 401, { error: 'token inválido' }, origin);
    return;
  }
  const videoId = extractVideoId(targetUrl);
  if (!videoId) {
    json(res, 400, { error: `URL do YouTube não reconhecida: ${targetUrl}` }, origin);
    return;
  }
  try {
    const { out } = await runBin(YTDLP_BIN, [
      ...YT_DLP_BASE_ARGS,
      '--simulate',
      '-f',
      'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b',
      '--print',
      '%(width)s|%(height)s|%(fps)s|%(acodec)s|%(duration)s',
      targetUrl,
    ]);
    const line = out.trim().split('\n').filter(Boolean).pop() ?? '';
    const [w, h, fps, acodec, dur] = line.split('|');
    const num = (v: string | undefined): number | null => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    json(
      res,
      200,
      {
        videoId,
        width: num(w),
        height: num(h),
        fps: num(fps),
        hasAudio: Boolean(acodec) && acodec !== 'none' && acodec !== 'NA',
        duration: num(dur),
      },
      origin,
    );
  } catch (err) {
    json(res, 502, { error: `falha ao sondar a fonte: ${err instanceof Error ? err.message : String(err)}` }, origin);
  }
}

async function handleRender(req: IncomingMessage, res: ServerResponse, origin: string | null): Promise<void> {
  if (!checkAuth(req)) {
    json(res, 401, { error: 'token inválido' }, origin);
    return;
  }
  let body: RenderRequest;
  try {
    const raw = await readBody(req);
    body = JSON.parse(raw) as RenderRequest;
  } catch (err) {
    json(res, 400, { error: `JSON inválido: ${err instanceof Error ? err.message : String(err)}` }, origin);
    return;
  }
  if (!body || typeof body.url !== 'string' || !body.edl || !Array.isArray(body.edl.segments)) {
    json(res, 400, { error: 'payload exige { url, edl: { segments[] } }' }, origin);
    return;
  }

  const requestHash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16);
  const cachedId = renderCache.get(requestHash);
  if (cachedId && jobs.has(cachedId)) {
    const cached = jobs.get(cachedId)!;
    json(res, 202, { jobId: cached.id, cached: true, status: cached.status, resultUrl: cached.resultFile ? `/files/${cached.id}.mp4` : null }, origin);
    return;
  }

  const id = crypto.randomUUID();
  const job: Job = {
    id,
    status: 'queued',
    stage: 'na fila',
    progress: 0,
    videoId: '',
    requestHash,
    createdAt: Date.now(),
    expiresAt: null,
    resultFile: null,
    resultName: null,
    error: null,
    child: null,
    listeners: new Set(),
  };
  jobs.set(id, job);
  json(res, 202, { jobId: id, cached: false }, origin);
  void runRender(job, body);
}

function handleEvents(req: IncomingMessage, res: ServerResponse, origin: string | null, jobId: string): void {
  const job = jobs.get(jobId);
  if (!job) {
    json(res, 404, { error: 'job não encontrado' }, origin);
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    ...(origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Private-Network': 'true' } : {}),
  });
  const send = (event: string, payload: unknown): void => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  };
  send('state', snapshot(job));
  if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') {
    send(job.status, snapshot(job));
    res.end();
    return;
  }
  const listener = (event: string, payload: unknown): void => {
    if (event === '__close') {
      res.end();
      return;
    }
    send(event, payload);
  };
  job.listeners.add(listener);
  req.on('close', () => job.listeners.delete(listener));
  // heartbeat a cada 25s para proxies/browsers não derrubarem a conexão
  const hb = setInterval(() => {
    if (!res.writableEnded) res.write(': heartbeat\n\n');
  }, 25_000);
  req.on('close', () => clearInterval(hb));
}

async function handleFile(res: ServerResponse, origin: string | null, jobId: string): Promise<void> {
  const job = jobs.get(jobId);
  if (!job || !job.resultFile) {
    json(res, 404, { error: 'arquivo não encontrado' }, origin);
    return;
  }
  try {
    const stat = await fsp.stat(job.resultFile);
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': String(stat.size),
      'Content-Disposition': `attachment; filename="${(job.resultName ?? `${jobId}.mp4`).replace(/"/g, '')}"`,
      ...(origin ? { 'Access-Control-Allow-Origin': origin, 'Accept-Ranges': 'none' } : {}),
    });
    const stream = fs.createReadStream(job.resultFile);
    stream.on('error', () => res.end());
    stream.pipe(res);
  } catch {
    json(res, 404, { error: 'arquivo não encontrado' }, origin);
  }
}

async function handleDelete(req: IncomingMessage, res: ServerResponse, origin: string | null, jobId: string): Promise<void> {
  if (!checkAuth(req)) {
    json(res, 401, { error: 'token inválido' }, origin);
    return;
  }
  const job = jobs.get(jobId);
  if (!job) {
    json(res, 404, { error: 'job não encontrado' }, origin);
    return;
  }
  if (job.child) {
    job.child.kill('SIGKILL');
  }
  if (job.status !== 'done' && job.status !== 'error' && job.status !== 'cancelled') {
    finish(job, 'cancelled');
  }
  await fsp.rm(path.join(RENDERS_DIR, jobId), { recursive: true, force: true }).catch(() => {});
  jobs.delete(jobId);
  for (const [hash, id] of renderCache) if (id === jobId) renderCache.delete(hash);
  res.writeHead(204, origin ? { 'Access-Control-Allow-Origin': origin } : {});
  res.end();
}

// ---------------------------------------------------------------- servidor

const server = http.createServer((req, res) => {
  const origin = allowedOrigin(req.headers.origin);
  corsHeaders(res, origin);
  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`);
  const route = `${req.method ?? ''} ${url.pathname}`;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Bridge-Token',
      'Access-Control-Max-Age': '86400',
    });
    res.end();
    return;
  }

  void (async () => {
    try {
      if (route === 'GET /health') {
        await handleHealth(res, origin);
      } else if (req.method === 'GET' && url.pathname === '/probe') {
        await handleProbe(req, res, origin, url.searchParams.get('url') ?? '');
      } else if (route === 'POST /render') {
        await handleRender(req, res, origin);
      } else if (req.method === 'GET' && /^\/jobs\/[^/]+\/events$/.test(url.pathname)) {
        handleEvents(req, res, origin, url.pathname.split('/')[2]);
      } else if (req.method === 'GET' && /^\/files\/[^/]+\.mp4$/.test(url.pathname)) {
        await handleFile(res, origin, url.pathname.split('/')[2].replace(/\.mp4$/, ''));
      } else if (req.method === 'DELETE' && /^\/jobs\/[^/]+$/.test(url.pathname)) {
        await handleDelete(req, res, origin, url.pathname.split('/')[2]);
      } else {
        json(res, 404, { error: `rota desconhecida: ${route}` }, origin);
      }
    } catch (err) {
      console.error('[bridge] erro na rota', route, err);
      if (!res.headersSent) json(res, 500, { error: err instanceof Error ? err.message : String(err) }, origin);
      else res.end();
    }
  })();
});

server.listen(PORT, HOST, () => {
  console.log(`[bridge] video-pronto ouvindo em http://${HOST}:${PORT}`);
  console.log(`[bridge] ffmpeg=${FFMPEG_BIN} ffprobe=${FFPROBE_BIN} ytdlp=${YTDLP_BIN}`);
  console.log(`[bridge] cache=${CACHE_DIR} (TTL 24h)`);
  if (!TOKEN) console.log('[bridge] BRIDGE_TOKEN não definido — POST /render e DELETE sem autenticação (apenas localhost)');
});

/** Popula o cache de fontes a partir do disco (restart não re-baixa o que já está em cache). */
function primeSourceCache(): void {
  try {
    for (const f of fs.readdirSync(SOURCES_DIR)) {
      const m = f.match(/^(.+)\.[a-z0-9]+$/i);
      if (!m) continue;
      const file = path.join(SOURCES_DIR, f);
      const stat = fs.statSync(file);
      const prev = sourceCache.get(m[1]);
      if (!prev || stat.mtimeMs > prev.ts) sourceCache.set(m[1], { file, ts: stat.mtimeMs });
    }
  } catch {
    // pasta pode não existir ainda
  }
}

void sweep().catch((err) => console.error('[bridge] sweep inicial falhou:', err));
const sweeper = setInterval(() => void sweep().catch((err) => console.error('[bridge] sweep falhou:', err)), 3600_000);
sweeper.unref();

function shutdown(signal: string): void {
  console.log(`[bridge] ${signal} recebido, encerrando…`);
  for (const job of jobs.values()) job.child?.kill('SIGKILL');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));