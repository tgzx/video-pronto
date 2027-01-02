import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useStore } from '../store';
import { ROUTE_LABELS, ROUTE_SHORT_LABELS, type ExportFps, type ExportResolution, type ExportRoute } from '../lib/export-settings';
import { getExportRunner, type ExportResult } from '../lib/export-runners';
import { buildCreditsFile, type ReportContext } from '../lib/report';
import { slugify } from '../lib/util';
import CobaltSettings from './CobaltSettings';
import BridgeSettings from './BridgeSettings';
import '../lib/capture'; // registra o runner da rota "capture" (efeito colateral)
import '../lib/bridge'; // registra o runner da rota "bridge" (efeito colateral)
import { transcodeToMp4 } from '../lib/render-wasm'; // registra o runner da rota "cobalt" (efeito colateral)

type Phase = 'form' | 'running' | 'error' | 'done';

const ROUTE_HINTS: Record<ExportRoute, string> = {
  cobalt: 'Baixa o arquivo por uma instância cobalt e renderiza localmente com ffmpeg.wasm. Requer instância própria ou API Key — as instâncias públicas atuais exigem Turnstile.',
  capture: 'Grava a reprodução do remix na tela em tempo real, sem instalação. Qualidade limitada pelo player e pela tela; o arquivo sai em WebM.',
  bridge: 'Renderiza no seu computador com o servidor local (yt-dlp + ffmpeg). Requer a ponte rodando em 127.0.0.1:8787.',
};

const RESOLUTIONS: Array<{ value: ExportResolution; label: string }> = [
  { value: 'source', label: 'Fonte (original)' },
  { value: '1080', label: '1080p' },
  { value: '720', label: '720p' },
  { value: '480', label: '480p' },
];

const FPS_OPTIONS: Array<{ value: ExportFps; label: string }> = [
  { value: 'source', label: 'Fonte' },
  { value: 30, label: '30 fps' },
  { value: 24, label: '24 fps' },
];

function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Modal de exportação: rota, resolução, fps, nome, progresso por etapa, cancelar e resultados. */
export default function ExportModal(): ReactElement | null {
  const open = useStore((s) => s.exportOpen);
  const project = useStore((s) => s.project);
  const settings = useStore((s) => s.exportSettings);
  const updateExportSettings = useStore((s) => s.updateExportSettings);
  const closeExport = useStore((s) => s.closeExport);
  const showToast = useStore((s) => s.showToast);
  const markExported = useStore((s) => s.markExported);

  const [phase, setPhase] = useState<Phase>('form');
  const [stage, setStage] = useState('');
  const [ratio, setRatio] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState<ExportResult | null>(null);
  const [name, setName] = useState('');
  const [converting, setConverting] = useState(false);
  const [bridgeOnline, setBridgeOnline] = useState<boolean | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<Element | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const convertCtrlRef = useRef<AbortController | null>(null);
  const runningRef = useRef(false);

  const runner = getExportRunner(settings.route);

  // reset ao abrir + gerenciamento de foco
  useEffect(() => {
    if (!open) return;
    triggerRef.current = document.activeElement;
    const base = slugify(project.video.title || project.name || 'remix');
    setName(`${base}-remix`);
    setPhase('form');
    setStage('');
    setRatio(null);
    setErrorMsg('');
    setResult(null);
    setConverting(false);
    setBridgeOnline(null);
    const t = window.setTimeout(() => dialogRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // restaura o foco ao fechar
  useEffect(() => {
    if (open) return;
    const el = triggerRef.current;
    if (el instanceof HTMLElement) el.focus();
    runningRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    convertCtrlRef.current?.abort();
    convertCtrlRef.current = null;
  }, [open]);

  const cancel = useCallback((): void => {
    abortRef.current?.abort();
    abortRef.current = null;
    runningRef.current = false;
    setPhase('form');
    showToast('Exportação cancelada.');
  }, [showToast]);

  // Esc fecha/cancela; Tab fica preso no diálogo
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (runningRef.current) cancel();
        closeExport();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || active === dialogRef.current) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, cancel, closeExport]);

  if (!open) return null;

  const bridgeOffline = settings.route === 'bridge' && bridgeOnline === false;

  const creditsText = (): string => {
    const ctx: ReportContext = {
      project,
      duration: 0,
      qualityLevels: [],
      playerError: null,
      hashOmitted: false,
      exportRoute: ROUTE_LABELS[settings.route],
    };
    return buildCreditsFile(ctx, ROUTE_LABELS[settings.route]);
  };

  const start = async (): Promise<void> => {
    if (!runner || runningRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    runningRef.current = true;
    setPhase('running');
    setStage('Preparando…');
    setRatio(null);
    const baseName = name.trim() || `${slugify(project.video.title || project.name || 'remix')}-remix`;
    try {
      const res = await runner({
        settings,
        project,
        resolution: settings.resolution,
        fps: settings.fps,
        baseName,
        onStage: (s, r) => {
          setStage(s);
          setRatio(r);
        },
        signal: controller.signal,
      });
      setResult(res);
      setPhase('done');
      markExported(settings.route);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        setPhase('form');
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setPhase('error');
    } finally {
      runningRef.current = false;
      abortRef.current = null;
    }
  };

  /** Converte o WebM da Captura para MP4 (ffmpeg.wasm) e substitui o resultado. */
  const convertToMp4 = async (): Promise<void> => {
    if (!result || result.ext !== 'webm' || converting) return;
    const controller = new AbortController();
    convertCtrlRef.current = controller;
    setConverting(true);
    setStage('Convertendo para MP4…');
    try {
      const mp4 = await transcodeToMp4(result.blob, (s) => setStage(s), controller.signal);
      setResult({ blob: mp4, ext: 'mp4', fileName: `${result.fileName.replace(/\.webm$/, '')}.mp4` });
      showToast('Vídeo convertido para MP4.');
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
      showToast(`Falha na conversão: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setConverting(false);
      convertCtrlRef.current = null;
    }
  };

  const inputCls =
    'w-full rounded-lg border border-line bg-panel-2 px-2.5 py-1.5 text-sm text-fg placeholder:text-muted focus:border-lime focus:outline-none';
  const btn = 'rounded-lg border border-line px-2.5 py-1.5 text-xs hover:border-lime';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center"
      data-testid="export-overlay"
      onClick={() => {
        if (runningRef.current) cancel();
        closeExport();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        tabIndex={-1}
        data-testid="export-modal"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-line bg-panel p-4 shadow-2xl scrollbar-thin focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="export-title" className="text-base font-semibold text-fg">
            Exportar vídeo
          </h2>
          <button type="button" data-testid="export-close" onClick={closeExport} className={btn} aria-label="Fechar exportação">
            Fechar
          </button>
        </div>

        {phase === 'form' && (
          <div className="mt-3 flex flex-col gap-3">
            <fieldset data-testid="export-route-group">
              <legend className="text-xs font-semibold uppercase tracking-wide text-muted">Rota de exportação</legend>
              <div className="mt-2 flex flex-col gap-2">
                {(Object.keys(ROUTE_LABELS) as ExportRoute[]).map((route) => (
                  <label
                    key={route}
                    data-testid={`export-route-${route}`}
                    className={`flex cursor-pointer gap-2 rounded-lg border p-2.5 text-sm ${
                      settings.route === route ? 'border-lime bg-panel-2' : 'border-line hover:border-muted'
                    }`}
                  >
                    <input
                      type="radio"
                      name="export-route"
                      value={route}
                      checked={settings.route === route}
                      onChange={() => updateExportSettings({ route })}
                      className="mt-1 accent-lime"
                    />
                    <span>
                      <span className="font-medium text-fg">{ROUTE_LABELS[route]}</span>
                      <span className="mt-0.5 block text-xs text-muted">{ROUTE_HINTS[route]}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            {settings.route === 'cobalt' && <CobaltSettings />}
            {settings.route === 'bridge' && <BridgeSettings onOnlineChange={setBridgeOnline} />}

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-xs text-muted">
                Resolução
                <select
                  data-testid="export-resolution"
                  className={inputCls}
                  value={settings.resolution}
                  onChange={(e) => updateExportSettings({ resolution: e.target.value as ExportResolution })}
                >
                  {RESOLUTIONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted">
                FPS
                <select
                  data-testid="export-fps"
                  className={inputCls}
                  value={String(settings.fps)}
                  onChange={(e) =>
                    updateExportSettings({ fps: e.target.value === 'source' ? 'source' : (Number(e.target.value) as ExportFps) })
                  }
                >
                  {FPS_OPTIONS.map((f) => (
                    <option key={String(f.value)} value={String(f.value)}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1 text-xs text-muted">
              Nome do arquivo
              <input
                data-testid="export-name"
                className={inputCls}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="meu-remix"
                maxLength={80}
              />
            </label>

            <p data-testid="export-content-id" className="rounded-lg border border-red/40 bg-red/10 p-2 text-xs text-red">
              Aviso: distribuir o remix pode gerar reclamação de Content ID. Confira os direitos do vídeo original antes de publicar.
            </p>

            {!runner && (
              <p data-testid="export-runner-missing" className="rounded-lg border border-line bg-panel-2 p-2 text-xs text-muted">
                O renderizador desta rota ainda não está integrado nesta versão. Outros modos podem estar disponíveis.
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-testid="export-start"
                onClick={start}
                disabled={!runner || bridgeOffline}
                title={bridgeOffline ? 'Ponte local offline — inicie o servidor (node server/bridge.ts) ou teste a conexão acima.' : undefined}
                className="rounded-lg bg-lime px-3 py-1.5 text-sm font-semibold text-lime-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                Exportar
              </button>
            </div>
          </div>
        )}

        {phase === 'running' && (
          <div className="mt-3 flex flex-col gap-3" data-testid="export-running">
            <p className="text-sm text-fg" data-testid="export-stage">
              {stage || 'Trabalhando…'}
            </p>
            {ratio !== null && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-panel-2" role="progressbar" aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100} data-testid="export-progressbar">
                <div className="h-full bg-lime transition-[width]" style={{ width: `${Math.round(ratio * 100)}%` }} />
              </div>
            )}
            <div className="flex justify-end">
              <button type="button" data-testid="export-cancel" onClick={cancel} className={`${btn} border-red/60 text-red hover:border-red`}>
                Cancelar
              </button>
            </div>
          </div>
        )}

        {phase === 'error' && (
          <div className="mt-3 flex flex-col gap-3" data-testid="export-error">
            <p className="rounded-lg border border-red/40 bg-red/10 p-2 text-sm text-red" data-testid="export-error-msg">
              {errorMsg}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" data-testid="export-retry" onClick={() => setPhase('form')} className={btn}>
                Voltar
              </button>
            </div>
          </div>
        )}

        {phase === 'done' && result && (
          <div className="mt-3 flex flex-col gap-3" data-testid="export-done">
            <p className="text-sm text-fg">
              Exportação concluída: <strong>{result.fileName}</strong> ({ROUTE_SHORT_LABELS[settings.route]}).
            </p>
            {result.ext === 'webm' && (
              <div className="flex flex-col gap-1 rounded-lg border border-line bg-panel-2 p-2 text-xs text-muted" data-testid="export-convert-hint">
                <span>
                  A Captura de tela gera WebM. Converta para MP4 se o seu destino não aceitar WebM (a conversão roda no seu
                  navegador e pode demorar).
                </span>
                <button
                  type="button"
                  data-testid="export-convert-mp4"
                  onClick={() => void convertToMp4()}
                  disabled={converting}
                  className="self-start rounded-lg border border-line px-2.5 py-1 text-xs text-fg hover:border-lime disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {converting ? 'Convertendo…' : 'Converter para MP4'}
                </button>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                data-testid="export-download-credits"
                onClick={() => triggerDownload(new Blob([creditsText()], { type: 'text/plain;charset=utf-8' }), `${result.fileName.replace(/\.(mp4|webm)$/, '')}-creditos.txt`)}
                className={btn}
              >
                Baixar créditos (.txt)
              </button>
              <button
                type="button"
                data-testid="export-download-video"
                onClick={() => triggerDownload(result.blob, result.fileName)}
                className="rounded-lg bg-lime px-3 py-1.5 text-sm font-semibold text-lime-ink"
              >
                Baixar vídeo
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}