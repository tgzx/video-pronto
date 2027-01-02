import { useEffect, useRef, useState } from 'react';
import { parseHash, useHashRoute } from '../router';
import { useStore } from '../store';
import { edlToHashParam } from '../edl';
import { fromBase64Url, isEditableTarget } from '../lib/util';
import { buildTimeline, sourceTimeAt } from '../lib/timeline';
import { enginePause, enginePlay, engineSeek, engineToggle, pruneAudioElements } from '../engine';
import Topbar from '../components/Topbar';
import PlayerPane from '../components/PlayerPane';
import Timeline from '../components/Timeline';
import EdlPanel from '../components/EdlPanel';
import OverlaysPanel from '../components/OverlaysPanel';
import AudioPanel from '../components/AudioPanel';
import ExportBar from '../components/ExportBar';
import ExportModal from '../components/ExportModal';

type Tab = 'edl' | 'overlays' | 'audio';

const TABS: Array<{ id: Tab; label: string; testId: string }> = [
  { id: 'edl', label: 'EDL', testId: 'tab-edl' },
  { id: 'overlays', label: 'Overlays', testId: 'tab-overlays' },
  { id: 'audio', label: 'Áudio', testId: 'tab-audio' },
];

export default function EditPage() {
  const route = useHashRoute();
  const project = useStore((s) => s.project);
  const [tab, setTab] = useState<Tab>('edl');
  const shellRef = useRef<HTMLDivElement>(null);

  // título dinâmico
  useEffect(() => {
    document.title = `${project.name} — Vídeo Pronto`;
  }, [project.name]);

  // parâmetros da URL (v / edl) -> store; sem disparar loops (hash sync usa replaceState)
  useEffect(() => {
    const { params } = parseHash();
    const v = params.get('v');
    const edl = params.get('edl');
    const s = useStore.getState();
    if (edl) {
      if (edl !== edlToHashParam(s.project)) {
        try {
          s.applyEdlText(fromBase64Url(edl));
        } catch {
          s.showToast('Parâmetro edl da URL é inválido.');
        }
      }
    } else if (v && /^[A-Za-z0-9_-]{11}$/.test(v) && v !== s.project.video.id) {
      s.loadVideo(v);
    }
  }, [route.raw]);

  // atalhos globais (com guarda de foco em campos editáveis)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isEditableTarget(e.target)) return;
      const s = useStore.getState();
      const { total } = buildTimeline(s.project.segments);

      switch (e.key) {
        case ' ':
          e.preventDefault();
          engineToggle();
          break;
        case 'j':
        case 'J':
          engineSeek(Math.max(0, s.outputTime - 5), s.playing);
          break;
        case 'k':
        case 'K':
          enginePause();
          break;
        case 'l':
        case 'L':
          enginePlay();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          engineSeek(Math.max(0, s.outputTime - (e.shiftKey ? 1 : 5)), s.playing);
          break;
        case 'ArrowRight':
          e.preventDefault();
          engineSeek(Math.min(total, s.outputTime + (e.shiftKey ? 1 : 5)), s.playing);
          break;
        case 'm':
        case 'M': {
          const seg = s.project.segments.find((x) => x.id === s.selectedSegmentId);
          if (seg) s.updateSegment(seg.id, { muted: !seg.muted });
          break;
        }
        case 'f':
        case 'F': {
          const el = shellRef.current;
          if (!el) break;
          if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => undefined);
          } else {
            el.requestFullscreen().catch(() => s.showToast('Tela cheia bloqueada pelo navegador.'));
          }
          break;
        }
        case 's':
        case 'S': {
          const pos = sourceTimeAt(buildTimeline(s.project.segments).items, s.outputTime);
          if (pos) s.splitSegment(pos.timed.seg.id, pos.source);
          else s.showToast('Posicione o playhead sobre um segmento para dividir.');
          break;
        }
        case 'a':
        case 'A':
          s.setLoopA(s.outputTime);
          break;
        case 'b':
        case 'B':
          s.setLoopB(s.outputTime);
          break;
        case 'Delete':
        case 'Backspace':
          if (s.selectedSegmentId) s.removeSegment(s.selectedSegmentId);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // limpa elementos de áudio de trilhas removidas
  useEffect(() => {
    pruneAudioElements();
  }, [project.audio]);

  useEffect(() => {
    return () => pruneAudioElements();
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      <Topbar />
      <div className="mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-3 px-3 py-3 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-3">
          <div ref={shellRef} id="player-shell" className="relative bg-black lg:rounded-xl">
            <PlayerPane />
          </div>
          <ExportBar />
          <Timeline />
        </div>

        <aside aria-label="Painel lateral" className="flex min-h-[420px] flex-col rounded-xl border border-line bg-panel">
          <div role="tablist" aria-label="Painéis" className="flex border-b border-line">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                data-testid={t.testId}
                onClick={() => setTab(t.id)}
                className={[
                  'flex-1 px-3 py-2 text-sm',
                  tab === t.id ? 'border-b-2 border-lime font-semibold text-fg' : 'text-muted hover:text-fg',
                ].join(' ')}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin p-3">
            {tab === 'edl' && <EdlPanel />}
            {tab === 'overlays' && <OverlaysPanel />}
            {tab === 'audio' && <AudioPanel />}
          </div>
        </aside>
      </div>
      <ExportModal />
    </div>
  );
}