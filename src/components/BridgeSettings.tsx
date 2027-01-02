import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useStore } from '../store';
import { bridgeHealth, type BridgeHealth } from '../lib/bridge';

type TestState =
  | { kind: 'idle' }
  | { kind: 'testing' }
  | { kind: 'online'; health: BridgeHealth }
  | { kind: 'offline'; message: string };

interface BridgeSettingsProps {
  /** informa ao modal se a ponte está online/offline (null = não testado) para habilitar o início */
  onOnlineChange?: (online: boolean | null) => void;
}

/** Seção "Ponte local" da exportação: endereço, token e teste de conexão via /health. */
export default function BridgeSettings({ onOnlineChange }: BridgeSettingsProps): ReactElement {
  const settings = useStore((s) => s.exportSettings);
  const updateExportSettings = useStore((s) => s.updateExportSettings);
  const [state, setState] = useState<TestState>({ kind: 'idle' });
  const debounceRef = useRef<number | null>(null);

  const test = useCallback(
    async (url: string, token: string): Promise<void> => {
      setState({ kind: 'testing' });
      try {
        const health = await bridgeHealth(url, token);
        setState({ kind: 'online', health });
        onOnlineChange?.(true);
      } catch (err) {
        setState({ kind: 'offline', message: err instanceof Error ? err.message : String(err) });
        onOnlineChange?.(false);
      }
    },
    [onOnlineChange],
  );

  // teste automático ao montar (rota selecionada = ponte)
  useEffect(() => {
    void test(settings.bridgeUrl, settings.bridgeToken);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ao editar endereço/token: reinvalida o status e retesta com debounce
  const onFieldChange = (patch: { bridgeUrl?: string; bridgeToken?: string }): void => {
    updateExportSettings(patch);
    onOnlineChange?.(null);
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void test(patch.bridgeUrl ?? settings.bridgeUrl, patch.bridgeToken ?? settings.bridgeToken);
    }, 500);
  };

  useEffect(() => () => {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
  }, []);

  const inputCls =
    'w-full rounded-lg border border-line bg-panel-2 px-2.5 py-1.5 text-sm text-fg placeholder:text-muted focus:border-lime focus:outline-none';

  const binLine = (label: string, info?: { available: boolean; version: string | null }): string => {
    if (!info) return '';
    const short = info.version ? info.version.split('\n')[0].slice(0, 42) : '';
    return `${label}: ${info.available ? 'ok' : 'NÃO ENCONTRADO'}${short ? ` (${short})` : ''}`;
  };

  return (
    <fieldset className="flex flex-col gap-2 rounded-lg border border-line p-2.5" data-testid="bridge-settings">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted">Ponte local</legend>

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Endereço
          <input
            data-testid="bridge-url"
            className={inputCls}
            value={settings.bridgeUrl}
            onChange={(e) => onFieldChange({ bridgeUrl: e.target.value })}
            placeholder="http://127.0.0.1:8787"
            spellCheck={false}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Token (opcional)
          <input
            data-testid="bridge-token"
            className={inputCls}
            type="password"
            value={settings.bridgeToken}
            onChange={(e) => onFieldChange({ bridgeToken: e.target.value })}
            placeholder="X-Bridge-Token"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="bridge-test"
          onClick={() => void test(settings.bridgeUrl, settings.bridgeToken)}
          disabled={state.kind === 'testing'}
          className="rounded-lg border border-line px-2.5 py-1.5 text-xs text-fg hover:border-lime disabled:cursor-not-allowed disabled:opacity-50"
        >
          {state.kind === 'testing' ? 'Testando…' : 'Testar conexão'}
        </button>
        <span data-testid="bridge-status" role="status" aria-live="polite" className="text-xs">
          {state.kind === 'idle' && <span className="text-muted">Não testado.</span>}
          {state.kind === 'testing' && <span className="text-muted">Contatando a ponte…</span>}
          {state.kind === 'online' && (
            <span className="text-lime">
              Ponte online{state.health.ffmpeg?.available === false ? ' — ffmpeg ausente' : ''}
              {state.health.ytdlp?.available === false ? ' — yt-dlp ausente' : ''}.
            </span>
          )}
          {state.kind === 'offline' && <span className="text-red">{state.message}</span>}
        </span>
      </div>

      {state.kind === 'online' && (
        <p data-testid="bridge-binaries" className="text-xs text-muted">
          {binLine('ffmpeg', state.health.ffmpeg)}
          {' · '}
          {binLine('yt-dlp', state.health.ytdlp)}
        </p>
      )}

      {state.kind === 'offline' && (
        <p data-testid="bridge-help" className="rounded-lg border border-line bg-panel-2 p-2 text-xs text-muted">
          Inicie a ponte na pasta do projeto com <code className="text-fg">node server/bridge.ts</code> (requer ffmpeg e yt-dlp no
          PATH). Enquanto offline, a exportação pela ponte fica indisponível — as outras rotas funcionam normalmente.
        </p>
      )}
    </fieldset>
  );
}