import { useState, type ReactElement } from 'react';
import { useStore } from '../store';
import { fetchInstanceInfo, normalizeCobaltBase, type CobaltInfo } from '../lib/cobalt';

interface TestResult {
  url: string;
  info?: CobaltInfo;
  error?: string;
}

/** Ajustes da rota cobalt: instâncias, API Key e teste de conexão. */
export default function CobaltSettings(): ReactElement {
  const settings = useStore((s) => s.exportSettings);
  const updateExportSettings = useStore((s) => s.updateExportSettings);
  const [results, setResults] = useState<TestResult[] | null>(null);
  const [testing, setTesting] = useState(false);

  const setInstances = (next: string[]): void => updateExportSettings({ cobaltInstances: next });

  const updateInstance = (idx: number, value: string): void => {
    const next = [...settings.cobaltInstances];
    next[idx] = value;
    setInstances(next);
  };

  const removeInstance = (idx: number): void => {
    setInstances(settings.cobaltInstances.filter((_, i) => i !== idx));
  };

  const addInstance = (): void => {
    setInstances([...settings.cobaltInstances, 'https://']);
  };

  const testAll = async (): Promise<void> => {
    if (testing) return;
    setTesting(true);
    setResults(null);
    const targets = settings.cobaltInstances.map(normalizeCobaltBase).filter((u) => u.startsWith('https://')).slice(0, 5);
    const out: TestResult[] = [];
    for (const url of targets) {
      try {
        const info = await fetchInstanceInfo(url);
        out.push({ url, info });
      } catch (err) {
        out.push({ url, error: err instanceof Error ? err.message : String(err) });
      }
    }
    setResults(out);
    setTesting(false);
  };

  const inputCls =
    'w-full rounded-lg border border-line bg-panel-2 px-2.5 py-1.5 text-xs text-fg placeholder:text-muted focus:border-lime focus:outline-none';

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-panel-2 p-2.5" data-testid="cobalt-settings">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Ajustes da rota cobalt</p>
      <p className="text-xs text-muted">
        Instâncias públicas atuais podem exigir verificação anti-bot (Turnstile). Com uma API Key de instância própria, a rota completa
        funciona. Cada instância é testada em ordem; a primeira que aceitar o link será usada.
      </p>

      <div className="flex flex-col gap-1.5">
        {settings.cobaltInstances.map((inst, idx) => (
          <div key={idx} className="flex gap-1.5">
            <input
              className={inputCls}
              value={inst}
              data-testid={`cobalt-instance-${idx}`}
              onChange={(e) => updateInstance(idx, e.target.value)}
              placeholder="https://instancia-cobalt"
              aria-label={`Instância cobalt ${idx + 1}`}
            />
            {settings.cobaltInstances.length > 1 && (
              <button
                type="button"
                data-testid={`cobalt-remove-instance-${idx}`}
                onClick={() => removeInstance(idx)}
                className="shrink-0 rounded-lg border border-line px-2 text-xs text-muted hover:border-red hover:text-red"
                aria-label={`Remover instância ${idx + 1}`}
              >
                Remover
              </button>
            )}
          </div>
        ))}
        <button type="button" data-testid="cobalt-add-instance" onClick={addInstance} className="self-start rounded-lg border border-line px-2 py-1 text-xs hover:border-lime">
          + Adicionar instância
        </button>
      </div>

      <label className="flex flex-col gap-1 text-xs text-muted">
        API Key (opcional)
        <input
          type="password"
          className={inputCls}
          value={settings.cobaltApiKey}
          data-testid="cobalt-api-key"
          onChange={(e) => updateExportSettings({ cobaltApiKey: e.target.value })}
          placeholder="Api-Key da sua instância"
          autoComplete="off"
        />
      </label>

      <button
        type="button"
        data-testid="cobalt-test-connection"
        onClick={testAll}
        disabled={testing}
        className="self-start rounded-lg border border-line px-2.5 py-1.5 text-xs hover:border-lime disabled:opacity-50"
      >
        {testing ? 'Testando…' : 'Testar conexão'}
      </button>

      {results && (
        <ul className="flex flex-col gap-1" data-testid="cobalt-results">
          {results.map((r, idx) => (
            <li key={r.url} data-testid={`cobalt-result-${idx}`} className="rounded-lg border border-line p-2 text-xs">
              <span className="block truncate font-mono text-muted">{r.url}</span>
              {r.info ? (
                <span className="text-fg">
                  v{r.info.version} · {r.info.services.includes('youtube') ? 'suporta YouTube' : 'sem YouTube nos serviços'}
                  {r.info.turnstileSitekey ? ' · exige Turnstile (use API Key)' : ' · sem Turnstile'}
                </span>
              ) : (
                <span className="text-red">{r.error}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}