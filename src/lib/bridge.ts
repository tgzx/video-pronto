/**
 * Runner da rota "bridge" (Rota B): envia o remix ao servidor local (yt-dlp + ffmpeg) e
 * acompanha o progresso via SSE. O filtro é o MESMO buildFiltergraph do wasm (fonte única);
 * os overlays são renderizados no canvas do cliente e enviados como PNG base64.
 *
 * Fluxo: /health → /probe (dimensiona overlays em pixels de saída) → POST /render →
 * SSE /jobs/:id/events → GET /files/:id.mp4. Cancelamento via DELETE /jobs/:id.
 */
import { registerExportRunner, type ExportResult, type ExportRunner } from './export-runners';
import { buildTimeline } from './timeline';
import { targetSize } from './filtergraph';
import { renderOverlays } from './overlay-canvas';

export interface BridgeBinInfo {
  available: boolean;
  version: string | null;
}

export interface BridgeHealth {
  ok: boolean;
  name?: string;
  ffmpeg?: BridgeBinInfo;
  ffprobe?: BridgeBinInfo;
  ytdlp?: BridgeBinInfo;
}

interface ProbeInfo {
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  duration: number | null;
}

function normalizeBase(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function authHeaders(token: string): Record<string, string> {
  return token ? { 'X-Bridge-Token': token } : {};
}

/** Testa a conexão com a ponte. Lança em falha de rede/HTTP; ok=false quando binários faltam. */
export async function bridgeHealth(baseUrl: string, token: string, signal?: AbortSignal): Promise<BridgeHealth> {
  const base = normalizeBase(baseUrl);
  if (!base) throw new Error('Endereço da ponte vazio.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  const onAbort = (): void => ctrl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(`${base}/health`, { headers: authHeaders(token), signal: ctrl.signal });
    if (!res.ok) throw new Error(`A ponte respondeu HTTP ${res.status}.`);
    const data = (await res.json()) as BridgeHealth;
    return {
      ok: Boolean(data.ok),
      name: data.name,
      ffmpeg: data.ffmpeg,
      ffprobe: data.ffprobe,
      ytdlp: data.ytdlp,
    };
  } catch (err) {
    if (ctrl.signal.aborted && !signal?.aborted) throw new Error('Tempo esgotado ao contatar a ponte (5s).');
    if (err instanceof TypeError) throw new Error('Não foi possível conectar à ponte. Verifique se ela está rodando (node server/bridge.ts).');
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function probeSource(baseUrl: string, token: string, videoUrl: string, signal: AbortSignal): Promise<ProbeInfo | null> {
  const base = normalizeBase(baseUrl);
  try {
    const res = await fetch(`${base}/probe?url=${encodeURIComponent(videoUrl)}`, {
      headers: authHeaders(token),
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<ProbeInfo>;
    if (!data.width || !data.height) return null;
    return {
      width: data.width,
      height: data.height,
      fps: data.fps && data.fps > 0 ? data.fps : 30,
      hasAudio: Boolean(data.hasAudio),
      duration: typeof data.duration === 'number' ? data.duration : null,
    };
  } catch {
    return null;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error('Falha ao ler o PNG do overlay.'));
    fr.readAsDataURL(blob);
  });
}

interface SseJobResult {
  resultName: string | null;
}

/** Consome o SSE do job até o estado terminal; lança em erro/cancelamento. */
async function streamJob(base: string, token: string, jobId: string, onStage: (s: string, r: number | null) => void, signal: AbortSignal): Promise<SseJobResult> {
  const res = await fetch(`${base}/jobs/${jobId}/events`, { headers: authHeaders(token), signal });
  if (!res.ok || !res.body) throw new Error(`Falha ao conectar no progresso (HTTP ${res.status}).`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const onAbort = (): void => {
    // avisa o servidor para matar o job e encerra a leitura local
    void fetch(`${base}/jobs/${jobId}`, { method: 'DELETE', headers: authHeaders(token), keepalive: true }).catch(() => {});
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf('\n\n')) !== -1) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let event = 'message';
        let data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event: ')) event = line.slice(7).trim();
          else if (line.startsWith('data: ')) data = line.slice(6);
        }
        if (!data || data.startsWith(':')) continue;
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(data) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (event === 'state' || event === 'progress') {
          const progress = typeof payload.progress === 'number' ? payload.progress / 100 : null;
          const stage = typeof payload.stage === 'string' ? payload.stage : 'Trabalhando…';
          onStage(stage, progress);
        } else if (event === 'done') {
          return { resultName: typeof payload.resultName === 'string' ? payload.resultName : null };
        } else if (event === 'error') {
          throw new Error(typeof payload.error === 'string' && payload.error ? payload.error : 'A ponte falhou ao renderizar.');
        } else if (event === 'cancelled') {
          throw new DOMException('Exportação cancelada.', 'AbortError');
        }
      }
    }
    throw new Error('A conexão com a ponte foi interrompida.');
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

const bridgeRunner: ExportRunner = async (ctx): Promise<ExportResult> => {
  const { settings, project, resolution, fps, baseName, onStage, signal } = ctx;
  if (!project.video.id) throw new Error('Carregue um vídeo do YouTube antes de exportar pela ponte local.');
  const base = normalizeBase(settings.bridgeUrl);
  if (!base) throw new Error('Endereço da ponte não configurado.');
  const videoUrl = `https://www.youtube.com/watch?v=${project.video.id}`;
  const token = settings.bridgeToken;

  onStage('Verificando a ponte local…', null);
  const health = await bridgeHealth(base, token, signal);
  if (!health.ffmpeg?.available) throw new Error('A ponte está online mas não encontrou o ffmpeg. Instale-o no PATH ou defina FFMPEG_BIN.');
  if (!health.ytdlp?.available) throw new Error('A ponte está online mas não encontrou o yt-dlp. Instale-o no PATH ou defina YTDLP_BIN.');

  const timeline = buildTimeline(project.segments);
  if (timeline.items.length === 0) throw new Error('Adicione ao menos um segmento antes de exportar.');

  // dimensiona os overlays nos pixels de saída reais (mesma lógica da rota wasm)
  onStage('Consultando as dimensões da fonte…', null);
  const probe = await probeSource(base, token, videoUrl, signal);
  let dims: { W: number; H: number };
  if (probe) {
    dims = targetSize(probe, resolution);
  } else {
    // fallback: assume 16:9 na resolução escolhida (overlays podem ficar levemente escalonados)
    const h = resolution === 'source' ? 1080 : Number(resolution);
    dims = { W: Math.max(2, Math.round((h * 16) / 9 / 2) * 2), H: h };
  }

  if (project.overlays.length > 0) {
    onStage(`Preparando overlays (${project.overlays.length})…`, null);
  }
  const rendered = await renderOverlays(project.overlays, dims.W, dims.H);
  const overlaysPayload: Array<Record<string, unknown>> = [];
  for (const r of rendered) {
    overlaysPayload.push({
      png: await blobToDataUrl(r.blob),
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      enter: r.enter,
      exit: r.exit,
    });
  }

  const tracksPayload: Array<Record<string, unknown>> = [];
  for (const track of project.audio) {
    if (!track.src) continue;
    tracksPayload.push({
      name: track.name,
      dataUrl: track.src,
      enter: track.enter,
      exit: track.exit,
      offset: track.offset,
      volume: track.volume,
      ducking: track.ducking,
    });
  }

  onStage('Enviando o remix para a ponte…', null);
  const postRes = await fetch(`${base}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({
      url: videoUrl,
      edl: {
        segments: project.segments.map((s) => ({ start: s.start, end: s.end, speed: s.speed, muted: s.muted, fadeIn: s.fadeIn, fadeOut: s.fadeOut })),
        overlays: overlaysPayload,
        tracks: tracksPayload,
      },
      options: { resolution, fps, fileName: baseName },
    }),
    signal,
  });
  if (postRes.status === 401) throw new Error('A ponte recusou o token. Confira o token configurado.');
  if (!postRes.ok) throw new Error(`A ponte respondeu HTTP ${postRes.status} ao receber o remix.`);
  const post = (await postRes.json()) as { jobId: string; cached?: boolean };
  if (!post.jobId) throw new Error('A ponte não retornou o id do job.');

  const job = await streamJob(base, token, post.jobId, onStage, signal);
  onStage('Baixando o arquivo final…', null);
  const dl = await fetch(`${base}/files/${post.jobId}.mp4`, { headers: authHeaders(token), signal });
  if (!dl.ok) throw new Error(`Falha ao baixar o resultado (HTTP ${dl.status}).`);
  const blob = await dl.blob();
  const fileName = job.resultName && job.resultName.endsWith('.mp4') ? job.resultName : `${baseName}.mp4`;
  return { blob, ext: 'mp4', fileName };
};

registerExportRunner('bridge', bridgeRunner);