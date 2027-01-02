/**
 * Rota A (cobalt) + render local via ffmpeg.wasm 0.13 (core ST, sem COOP/COEP).
 * Também exporta transcodeToMp4 (WebM da Captura → MP4) e o loader singleton do core.
 *
 * Pipeline: cobalt (tunnel) → ffprobe → overlays PNG (canvas) → filtergraph (trim/
 * speed/fade/overlay/trilhas/ducking/mix) → libx264+aac → download do MP4.
 * Desvios documentados: loop A/B é ignorado (recurso de preview); status
 * local-processing/picker/redirect do cobalt não são suportados nesta versão.
 */
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { buildTimeline } from './timeline';
import { buildFiltergraph } from './filtergraph';
import { renderOverlays } from './overlay-canvas';
import { processUrl, downloadWithProgress, describeCobaltCode, normalizeCobaltBase } from './cobalt';
import { registerExportRunner, type ExportResult, type ExportRunnerContext } from './export-runners';

const CORE_ESM_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.13.0/dist/esm';

let ffmpeg: FFmpeg | null = null;
let loading: Promise<void> | null = null;
let lastLogs: string[] = [];

function abortError(): DOMException {
  return new DOMException('Exportação cancelada.', 'AbortError');
}

async function blobUrl(url: string, mime: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Falha ao baixar o core do ffmpeg.wasm (HTTP ${res.status}).`);
  const buf = await res.arrayBuffer();
  return URL.createObjectURL(new Blob([buf], { type: mime }));
}

/** Carrega (uma vez) a instância ffmpeg.wasm com o core ST via jsdelivr. */
async function ensureFfmpeg(onStage: (stage: string, ratio: number | null) => void): Promise<FFmpeg> {
  if (ffmpeg?.loaded) return ffmpeg;
  if (!loading) {
    loading = (async () => {
      const ff = new FFmpeg();
      ff.on('log', ({ message }) => {
        lastLogs.push(message);
        if (lastLogs.length > 60) lastLogs.shift();
      });
      onStage('Carregando ffmpeg.wasm (core ~31 MB)…', null);
      const coreURL = await blobUrl(`${CORE_ESM_BASE}/ffmpeg-core.js`, 'text/javascript');
      const wasmURL = await blobUrl(`${CORE_ESM_BASE}/ffmpeg-core.wasm`, 'application/wasm');
      await ff.load({ coreURL, wasmURL });
      ffmpeg = ff;
    })().catch((err) => {
      loading = null;
      throw err;
    });
  }
  await loading;
  if (!ffmpeg) throw new Error('ffmpeg.wasm não carregou.');
  return ffmpeg;
}

/** Descarta a instância atual (usado no cancelamento, pois terminate() mata o worker). */
function resetFfmpeg(): void {
  const ff = ffmpeg;
  ffmpeg = null;
  loading = null;
  if (ff) ff.terminate();
}

/** readFile devolve FileData (string | Uint8Array); converte para Blob de forma tipada. */
function fileDataToBlob(data: string | Uint8Array, type: string): Blob {
  if (typeof data === 'string') return new Blob([data], { type });
  return new Blob([data.buffer as ArrayBuffer], { type });
}

interface ProbeInfo {
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

function parseRate(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value !== 'string') return null;
  const m = /^(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/.exec(value.trim());
  if (!m) return null;
  const num = Number(m[1]);
  const den = m[2] ? Number(m[2]) : 1;
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  return num / den;
}

async function probeInput(ff: FFmpeg, file: string): Promise<ProbeInfo> {
  await ff.ffprobe(
    ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate,avg_frame_rate', '-of', 'json', file, '-o', 'probe.json'],
    30000,
  );
  const raw = await ff.readFile('probe.json', 'utf8');
  const data = JSON.parse(String(raw)) as { streams?: Array<Record<string, unknown>> };
  const streams = Array.isArray(data.streams) ? data.streams : [];
  const video = streams.find((s) => s.codec_type === 'video');
  if (!video || typeof video.width !== 'number' || typeof video.height !== 'number' || video.width <= 0 || video.height <= 0) {
    throw new Error('Não foi possível ler as dimensões do vídeo de origem.');
  }
  const hasAudio = streams.some((s) => s.codec_type === 'audio');
  const fps = parseRate(video.r_frame_rate) ?? parseRate(video.avg_frame_rate) ?? 30;
  return { width: video.width, height: video.height, fps: Math.min(60, Math.max(1, Math.round(fps))), hasAudio };
}

function targetSize(probe: ProbeInfo, resolution: string): { W: number; H: number } {
  if (resolution === 'source') return { W: probe.width, H: probe.height };
  const h = Number(resolution);
  const w = Math.max(2, Math.round((h * probe.width) / probe.height / 2) * 2);
  return { W: w, H: h };
}

function execWithAbort(
  ff: FFmpeg,
  args: string[],
  onRatio: (ratio: number) => void,
  signal: AbortSignal,
): Promise<number> {
  const handler = (e: { progress?: number }): void => {
    if (typeof e.progress === 'number' && Number.isFinite(e.progress)) {
      onRatio(Math.max(0, Math.min(1, e.progress)));
    }
  };
  ff.on('progress', handler);
  let cleanup: (() => void) | null = null;
  const aborted = new Promise<never>((_, reject) => {
    const onAbort = (): void => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    cleanup = () => signal.removeEventListener('abort', onAbort);
  });
  return Promise.race([ff.exec(args), aborted])
    .catch((err: unknown) => {
      // no cancelamento, mata a instância: o worker morre e a próxima exportação recarrega
      if (err instanceof DOMException && err.name === 'AbortError') resetFfmpeg();
      throw err;
    })
    .finally(() => {
      cleanup?.();
      ff.off('progress', handler);
    });
}

function logsTail(): string {
  return lastLogs.slice(-8).join('\n');
}

const AUDIO_EXT: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/aac': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/flac': 'flac',
  'audio/webm': 'webm',
};

function dataUrlToBytes(src: string): { bytes: Uint8Array; mime: string } | null {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/.exec(src);
  if (!m) return null;
  const mime = m[1];
  const data = m[3];
  if (!m[2]) return { bytes: new TextEncoder().encode(decodeURIComponent(data)), mime };
  try {
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return { bytes, mime };
  } catch {
    return null;
  }
}

const VIDEO_EXT_WHITELIST = new Set(['mp4', 'webm', 'mkv', 'mov', 'm4v', 'avi', 'flv', 'ts', 'm2ts', 'mpg', 'mpeg']);

function extFromName(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  const ext = m ? m[1].toLowerCase() : '';
  return VIDEO_EXT_WHITELIST.has(ext) ? ext : 'mp4';
}

/** Renderiza o remix a partir de um arquivo de origem já baixado. */
async function renderRemix(
  sourceBlob: Blob,
  sourceName: string,
  ctx: ExportRunnerContext,
): Promise<ExportResult> {
  const { project, resolution, fps, baseName, onStage, signal } = ctx;
  const ff = await ensureFfmpeg(onStage);
  lastLogs = [];

  if (signal.aborted) throw abortError();
  const inputExt = extFromName(sourceName);
  const inputFile = `input.${inputExt}`;
  onStage('Escrevendo o vídeo de origem…', null);
  await ff.writeFile(inputFile, new Uint8Array(await sourceBlob.arrayBuffer()));

  if (signal.aborted) throw abortError();
  onStage('Analisando o vídeo de origem…', null);
  const probe = await probeInput(ff, inputFile);

  const { W, H } = targetSize(probe, resolution);
  const outFps = fps === 'source' ? probe.fps : fps;

  const timeline = buildTimeline(project.segments);
  if (timeline.items.length === 0) throw new Error('Adicione ao menos um segmento antes de exportar.');

  if (signal.aborted) throw abortError();
  onStage(`Preparando overlays (${project.overlays.length})…`, null);
  const rendered = await renderOverlays(project.overlays, W, H);
  const overlayFiles: string[] = [];
  for (let k = 0; k < rendered.length; k += 1) {
    const png = rendered[k];
    await ff.writeFile(`ov${k}.png`, new Uint8Array(await png.blob.arrayBuffer()));
    overlayFiles.push(`ov${k}.png`);
  }

  if (signal.aborted) throw abortError();
  const trackFiles: string[] = [];
  const skipped: string[] = [];
  for (const track of project.audio) {
    if (!track.src) {
      skipped.push(track.name);
      continue;
    }
    const decoded = dataUrlToBytes(track.src);
    if (!decoded) {
      skipped.push(track.name);
      continue;
    }
    const ext = AUDIO_EXT[decoded.mime] ?? 'bin';
    const file = `trk${trackFiles.length}.${ext}`;
    await ff.writeFile(file, decoded.bytes);
    trackFiles.push(file);
  }
  if (skipped.length > 0) {
    onStage(`Trilhas sem dados de áudio foram ignoradas: ${skipped.join(', ')}`, null);
  }

  const fg = buildFiltergraph({
    width: W,
    height: H,
    fps: outFps,
    segments: project.segments.map((s) => ({
      start: s.start,
      end: s.end,
      speed: s.speed,
      muted: s.muted,
      fadeIn: s.fadeIn,
      fadeOut: s.fadeOut,
    })),
    overlays: rendered.map((r) => ({
      file: '',
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      enter: r.enter,
      exit: r.exit,
    })),
    tracks: project.audio
      .filter((t) => t.src)
      .map((t) => ({ file: '', enter: t.enter, exit: t.exit, offset: t.offset, volume: t.volume, ducking: t.ducking })),
    hasSourceAudio: probe.hasAudio,
    totalDuration: timeline.total,
  });

  const inputs: string[] = ['-i', inputFile];
  overlayFiles.forEach((f) => inputs.push('-i', f));
  trackFiles.forEach((f) => inputs.push('-i', f));
  const args = [...inputs, ...fg.args, 'output.mp4'];

  if (signal.aborted) throw abortError();
  onStage('Renderizando…', null);
  const code = await execWithAbort(
    ff,
    args,
    (r) => onStage(`Renderizando… ${Math.round(r * 100)}%`, r),
    signal,
  );
  if (code !== 0) {
    throw new Error(`O ffmpeg terminou com código ${code}.\nÚltimas mensagens:\n${logsTail()}`);
  }

  onStage('Finalizando o arquivo…', null);
  const out = await ff.readFile('output.mp4');
  return {
    blob: fileDataToBlob(out, 'video/mp4'),
    ext: 'mp4',
    fileName: `${baseName}.mp4`,
  };
}

/** Runner da rota "cobalt": tenta as instâncias na ordem até obter um tunnel. */
const cobaltRunner = async (ctx: ExportRunnerContext): Promise<ExportResult> => {
  const { project, settings, resolution, onStage, signal } = ctx;
  if (!project.video.id) throw new Error('Carregue um vídeo do YouTube antes de exportar pela rota cobalt.');
  const videoUrl = `https://www.youtube.com/watch?v=${project.video.id}`;
  const instances = settings.cobaltInstances
    .map(normalizeCobaltBase)
    .filter((u) => u.startsWith('https://'))
    .slice(0, 5);
  if (instances.length === 0) throw new Error('Nenhuma instância cobalt válida configurada.');

  onStage('Consultando instâncias cobalt…', null);
  const errors: string[] = [];
  let source: { blob: Blob; filename: string } | null = null;
  for (const inst of instances) {
    if (signal.aborted) throw abortError();
    try {
      const res = await processUrl(inst, videoUrl, {
        apiKey: settings.cobaltApiKey || undefined,
        videoQuality: resolution === 'source' ? 'max' : resolution,
        downloadMode: 'auto',
        signal,
      });
      if (res.status === 'tunnel') {
        onStage('Baixando o arquivo via cobalt…', null);
        const blob = await downloadWithProgress(
          res.url,
          (r) => onStage(r === null ? 'Baixando o arquivo via cobalt…' : `Baixando o arquivo via cobalt… ${Math.round(r * 100)}%`, r),
          signal,
        );
        source = { blob, filename: res.filename };
        break;
      }
      if (res.status === 'error') {
        errors.push(`${inst} → ${describeCobaltCode(res.code)}`);
        continue;
      }
      errors.push(
        `${inst} → resposta "${res.status}" não suportada nesta versão (arquivos separados/redirect). Tente outra instância, use uma API Key própria ou exporte pela Captura de tela.`,
      );
    } catch (err) {
      if (signal.aborted) throw abortError();
      errors.push(`${inst} → ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (!source) {
    throw new Error(`Não foi possível obter o arquivo via cobalt:\n${errors.join('\n')}`);
  }
  return renderRemix(source.blob, source.filename, ctx);
};

registerExportRunner('cobalt', cobaltRunner);

/** Converte um WebM (Captura de tela) para MP4 sem filtergraph. */
export async function transcodeToMp4(
  blob: Blob,
  onStage: (stage: string, ratio: number | null) => void,
  signal: AbortSignal,
): Promise<Blob> {
  const ff = await ensureFfmpeg(onStage);
  lastLogs = [];
  if (signal.aborted) throw abortError();
  await ff.writeFile('in.webm', new Uint8Array(await blob.arrayBuffer()));
  if (signal.aborted) throw abortError();
  onStage('Analisando a captura…', null);
  const probe = await probeInput(ff, 'in.webm');
  const args = ['-i', 'in.webm', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p'];
  if (probe.hasAudio) args.push('-c:a', 'aac', '-b:a', '192k');
  else args.push('-an');
  args.push('-movflags', '+faststart', 'out.mp4');
  if (signal.aborted) throw abortError();
  onStage('Convertendo…', null);
  const code = await execWithAbort(
    ff,
    args,
    (r) => onStage(`Convertendo… ${Math.round(r * 100)}%`, r),
    signal,
  );
  if (code !== 0) throw new Error(`A conversão terminou com código ${code}.\nÚltimas mensagens:\n${logsTail()}`);
  const out = await ff.readFile('out.mp4');
  return fileDataToBlob(out, 'video/mp4');
}