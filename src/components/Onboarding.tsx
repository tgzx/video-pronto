import { useStore } from '../store';

/** Onboarding de 3 passos, dispensável, exibido uma única vez sobre o player. */
export default function Onboarding() {
  const onboardingDone = useStore((s) => s.onboardingDone);
  const videoId = useStore((s) => s.project.video.id);
  const dismiss = useStore((s) => s.dismissOnboarding);

  if (onboardingDone || !videoId) return null;

  return (
    <section
      aria-label="Primeiros passos"
      data-testid="onboarding"
      className="absolute inset-x-2 bottom-2 z-30 rounded-xl border border-line bg-ink/95 p-3 shadow-xl backdrop-blur sm:inset-x-6"
    >
      <ol className="grid gap-2 text-xs sm:grid-cols-3">
        <li className="flex gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-lime font-bold text-lime-ink">1</span>
          <span className="text-muted">
            <strong className="text-fg">Carregue um link</strong> do YouTube (ou ID). O primeiro segmento cobre o vídeo inteiro.
          </span>
        </li>
        <li className="flex gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-lime font-bold text-lime-ink">2</span>
          <span className="text-muted">
            <strong className="text-fg">Corte e reordene</strong> no timeline, ajuste overlays e trilha de áudio — ou cole um EDL no painel lateral (ideal para agentes).
          </span>
        </li>
        <li className="flex gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-lime font-bold text-lime-ink">3</span>
          <span className="text-muted">
            <strong className="text-fg">Reproduza e compartilhe</strong>: o link do editor carrega seu EDL embutido na URL.
          </span>
        </li>
      </ol>
      <div className="mt-2 flex justify-end">
        <button
          type="button"
          data-testid="btn-onboarding-done"
          onClick={dismiss}
          className="rounded-lg bg-lime px-3 py-1 text-xs font-semibold text-lime-ink"
        >
          Entendi
        </button>
      </div>
    </section>
  );
}