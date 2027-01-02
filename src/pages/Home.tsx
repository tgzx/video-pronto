import { useState } from 'react';
import { parseVideoInput } from '../youtube';
import { navigate } from '../router';
import { readProjects, useStore } from '../store';
import { fmtTime } from '../lib/util';

export default function Home() {
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const loadVideo = useStore((s) => s.loadVideo);
  const deleteProject = useStore((s) => s.deleteProject);
  const duplicateProject = useStore((s) => s.duplicateProject);
  // re-renderiza a lista quando o projeto atual muda (qualquer edição persiste)
  useStore((s) => s.project.updatedAt);

  const projects = Object.values(readProjects()).sort((a, b) => b.updatedAt - a.updatedAt);

  const onLoad = () => {
    const res = parseVideoInput(input);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    loadVideo(res.id, res.startAt);
    navigate(`/edit?v=${res.id}`);
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-bold tracking-tight">
        YouTube <span className="text-lime">Remix</span>
      </h1>
      <p className="mt-2 text-muted">
        Cole um link do YouTube e monte um remix: cortes, reordenação, overlays, velocidade e música de fundo.
        Tudo no seu navegador, com painel EDL para agentes operarem por texto.
      </p>

      <div className="mt-8 rounded-xl border border-line bg-panel p-4">
        <label htmlFor="input-url" className="block text-sm font-medium">
          Link do YouTube ou ID do vídeo
        </label>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input
            id="input-url"
            data-testid="input-url"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onLoad();
            }}
            placeholder="https://www.youtube.com/watch?v=... ou youtu.be/... ou ID"
            className="flex-1 rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm outline-none placeholder:text-muted focus:border-lime"
          />
          <button
            type="button"
            data-testid="btn-load"
            onClick={onLoad}
            className="rounded-lg bg-lime px-4 py-2 text-sm font-semibold text-lime-ink hover:brightness-110"
          >
            Abrir editor
          </button>
        </div>
        {error && (
          <p role="alert" className="mt-2 text-sm text-red">
            {error}
          </p>
        )}
        <p className="mt-3 text-xs text-muted">
          Formatos aceitos: watch?v=, youtu.be/, /shorts/, /embed/ e ID de 11 caracteres. Suporta o tempo inicial
          (<code>t=</code>).
        </p>
      </div>

      <div className="mt-8">
        <h2 className="text-lg font-semibold">Projetos salvos neste navegador</h2>
        {projects.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Nenhum projeto ainda. Cole um link acima para começar.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {projects.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-sm"
              >
                <button
                  type="button"
                  data-testid={`btn-open-project-${p.id}`}
                  onClick={() => navigate(`/edit?v=${p.video.id}`)}
                  className="min-w-0 flex-1 text-left hover:text-lime"
                >
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {p.video.title ?? p.video.id} · {p.segments.length} segmento(s) ·{' '}
                    {new Date(p.updatedAt).toLocaleDateString('pt-BR')}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid={`btn-duplicate-project-${p.id}`}
                  onClick={() => {
                    useStore.setState({ project: p });
                    duplicateProject();
                    navigate(`/edit?v=${p.video.id}`);
                  }}
                  className="rounded border border-line px-2 py-1 text-xs hover:border-lime hover:text-lime"
                >
                  Duplicar
                </button>
                {confirmDeleteId === p.id ? (
                  <button
                    type="button"
                    data-testid={`btn-confirm-delete-project-${p.id}`}
                    onClick={() => {
                      deleteProject(p.id);
                      setConfirmDeleteId(null);
                    }}
                    className="rounded border border-red px-2 py-1 text-xs text-red"
                  >
                    Confirmar exclusão?
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid={`btn-delete-project-${p.id}`}
                    onClick={() => setConfirmDeleteId(p.id)}
                    className="rounded border border-line px-2 py-1 text-xs text-muted hover:border-red hover:text-red"
                  >
                    Excluir
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-10 grid gap-3 text-sm sm:grid-cols-2">
        <a
          href="#/agent"
          data-testid="link-agent"
          className="rounded-xl border border-line bg-panel p-4 hover:border-lime"
        >
          <span className="font-semibold text-lime">Operar por agente de IA →</span>
          <span className="mt-1 block text-muted">
            Schema EDL, passos numerados, IDs de teste e atalhos. Tudo por texto, sem mouse.
          </span>
        </a>
        <a
          href="legacy/index.html"
          className="rounded-xl border border-line bg-panel p-4 hover:border-lime"
        >
          <span className="font-semibold">Ferramentas antigas →</span>
          <span className="mt-1 block text-muted">
            Download de vídeo por link direto e remix de arquivo local (canvas + WebM).
          </span>
        </a>
      </div>

      <p className="mt-8 text-xs text-muted">
        Dica: o remix é reproduzido pelo player oficial do YouTube. Duração do último projeto carregado:{' '}
        {fmtTime(useStore.getState().duration)}.
      </p>
    </div>
  );
}