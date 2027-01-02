import { useStore } from '../store';
import { toEdl } from '../edl';

/** Painel EDL: editável manualmente ou por agente; "Aplicar EDL" valida e aplica. */
export default function EdlPanel() {
  const edlText = useStore((s) => s.edlText);
  const edlErrors = useStore((s) => s.edlErrors);
  const setEdlText = useStore((s) => s.setEdlText);
  const applyEdlText = useStore((s) => s.applyEdlText);
  const project = useStore((s) => s.project);

  return (
    <div className="flex h-full flex-col gap-2" data-testid="panel-edl">
      <p className="text-xs text-muted">
        EDL JSON (schema v1). Você ou um agente de IA editam este texto; clique em <strong>Aplicar EDL</strong> para
        validar campo a campo e montar o remix.
      </p>
      <textarea
        data-testid="edl-textarea"
        value={edlText}
        onChange={(e) => setEdlText(e.target.value)}
        spellCheck={false}
        aria-label="EDL do remix em JSON"
        className="min-h-[240px] flex-1 resize-y rounded-lg border border-line bg-panel-2 p-2 font-mono text-xs leading-relaxed outline-none focus:border-lime"
      />
      {edlErrors.length > 0 && (
        <ul
          data-testid="edl-errors"
          role="alert"
          className="max-h-32 overflow-y-auto scrollbar-thin rounded-lg border border-red/40 bg-red/10 p-2 text-xs text-red"
        >
          {edlErrors.map((e) => (
            <li key={e} className="break-words">
              • {e}
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          data-testid="btn-apply-edl"
          onClick={() => applyEdlText(edlText)}
          className="flex-1 rounded-lg bg-lime px-3 py-2 text-sm font-semibold text-lime-ink hover:brightness-110"
        >
          Aplicar EDL
        </button>
        <button
          type="button"
          data-testid="btn-edl-reset"
          onClick={() => setEdlText(JSON.stringify(toEdl(project), null, 2))}
          className="rounded-lg border border-line px-3 py-2 text-sm hover:border-lime"
          title="Descarta edições e restaura o EDL do projeto atual"
        >
          Restaurar
        </button>
      </div>
    </div>
  );
}