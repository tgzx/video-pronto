import { useEffect, useRef, useState } from 'react';
import { createPlayer, loadIframeApi, PLAYER_STATE } from '../youtube';
import { getPlayerInstance, setPlayerInstance } from '../player-registry';
import { useStore } from '../store';
import OverlaysLayer from './OverlaysLayer';
import Onboarding from './Onboarding';

/** Carrega e hospeda o player oficial do YouTube (IFrame Player API). */
export default function PlayerPane() {
  const videoId = useStore((s) => s.project.video.id);
  const playerError = useStore((s) => s.playerError);
  const playerReady = useStore((s) => s.playerReady);
  const metaStatus = useStore((s) => s.metaStatus);
  const metaError = useStore((s) => s.metaError);
  const title = useStore((s) => s.project.video.title);
  const channel = useStore((s) => s.project.video.channel);
  const hostRef = useRef<HTMLDivElement>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (!videoId || !hostRef.current) return;
    let cancelled = false;
    let durationPoll: number | null = null;
    const st = useStore.getState();
    st.setPlayerReady(false);
    st.setPlayerError(null);
    setLoadError(null);

    loadIframeApi()
      .then(() => {
        if (cancelled || !hostRef.current) return;
        hostRef.current.innerHTML = '';
        const host = document.createElement('div');
        host.style.width = '100%';
        host.style.height = '100%';
        hostRef.current.appendChild(host);
        const player = createPlayer(host, videoId, {
          onReady: () => {
            if (cancelled) {
              player.destroy();
              return;
            }
            const s = useStore.getState();
            setPlayerInstance(player);
            s.setPlayerReady(true);
            const start = s.consumeStartAt();
            if (start !== null) player.seekTo(start, true);
            // A IFrame API não tem evento de "duração conhecida" e, sem interação,
            // o onStateChange pode não chegar. Poll curto garante duração + o
            // segmento inicial (ensureInitialSegment é idempotente).
            let tries = 0;
            durationPoll = window.setInterval(() => {
              tries += 1;
              if (cancelled || tries > 30) {
                if (durationPoll !== null) window.clearInterval(durationPoll);
                durationPoll = null;
                return;
              }
              const d = player.getDuration();
              if (d > 0) {
                if (durationPoll !== null) window.clearInterval(durationPoll);
                durationPoll = null;
                const st2 = useStore.getState();
                st2.setDuration(d, player.getAvailableQualityLevels());
                st2.ensureInitialSegment(d);
              }
            }, 500);
          },
          onStateChange: (state) => {
            if (cancelled) return;
            const s = useStore.getState();
            s.setPlaying(state === PLAYER_STATE.PLAYING);
            if (state === PLAYER_STATE.PLAYING || state === PLAYER_STATE.CUED) {
              const d = player.getDuration();
              const lv = player.getAvailableQualityLevels();
              if (d > 0) s.setDuration(d, lv);
              s.ensureInitialSegment(d);
            }
          },
          onError: (info) => {
            if (!cancelled) useStore.getState().setPlayerError(info);
          },
        });
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Falha ao carregar o player do YouTube.');
      });

    return () => {
      cancelled = true;
      if (durationPoll !== null) window.clearInterval(durationPoll);
      durationPoll = null;
      const p = getPlayerInstance();
      p?.destroy();
      setPlayerInstance(null);
      useStore.getState().setPlayerReady(false);
    };
  }, [videoId, retryNonce]);

  const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;

  return (
    <section aria-label="Player do vídeo" className="flex flex-col gap-2">
      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-line bg-black">
        <div ref={hostRef} className="absolute inset-0" data-testid="player-host" />
        <OverlaysLayer />
        <Onboarding />

        {!videoId && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
            <p className="text-muted">Nenhum vídeo carregado.</p>
            <a href="#/" data-testid="link-home-from-player" className="text-sm text-lime underline-offset-2 hover:underline">
              Cole um link do YouTube na página inicial
            </a>
          </div>
        )}

        {videoId && !playerReady && !playerError && !loadError && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60" role="status">
            <p className="text-sm text-muted">Carregando player oficial do YouTube…</p>
          </div>
        )}

        {loadError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink/95 p-6 text-center" role="alert">
            <p className="text-sm text-red">{loadError}</p>
            <button
              type="button"
              data-testid="btn-retry-player"
              onClick={() => setRetryNonce((n) => n + 1)}
              className="rounded-lg border border-line px-3 py-1.5 text-sm hover:border-lime"
            >
              Tentar novamente
            </button>
          </div>
        )}

        {playerError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink/95 p-6 text-center" role="alert" data-testid="player-error">
            <p className="max-w-md text-sm text-red">{playerError.message}</p>
            <a
              href={videoUrl}
              target="_blank"
              rel="noreferrer"
              data-testid="link-watch-on-youtube"
              className="rounded-lg bg-lime px-3 py-1.5 text-sm font-semibold text-lime-ink"
            >
              Abrir no YouTube
            </a>
            <button
              type="button"
              data-testid="btn-retry-player"
              onClick={() => setRetryNonce((n) => n + 1)}
              className="rounded-lg border border-line px-3 py-1.5 text-sm hover:border-lime"
            >
              Tentar novamente
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        {title && <span className="font-medium text-fg" data-testid="video-title">{title}</span>}
        {channel && <span data-testid="video-channel">canal: {channel}</span>}
        {videoId && !title && (
          <a href={videoUrl} target="_blank" rel="noreferrer" className="text-lime underline-offset-2 hover:underline">
            {videoId}
          </a>
        )}
        {metaStatus === 'loading' && <span role="status">carregando metadados…</span>}
        {metaStatus === 'error' && (
          <span className="text-red" role="alert" data-testid="meta-error">
            metadados indisponíveis: {metaError}
          </span>
        )}
      </div>
    </section>
  );
}