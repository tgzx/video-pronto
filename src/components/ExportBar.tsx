import { useRef, type ChangeEvent } from 'react';
import { useStore } from '../store';
import { copyText } from '../lib/clipboard';
import { buildCredits, buildReport, buildShareLink, type ReportContext } from '../lib/report';
import { ROUTE_SHORT_LABELS } from '../lib/export-settings';

/** Barra de ações copiáveis: exportar vídeo, EDL, créditos, link, relatório, exportar/importar JSON. */
export default function ExportBar() {
  const project = useStore((s) => s.project);
  const duration = useStore((s) => s.duration);
  const qualityLevels = useStore((s) => s.qualityLevels);
  const playerError = useStore((s) => s.playerError);
  const hashOmitted = useStore((s) => s.hashOmitted);
  const showToast = useStore((s) => s.showToast);
  const importProjectJson = useStore((s) => s.importProjectJson);
  const exportProjectJson = useStore((s) => s.exportProjectJson);
  const openExport = useStore((s) => s.openExport);
  const lastExport = useStore((s) => s.lastExport);
  const fileRef = useRef<HTMLInputElement>(null);

  const ctx: ReportContext = {
    project,
    duration,
    qualityLevels,
    playerError,
    hashOmitted,
    exportRoute: lastExport ? ROUTE_SHORT_LABELS[lastExport.route] : null,
  };

  const copy = async (text: string, label: string): Promise<void> => {
    if (!text) {
      showToast(`Nada para copiar em "${label}".`);
      return;
    }
    const ok = await copyText(text);
    showToast(ok ? `${label} copiado.` : `Não foi possível copiar ${label.toLowerCase()}.`);
  };

  const doExport = (): void => {
    const blob = new Blob([exportProjectJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.replace(/[^\w-]+/g, '-').toLowerCase() || 'remix'}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const onImport = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const text = await f.text();
      importProjectJson(text);
    } catch {
      showToast('Falha ao ler o arquivo.');
    }
  };

  const btn = 'rounded-lg border border-line px-2.5 py-1.5 text-xs hover:border-lime';

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="export-bar">
      <button
        type="button"
        data-testid="btn-export-video"
        onClick={openExport}
        className="rounded-lg bg-lime px-2.5 py-1.5 text-xs font-semibold text-lime-ink hover:brightness-95"
      >
        Exportar vídeo
      </button>
      <span className="h-5 w-px bg-line" aria-hidden="true" />
      <button type="button" data-testid="btn-copy-edl" onClick={() => copy(exportProjectJson(), 'EDL')} className={btn}>
        Copiar EDL
      </button>
      <button type="button" data-testid="btn-copy-credits" onClick={() => copy(buildCredits(ctx), 'Créditos')} className={btn}>
        Copiar créditos
      </button>
      <button type="button" data-testid="btn-copy-link" onClick={() => copy(buildShareLink(ctx), 'Link')} className={btn}>
        Copiar link
      </button>
      <button type="button" data-testid="btn-copy-report" onClick={() => copy(buildReport(ctx), 'Relatório')} className={btn}>
        Copiar relatório
      </button>
      <span className="h-5 w-px bg-line" aria-hidden="true" />
      <button type="button" data-testid="btn-export-json" onClick={doExport} className={btn}>
        Exportar JSON
      </button>
      <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" data-testid="import-file" onChange={onImport} />
      <button type="button" data-testid="btn-import-json" onClick={() => fileRef.current?.click()} className={btn}>
        Importar JSON
      </button>
    </div>
  );
}