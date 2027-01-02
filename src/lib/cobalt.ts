/**
 * Cliente da API cobalt (contrato oficial: GET / para infos da instância, POST / para processar links).
 * Auth opcional por API-Key ("Authorization: Api-Key <key>"). Instâncias públicas podem exigir
 * jwt do Turnstile; nesse caso o código de erro é mapeado para orientação humana.
 */

export interface CobaltInfo {
  version: string;
  url: string;
  turnstileSitekey?: string;
  services: string[];
}

export interface CobaltTunnel {
  url: string;
  filename: string;
}

export type CobaltResponse =
  | { status: 'tunnel'; url: string; filename: string }
  | { status: 'local-processing'; tunnels: CobaltTunnel[] }
  | { status: 'redirect'; url: string }
  | { status: 'picker' }
  | { status: 'error'; code: string; context?: Record<string, unknown> };

export interface CobaltProcessOptions {
  apiKey?: string;
  videoQuality?: string;
  downloadMode?: string;
  signal?: AbortSignal;
}

export function normalizeCobaltBase(base: string): string {
  return base.trim().replace(/\/+$/, '');
}

/** Mensagem humana para códigos de erro conhecidos do cobalt. */
export function describeCobaltCode(code: string): string {
  switch (code) {
    case 'error.api.auth.jwt.missing':
    case 'error.api.auth.jwt.invalid':
    case 'error.api.auth.jwt.expired':
      return 'Esta instância exige verificação anti-bot (Turnstile). Use uma API Key de instância própria, aponte para uma instância que permita API Key, ou exporte pela Captura de tela.';
    case 'error.api.link.invalid':
      return 'Link inválido ou não suportado pela instância.';
    case 'error.api.rate.limit':
      return 'Limite de requisições desta instância atingido. Tente mais tarde ou use outra instância.';
    case 'error.api.service.disabled':
      return 'Este serviço está desativado na instância.';
    default:
      return `A instância cobalt retornou o erro "${code}".`;
  }
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`Resposta não-JSON da instância (HTTP ${res.status}).`);
  }
}

/** GET / — infos da instância (versão, serviços, presença de Turnstile). Lança em falha de rede/HTTP. */
export async function fetchInstanceInfo(base: string, signal?: AbortSignal): Promise<CobaltInfo> {
  const res = await fetch(`${normalizeCobaltBase(base)}/`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ao consultar a instância.`);
  const data = (await readJson(res)) as Record<string, unknown>;
  const cobalt = data.cobalt;
  if (typeof cobalt !== 'object' || cobalt === null) throw new Error('Resposta sem o campo "cobalt" (não é uma API cobalt?).');
  const c = cobalt as Record<string, unknown>;
  const services = Array.isArray(c.services) ? c.services.filter((s): s is string => typeof s === 'string') : [];
  return {
    version: typeof c.version === 'string' ? c.version : '?',
    url: typeof c.url === 'string' ? c.url : normalizeCobaltBase(base),
    turnstileSitekey: typeof c.turnstileSitekey === 'string' ? c.turnstileSitekey : undefined,
    services,
  };
}

/** POST / — processa um link. Retorna a resposta do cobalt (tunnel/local-processing/redirect/picker/error). */
export async function processUrl(base: string, videoUrl: string, opts: CobaltProcessOptions = {}): Promise<CobaltResponse> {
  const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (opts.apiKey) headers.Authorization = `Api-Key ${opts.apiKey}`;
  const res = await fetch(`${normalizeCobaltBase(base)}/`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      url: videoUrl,
      videoQuality: opts.videoQuality ?? '1080',
      downloadMode: opts.downloadMode ?? 'auto',
    }),
    signal: opts.signal,
  });
  const data = (await readJson(res)) as Record<string, unknown>;
  const status = typeof data.status === 'string' ? data.status : '';
  switch (status) {
    case 'tunnel': {
      const url = typeof data.url === 'string' ? data.url : '';
      const filename = typeof data.filename === 'string' ? data.filename : 'video.mp4';
      if (!url) throw new Error('Resposta tunnel sem url.');
      return { status: 'tunnel', url, filename };
    }
    case 'local-processing': {
      const tunnelsRaw = Array.isArray(data.tunnels) ? data.tunnels : [];
      const tunnels: CobaltTunnel[] = tunnelsRaw
        .filter((t): t is Record<string, unknown> => typeof t === 'object' && t !== null)
        .map((t) => ({ url: typeof t.url === 'string' ? t.url : '', filename: typeof t.filename === 'string' ? t.filename : 'part.bin' }))
        .filter((t) => t.url);
      if (tunnels.length === 0) throw new Error('Resposta local-processing sem tunnels válidos.');
      return { status: 'local-processing', tunnels };
    }
    case 'redirect': {
      const url = typeof data.url === 'string' ? data.url : '';
      if (!url) throw new Error('Resposta redirect sem url.');
      return { status: 'redirect', url };
    }
    case 'picker':
      return { status: 'picker' };
    case 'error': {
      const err = (typeof data.error === 'object' && data.error !== null ? data.error : {}) as Record<string, unknown>;
      const code = typeof err.code === 'string' ? err.code : 'erro desconhecido';
      const context = typeof err.context === 'object' && err.context !== null ? (err.context as Record<string, unknown>) : undefined;
      return { status: 'error', code, context };
    }
    default:
      throw new Error(`Resposta com status inesperado ("${status}").`);
  }
}

/** Baixa um tunnel com progresso opcional (Content-Length). Retorna o blob completo. */
export async function downloadWithProgress(
  url: string,
  onRatio: (ratio: number | null) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} ao baixar o arquivo.`);
  const total = Number(res.headers.get('Content-Length'));
  const hasLength = Number.isFinite(total) && total > 0;
  if (!res.body || !hasLength) {
    const blob = await res.blob();
    onRatio(null);
    return blob;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.length;
      onRatio(Math.min(1, received / total));
    }
  }
  return new Blob(chunks as BlobPart[]);
}