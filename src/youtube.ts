/** Integração com o YouTube: parsing de URLs, oEmbed e IFrame Player API oficial. */
import type { PlayerErrorInfo } from './types';

export interface VideoMeta {
  id: string;
  title?: string;
  channel?: string;
  thumb?: string;
}

export type ParseResult = { ok: true; id: string; startAt?: number } | { ok: false; error: string };

/** Aceita: ID cru (11 chars), watch?v=, youtu.be/, /shorts/, /embed/, /live/ — com t= opcional. */
export function parseVideoInput(input: string): ParseResult {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, error: 'Cole um link do YouTube ou um ID de 11 caracteres.' };

  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return { ok: true, id: trimmed };

  let url: URL;
  try {
    url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
  } catch {
    return { ok: false, error: 'Link não reconhecido. Use watch?v=, youtu.be/, /shorts/, /embed/ ou um ID de 11 caracteres.' };
  }

  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  if (host !== 'youtube.com' && host !== 'www.youtube.com' && host !== 'youtu.be' && host !== 'music.youtube.com') {
    return { ok: false, error: 'Domínio não é do YouTube. Use um link do YouTube.' };
  }

  let id: string | null = null;
  const path = url.pathname;
  if (host === 'youtu.be') {
    id = path.slice(1).split('/')[0] || null;
  } else if (path.startsWith('/watch')) {
    id = url.searchParams.get('v');
  } else {
    const m = path.match(/^\/(shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
    if (m) id = m[2];
  }

  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
    return { ok: false, error: 'Não encontrei o ID do vídeo neste link.' };
  }

  let startAt: number | undefined;
  const t = url.searchParams.get('t') ?? url.searchParams.get('start') ?? url.hash.match(/t=(\d+)/)?.[1];
  if (t) {
    const sec = /^\d+$/.test(t) ? Number(t) : parseHms(t);
    if (Number.isFinite(sec) && sec >= 0) startAt = sec;
  }

  return { ok: true, id, ...(startAt !== undefined ? { startAt } : {}) };
}

function parseHms(t: string): number {
  const parts = t.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return NaN;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

/** oEmbed do YouTube (CORS habilitado). Sem chave; funciona offline? Não — exige rede. */
export async function fetchOEmbed(id: string, signal?: AbortSignal): Promise<VideoMeta> {
  const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`;
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? 'Vídeo não encontrado, privado ou removido.'
        : `Falha ao obter metadados (HTTP ${res.status}).`,
    );
  }
  const data = (await res.json()) as { title?: unknown; author_name?: unknown; thumbnail_url?: unknown };
  return {
    id,
    title: typeof data.title === 'string' ? data.title : undefined,
    channel: typeof data.author_name === 'string' ? data.author_name : undefined,
    thumb: typeof data.thumbnail_url === 'string' ? data.thumbnail_url : undefined,
  };
}

/** Subconjunto tipado da IFrame Player API que usamos. */
export interface YouTubePlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  setPlaybackRate(rate: number): void;
  mute(): void;
  unMute(): void;
  setVolume(volume: number): void;
  getVolume(): number;
  getDuration(): number;
  getCurrentTime(): number;
  getVideoLoadedFraction(): number;
  getAvailableQualityLevels(): string[];
  destroy(): void;
}

interface YouTubePlayerOptions {
  videoId: string;
  width: string;
  height: string;
  playerVars: Record<string, string | number>;
  events: {
    onReady?: (ev: { target: YouTubePlayer }) => void;
    onStateChange?: (ev: { target: YouTubePlayer; data: number }) => void;
    onError?: (ev: { target: YouTubePlayer; data: number }) => void;
  };
}

interface YTNamespace {
  Player: new (el: HTMLElement, opts: YouTubePlayerOptions) => YouTubePlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<YTNamespace> | null = null;

/** Carrega a IFrame Player API oficial uma única vez. */
export function loadIframeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise<YTNamespace>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      apiPromise = null;
      reject(new Error('Tempo esgotado ao carregar a IFrame Player API do YouTube.'));
    }, 15000);
    window.onYouTubeIframeAPIReady = () => {
      if (settled || !window.YT) return;
      settled = true;
      clearTimeout(timer);
      resolve(window.YT);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      apiPromise = null;
      reject(new Error('Falha ao carregar a IFrame Player API do YouTube. Verifique sua conexão.'));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}

/** Cria o player oficial dentro do host informado. */
export function createPlayer(
  host: HTMLElement,
  videoId: string,
  handlers: {
    onReady?: () => void;
    onStateChange?: (state: number) => void;
    onError?: (info: PlayerErrorInfo) => void;
  },
): YouTubePlayer {
  const YT = window.YT;
  if (!YT) throw new Error('IFrame Player API não carregada.');
  const player = new YT.Player(host, {
    videoId,
    width: '100%',
    height: '100%',
    playerVars: {
      origin: window.location.origin,
      playsinline: 1,
      rel: 0,
      modestbranding: 1,
      iv_load_policy: 3,
    },
    events: {
      onReady: () => handlers.onReady?.(),
      onStateChange: (ev) => handlers.onStateChange?.(ev.data),
      onError: (ev) => handlers.onError?.(describePlayerError(ev.data)),
    },
  });
  return player;
}

/** Estados do player (constantes da API). */
export const PLAYER_STATE = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const;

/** Mensagens claras para os erros comuns do player, incluindo embed desativado. */
export function describePlayerError(code: number): PlayerErrorInfo {
  switch (code) {
    case 2:
      return { code, message: 'Parâmetro de vídeo inválido. Verifique o ID.' };
    case 5:
      return { code, message: 'Erro no player HTML5 do YouTube. Tente recarregar a página.' };
    case 100:
      return { code, message: 'Vídeo não encontrado (removido ou privado).' };
    case 101:
    case 150:
      return {
        code,
        message: 'O dono deste vídeo desativou a reprodução incorporada em outros sites.',
        link: 'https://www.youtube.com/hashtag/embedding_disabled',
      };
    default:
      return { code, message: `O player do YouTube retornou um erro (código ${code}).` };
  }
}

/** Resolución estimada a partir dos níveis de qualidade disponíveis. */
export function estimateResolution(levels: string[]): string {
  const order: Array<[string, string]> = [
    ['hd1080', '1080p'],
    ['hd720', '720p'],
    ['large', '480p'],
    ['medium', '360p'],
    ['small', '240p'],
    ['tiny', '144p'],
  ];
  for (const [level, label] of order) {
    if (levels.includes(level)) return label;
  }
  return 'não informada';
}