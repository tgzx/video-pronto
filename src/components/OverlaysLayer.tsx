import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { Overlay } from '../types';
import { useStore } from '../store';

/** Camada de overlays sobre o player: arraste por ponteiro, visibilidade por tempo de saída. */
export default function OverlaysLayer() {
  const overlays = useStore((s) => s.project.overlays);
  const outputTime = useStore((s) => s.outputTime);
  const selectedOverlayId = useStore((s) => s.selectedOverlayId);
  const updateOverlay = useStore((s) => s.updateOverlay);
  const selectOverlay = useStore((s) => s.selectOverlay);
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const apply = (w: number, h: number) =>
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    apply(el.clientWidth, el.clientHeight); // sem flicker de 0px no primeiro paint
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) apply(rect.width, rect.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // O container é sempre renderizado: se o early-return omitisse o div quando
  // não há overlays, o ResizeObserver nunca seria anexado (efeito roda uma vez)
  // e o scale ficaria 0 quando os overlays chegassem depois (via EDL).
  const scale = size.w / 1080; // fontSize foi desenhado para um palco de 1080px de largura

  return (
    <div ref={containerRef} className="pointer-events-none absolute inset-0 overflow-hidden" data-testid="overlays-layer">
      {overlays.map((o) => {
        const visible = outputTime >= o.enter && (o.exit === null || outputTime <= o.exit);
        if (!visible) return null;
        const selected = o.id === selectedOverlayId;
        return (
          <OverlayItem
            key={o.id}
            overlay={o}
            selected={selected}
            scale={scale}
            onSelect={() => selectOverlay(o.id)}
            onMove={(x, y) => updateOverlay(o.id, { x, y })}
          />
        );
      })}
    </div>
  );
}

interface OverlayItemProps {
  overlay: Overlay;
  selected: boolean;
  scale: number;
  onSelect: () => void;
  onMove: (x: number, y: number) => void;
}

function OverlayItem({ overlay: o, selected, scale, onSelect, onMove }: OverlayItemProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    onSelect();
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    el.setPointerCapture(e.pointerId);
    setDragging(true);
    const rect = parent.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const x = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
      const y = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
      onMove(x, y);
    };
    const up = () => {
      setDragging(false);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const baseStyle: CSSProperties = {
    position: 'absolute',
    left: `${o.x * 100}%`,
    top: `${o.y * 100}%`,
    transform: 'translate(-50%, -50%)',
    opacity: o.opacity,
    pointerEvents: 'auto',
    cursor: dragging ? 'grabbing' : 'grab',
    touchAction: 'none',
    outline: selected ? '2px dashed #d6ff62' : undefined,
    outlineOffset: 2,
  };

  if (o.kind === 'text') {
    return (
      <div
        ref={ref}
        data-testid={`overlay-${o.id}`}
        onPointerDown={onPointerDown}
        style={{
          ...baseStyle,
          width: `${o.w * 100}%`,
          color: o.color,
          fontSize: `${o.fontSize * scale}px`,
          fontFamily: o.font,
          textAlign: o.align,
          lineHeight: 1.2,
          whiteSpace: 'pre-wrap',
          textShadow: '0 1px 3px rgba(0,0,0,0.8)',
        }}
      >
        {o.text}
      </div>
    );
  }

  if (o.kind === 'image') {
    return (
      <div ref={ref} data-testid={`overlay-${o.id}`} onPointerDown={onPointerDown} style={{ ...baseStyle, width: `${o.w * 100}%`, height: `${o.h * 100}%` }}>
        {o.src ? (
          <img src={o.src} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain', userSelect: 'none' }} />
        ) : (
          <div className="flex h-full w-full items-center justify-center border border-dashed border-line text-[10px] text-muted">
            sem src
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      ref={ref}
      data-testid={`overlay-${o.id}`}
      onPointerDown={onPointerDown}
      style={{
        ...baseStyle,
        width: `${o.w * 100}%`,
        height: `${o.h * 100}%`,
        background: o.color,
        borderRadius: o.shape === 'circle' ? '50%' : 8,
      }}
    />
  );
}