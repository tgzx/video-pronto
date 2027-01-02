import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useStore } from '../store';
import { buildTimeline, sourceTimeAt } from '../lib/timeline';
import { engineSeek, engineToggle } from '../engine';
import { clamp, fmtTime } from '../lib/util';

const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];

export default function Timeline() {
  const project = useStore((s) => s.project);
  const selectedSegmentId = useStore((s) => s.selectedSegmentId);
  const selectSegment = useStore((s) => s.selectSegment);
  const outputTime = useStore((s) => s.outputTime);
  const playing = useStore((s) => s.playing);
  const playerReady = useStore((s) => s.playerReady);
  const setLoopA = useStore((s) => s.setLoopA);
  const setLoopB = useStore((s) => s.setLoopB);
  const clearLoop = useStore((s) => s.clearLoop);
  const removeSegment = useStore((s) => s.removeSegment);
  const reorderSegments = useStore((s) => s.reorderSegments);
  const moveSegmentTo = useStore((s) => s.moveSegmentTo);
  const showToast = useStore((s) => s.showToast);

  const containerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [containerW, setContainerW] = useState(960);
  const [zoom, setZoom] = useState<number | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [movePos, setMovePos] = useState('');

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0) setContainerW(rect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { items, total } = useMemo(() => buildTimeline(project.segments), [project.segments]);
  const fit = total > 0 ? Math.max(containerW, 240) / total : 10;
  const scale = zoom ?? clamp(fit, 1, 400);
  const trackW = Math.max(total * scale, Math.min(containerW, 240));

  const step = TICK_STEPS.find((s) => s * scale >= 56) ?? TICK_STEPS[TICK_STEPS.length - 1];
  const ticks: number[] = [];
  for (let t = 0; t <= total + 1e-6; t += step) ticks.push(Number(t.toFixed(4)));

  const seekFromClientX = (clientX: number, keepPlaying: boolean): void => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const t = clamp((clientX - rect.left) / scale, 0, Math.max(total, 0));
    engineSeek(t, keepPlaying);
  };

  const onTrackPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!playerReady || items.length === 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX, playing);
    const move = (ev: PointerEvent) => seekFromClientX(ev.clientX, playing);
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const doSplit = (): void => {
    const s = useStore.getState();
    const pos = sourceTimeAt(buildTimeline(s.project.segments).items, s.outputTime);
    if (!pos) {
      showToast('Posicione o playhead sobre um segmento para dividir.');
      return;
    }
    s.splitSegment(pos.timed.seg.id, pos.source);
  };

  const doMove = (): void => {
    const s = useStore.getState();
    if (!s.selectedSegmentId) {
      showToast('Selecione um segmento primeiro.');
      return;
    }
    const pos = Number(movePos);
    if (!Number.isFinite(pos) || pos < 1) {
      showToast('Informe uma posição válida (1 em diante).');
      return;
    }
    moveSegmentTo(s.selectedSegmentId, Math.round(pos));
    setMovePos('');
  };

  return (
    <section aria-label="Timeline do remix" className="rounded-xl border border-line bg-panel p-3" data-testid="timeline">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="btn-play"
          aria-label={playing ? 'Pausar' : 'Reproduzir'}
          onClick={() => engineToggle()}
          disabled={!playerReady || items.length === 0}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-lime text-lime-ink disabled:opacity-40"
        >
          {playing ? (
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>
          )}
        </button>

        <span className="font-mono text-sm" data-testid="time-display">
          {fmtTime(outputTime, true)} <span className="text-muted">/ {fmtTime(total)}</span>
        </span>

        <div className="ml-auto flex flex-wrap items-center gap-1">
          <button
            type="button"
            data-testid="btn-split"
            onClick={doSplit}
            disabled={!selectedSegmentId}
            className="rounded-lg border border-line px-2 py-1 text-xs hover:border-lime disabled:opacity-40"
            title="Divide o segmento selecionado no playhead (S)"
          >
            Dividir
          </button>
          <button
            type="button"
            data-testid="btn-delete-seg"
            onClick={() => {
              if (selectedSegmentId) removeSegment(selectedSegmentId);
            }}
            disabled={!selectedSegmentId}
            className="rounded-lg border border-line px-2 py-1 text-xs text-muted hover:border-red hover:text-red disabled:opacity-40"
            title="Remove o segmento selecionado (Delete)"
          >
            Excluir
          </button>
          <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
          <button
            type="button"
            data-testid="btn-loop-a"
            onClick={() => setLoopA(outputTime)}
            className="rounded-lg border border-line px-2 py-1 text-xs hover:border-lime"
            title="Marca o início do loop A/B no playhead (A)"
          >
            Loop A
          </button>
          <button
            type="button"
            data-testid="btn-loop-b"
            onClick={() => setLoopB(outputTime)}
            className="rounded-lg border border-line px-2 py-1 text-xs hover:border-lime"
            title="Marca o fim do loop A/B no playhead (B)"
          >
            Loop B
          </button>
          <button
            type="button"
            data-testid="btn-loop-clear"
            onClick={clearLoop}
            disabled={!project.loop}
            className="rounded-lg border border-line px-2 py-1 text-xs text-muted hover:border-lime disabled:opacity-40"
          >
            Sem loop
          </button>
          <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
          <button
            type="button"
            data-testid="btn-zoom-out"
            onClick={() => setZoom(Math.max(1, scale / 1.6))}
            className="rounded-lg border border-line px-2 py-1 text-xs hover:border-lime"
            aria-label="Reduzir zoom"
          >
            −
          </button>
          <button
            type="button"
            data-testid="btn-zoom-in"
            onClick={() => setZoom(Math.min(400, scale * 1.6))}
            className="rounded-lg border border-line px-2 py-1 text-xs hover:border-lime"
            aria-label="Aumentar zoom"
          >
            +
          </button>
          <button
            type="button"
            data-testid="btn-zoom-fit"
            onClick={() => setZoom(null)}
            className="rounded-lg border border-line px-2 py-1 text-xs hover:border-lime"
          >
            Ajustar
          </button>
        </div>
      </div>

      {project.loop && (
        <p className="mt-2 text-xs text-muted" data-testid="loop-info">
          Loop: {fmtTime(project.loop.a)} → {fmtTime(project.loop.b)}
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-xs text-muted">
          Mover selecionado para posição
          <input
            type="number"
            data-testid="input-move-pos"
            min={1}
            step={1}
            value={movePos}
            onChange={(e) => setMovePos(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') doMove();
            }}
            className="w-16 rounded border border-line bg-panel-2 px-2 py-1 text-right outline-none focus:border-lime"
          />
        </label>
        <button
          type="button"
          data-testid="btn-move-seg"
          onClick={doMove}
          disabled={!selectedSegmentId}
          className="rounded-lg border border-line px-2 py-1 text-xs hover:border-lime disabled:opacity-40"
        >
          Mover
        </button>
        <span className="text-[11px] text-muted">
          ou arraste os blocos no timeline (reordenação por drag também funciona por comando, via campo acima).
        </span>
      </div>

      {items.length === 0 ? (
        <div className="mt-3 rounded-lg border border-dashed border-line p-6 text-center text-sm text-muted" data-testid="timeline-empty">
          Sem segmentos ainda. Carregue um vídeo (o primeiro segmento é criado automaticamente) ou cole um EDL no painel lateral.
        </div>
      ) : (
        <div ref={containerRef} className="mt-3 overflow-x-auto scrollbar-thin" data-testid="timeline-scroll">
          <div
            ref={trackRef}
            className="relative select-none"
            style={{ width: `${trackW}px`, height: '128px', touchAction: 'none' }}
            onPointerDown={onTrackPointerDown}
          >
            {/* régua */}
            <div className="absolute inset-x-0 top-0 h-6 border-b border-line" aria-hidden="true">
              {ticks.map((t) => (
                <div key={t} className="absolute top-0 h-full" style={{ left: `${t * scale}px` }}>
                  <div className="h-2 w-px bg-line" />
                  <span className="absolute left-0 top-2.5 whitespace-nowrap text-[10px] text-muted">{fmtTime(t)}</span>
                </div>
              ))}
            </div>

            {/* região de loop */}
            {project.loop && (
              <div
                className="pointer-events-none absolute top-6 bottom-0 rounded-sm border border-lime/40 bg-lime/10"
                style={{ left: `${project.loop.a * scale}px`, width: `${Math.max((project.loop.b - project.loop.a) * scale, 2)}px` }}
                aria-hidden="true"
              />
            )}

            {/* segmentos */}
            {items.map((it, i) => {
              const left = it.outStart * scale;
              const width = Math.max(it.outDur * scale, 3);
              const selected = it.seg.id === selectedSegmentId;
              return (
                <div
                  key={it.seg.id}
                  data-testid={`seg-${it.seg.id}`}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected}
                  aria-label={`Segmento ${i + 1}: ${fmtTime(it.seg.start)} a ${fmtTime(it.seg.end)} do vídeo original`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', String(i));
                    e.dataTransfer.effectAllowed = 'move';
                    setDragFrom(i);
                  }}
                  onDragEnd={() => {
                    setDragFrom(null);
                    setDragOver(null);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    setDragOver(i);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const raw = Number(e.dataTransfer.getData('text/plain'));
                    const rect = e.currentTarget.getBoundingClientRect();
                    const to = e.clientX > rect.left + rect.width / 2 ? i + 1 : i;
                    if (Number.isInteger(raw) && raw >= 0 && raw !== to) {
                      reorderSegments(raw, Math.min(to, items.length - 1));
                    }
                    setDragFrom(null);
                    setDragOver(null);
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    selectSegment(it.seg.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      selectSegment(it.seg.id);
                    }
                  }}
                  className={[
                    'absolute top-7 flex h-14 cursor-grab flex-col justify-center overflow-hidden rounded-md border px-1.5 text-[11px]',
                    selected ? 'border-lime bg-lime/15' : 'border-line bg-panel-2 hover:border-fg/40',
                    dragFrom === i ? 'opacity-50' : '',
                    dragOver === i && dragFrom !== null && dragFrom !== i ? 'ring-2 ring-lime' : '',
                  ].join(' ')}
                  style={{ left: `${left}px`, width: `${width}px` }}
                  title={`#${i + 1} · fonte ${fmtTime(it.seg.start)}–${fmtTime(it.seg.end)} · saída ${it.outDur.toFixed(1)}s${it.seg.speed !== 1 ? ` · ${it.seg.speed}x` : ''}${it.seg.muted ? ' · mudo' : ''}`}
                >
                  <span className="truncate font-medium">#{i + 1} · {it.outDur.toFixed(1)}s</span>
                  <span className="truncate text-muted">
                    {it.seg.speed !== 1 && <span className="text-lime">{it.seg.speed}x </span>}
                    {it.seg.muted && <span>mudo </span>}
                    {it.seg.fadeIn > 0 && <span>in </span>}
                    {it.seg.fadeOut > 0 && <span>out </span>}
                    {it.seg.speed === 1 && !it.seg.muted && it.seg.fadeIn === 0 && it.seg.fadeOut === 0 && 'ok'}
                  </span>
                </div>
              );
            })}

            {/* playhead */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-red"
              style={{ left: `${clamp(outputTime, 0, total) * scale}px` }}
              data-testid="playhead"
              aria-hidden="true"
            >
              <div className="absolute -left-[5px] top-0 h-2.5 w-2.5 rounded-full bg-red" />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}