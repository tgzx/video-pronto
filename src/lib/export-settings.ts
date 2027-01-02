/** Configurações de exportação persistidas em localStorage (rota, resolução, fps, cobalt, ponte). */

export type ExportRoute = 'cobalt' | 'capture' | 'bridge';

export type ExportResolution = 'source' | '1080' | '720' | '480';

export type ExportFps = 'source' | 30 | 24;

export interface ExportSettings {
  route: ExportRoute;
  resolution: ExportResolution;
  fps: ExportFps;
  /** instâncias cobalt de teste (em ordem de preferência) */
  cobaltInstances: string[];
  /** API Key para a instância cobalt (Authorization: Api-Key). Vazio = sem auth. */
  cobaltApiKey: string;
  /** endereço da ponte local (Rota B) */
  bridgeUrl: string;
  /** token opcional enviado como X-Bridge-Token */
  bridgeToken: string;
}

const LS_EXPORT = 'vp:export:v1';

export const DEFAULT_COBALT_INSTANCES = [
  'https://cobalt-alpha.canine.tools',
  'https://nuko-c.meowing.de',
  'https://api.qwkuns.me',
];

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  route: 'cobalt',
  resolution: 'source',
  fps: 30,
  cobaltInstances: [...DEFAULT_COBALT_INSTANCES],
  cobaltApiKey: '',
  bridgeUrl: 'http://127.0.0.1:8787',
  bridgeToken: '',
};

export const ROUTE_LABELS: Record<ExportRoute, string> = {
  cobalt: 'Arquivo via cobalt + render local (ffmpeg.wasm)',
  capture: 'Captura de tela (gravação do preview em tempo real)',
  bridge: 'Ponte local (yt-dlp + ffmpeg)',
};

export const ROUTE_SHORT_LABELS: Record<ExportRoute, string> = {
  cobalt: 'cobalt + render local',
  capture: 'Captura de tela',
  bridge: 'Ponte local',
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function normalizeRoute(v: unknown): ExportRoute {
  return v === 'cobalt' || v === 'capture' || v === 'bridge' ? v : DEFAULT_EXPORT_SETTINGS.route;
}

function normalizeResolution(v: unknown): ExportResolution {
  return v === 'source' || v === '1080' || v === '720' || v === '480' ? v : DEFAULT_EXPORT_SETTINGS.resolution;
}

function normalizeFps(v: unknown): ExportFps {
  return v === 'source' || v === 30 || v === 24 ? v : DEFAULT_EXPORT_SETTINGS.fps;
}

function normalizeInstances(v: unknown): string[] {
  if (!Array.isArray(v)) return [...DEFAULT_COBALT_INSTANCES];
  const list = v.filter((x): x is string => typeof x === 'string' && x.startsWith('https://')).map((x) => x.replace(/\/+$/, ''));
  return list.length > 0 ? list : [...DEFAULT_COBALT_INSTANCES];
}

function normalizeString(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Lê as configurações de exportação; devolve defaults se ausente/corrompido. */
export function loadExportSettings(): ExportSettings {
  try {
    const raw = localStorage.getItem(LS_EXPORT);
    if (!raw) return { ...DEFAULT_EXPORT_SETTINGS, cobaltInstances: [...DEFAULT_COBALT_INSTANCES] };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) throw new Error('shape');
    return {
      route: normalizeRoute(parsed.route),
      resolution: normalizeResolution(parsed.resolution),
      fps: normalizeFps(parsed.fps),
      cobaltInstances: normalizeInstances(parsed.cobaltInstances),
      cobaltApiKey: normalizeString(parsed.cobaltApiKey),
      bridgeUrl: normalizeString(parsed.bridgeUrl) || DEFAULT_EXPORT_SETTINGS.bridgeUrl,
      bridgeToken: normalizeString(parsed.bridgeToken),
    };
  } catch {
    return { ...DEFAULT_EXPORT_SETTINGS, cobaltInstances: [...DEFAULT_COBALT_INSTANCES] };
  }
}

export function saveExportSettings(settings: ExportSettings): void {
  try {
    localStorage.setItem(LS_EXPORT, JSON.stringify(settings));
  } catch {
    // não bloqueia a exportação se o armazenamento falhar
  }
}