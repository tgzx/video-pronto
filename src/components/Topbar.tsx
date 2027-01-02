import { useState } from 'react';
import { useStore, readProjects } from '../store';

export default function Topbar() {
  const project = useStore((s) => s.project);
  const renameProject = useStore((s) => s.renameProject);
  const newProject = useStore((s) => s.newProject);
  const duplicateProject = useStore((s) => s.duplicateProject);
  const deleteProject = useStore((s) => s.deleteProject);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const saved = Object.values(readProjects()).sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-ink/95 backdrop-blur">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-2 px-3 py-2">
        <a href="#/" className="flex items-center gap-2 font-bold" aria-label="Vídeo Pronto — início">
          <span className="inline-block h-5 w-5 rounded bg-lime" aria-hidden="true" />
          <span className="hidden sm:inline">
            Vídeo <span className="text-lime">Pronto</span>
          </span>
        </a>

        <label className="sr-only" htmlFor="input-rename">
          Nome do projeto
        </label>
        <input
          id="input-rename"
          data-testid="input-rename"
          type="text"
          value={project.name}
          onChange={(e) => renameProject(e.target.value)}
          className="w-40 min-w-0 rounded-lg border border-line bg-panel-2 px-2 py-1 text-sm outline-none focus:border-lime sm:w-56"
        />

        <div className="relative ml-auto flex items-center gap-2">
          <a href="#/agent" data-testid="link-agent-top" className="rounded-lg px-2 py-1 text-sm text-muted hover:text-fg">
            Agente
          </a>
          <button
            type="button"
            data-testid="btn-projects-menu"
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpen((v) => !v);
              setConfirmDelete(false);
            }}
            className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm hover:border-lime"
          >
            Projetos
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-full z-50 mt-1 w-72 rounded-xl border border-line bg-panel p-2 shadow-xl">
              <div className="flex gap-2">
                <button
                  type="button"
                  data-testid="btn-new-project"
                  onClick={() => {
                    newProject();
                    setMenuOpen(false);
                  }}
                  className="flex-1 rounded-lg bg-lime px-2 py-1.5 text-sm font-semibold text-lime-ink"
                >
                  Novo projeto
                </button>
                <button
                  type="button"
                  data-testid="btn-duplicate"
                  onClick={() => {
                    duplicateProject();
                  }}
                  className="flex-1 rounded-lg border border-line px-2 py-1.5 text-sm hover:border-lime"
                >
                  Duplicar
                </button>
                {confirmDelete ? (
                  <button
                    type="button"
                    data-testid="btn-confirm-delete-project"
                    onClick={() => {
                      deleteProject(project.id);
                      setMenuOpen(false);
                      setConfirmDelete(false);
                    }}
                    className="flex-1 rounded-lg border border-red px-2 py-1.5 text-sm text-red"
                  >
                    Confirmar?
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="btn-delete-project"
                    onClick={() => setConfirmDelete(true)}
                    className="flex-1 rounded-lg border border-line px-2 py-1.5 text-sm text-muted hover:border-red hover:text-red"
                  >
                    Excluir
                  </button>
                )}
              </div>
              <div className="mt-2 border-t border-line pt-2">
                <p className="px-1 pb-1 text-xs text-muted">Salvos neste navegador</p>
                {saved.length === 0 && <p className="px-1 text-xs text-muted">Nenhum ainda.</p>}
                <ul className="max-h-56 overflow-y-auto scrollbar-thin">
                  {saved.map((p) => (
                    <li key={p.id}>
                      <a
                        href={`#/edit?v=${p.video.id}`}
                        data-testid={`link-open-project-${p.id}`}
                        onClick={() => setMenuOpen(false)}
                        className="block truncate rounded px-2 py-1.5 text-sm hover:bg-panel-2"
                      >
                        {p.name}
                        <span className="ml-1 text-xs text-muted">
                          {p.video.title ? `— ${p.video.title}` : p.video.id}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}