import { useRef, type ChangeEvent } from 'react';
import { useStore } from '../store';

interface NumFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  testId: string;
  onChange: (v: number) => void;
}

function NumField({ label, value, min, max, step, testId, onChange }: NumFieldProps) {
  return (
    <label className="flex items-center justify-between gap-2 text-xs">
      <span className="text-muted">{label}</span>
      <input
        data-testid={testId}
        type="number"
        value={Number.isFinite(value) ? value : ''}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
        className="w-24 rounded border border-line bg-panel-2 px-2 py-1 text-right outline-none focus:border-lime"
      />
    </label>
  );
}

/** Painel de overlays: adicionar, selecionar e editar texto/imagem/forma. */
export default function OverlaysPanel() {
  const overlays = useStore((s) => s.project.overlays);
  const selectedOverlayId = useStore((s) => s.selectedOverlayId);
  const selectOverlay = useStore((s) => s.selectOverlay);
  const addOverlay = useStore((s) => s.addOverlay);
  const updateOverlay = useStore((s) => s.updateOverlay);
  const removeOverlay = useStore((s) => s.removeOverlay);
  const showToast = useStore((s) => s.showToast);
  const fileRef = useRef<HTMLInputElement>(null);

  const selected = overlays.find((o) => o.id === selectedOverlayId) ?? null;

  const onUploadImage = (e: ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f || !selected) return;
    const reader = new FileReader();
    reader.onload = () => updateOverlay(selected.id, { src: String(reader.result) });
    reader.onerror = () => showToast('Falha ao ler a imagem.');
    reader.readAsDataURL(f);
  };

  return (
    <div className="flex h-full flex-col gap-3" data-testid="panel-overlays">
      <div className="flex gap-2">
        <button
          type="button"
          data-testid="btn-add-text"
          onClick={() => addOverlay('text')}
          className="flex-1 rounded-lg border border-line px-2 py-1.5 text-xs hover:border-lime"
        >
          + Texto
        </button>
        <button
          type="button"
          data-testid="btn-add-image"
          onClick={() => addOverlay('image')}
          className="flex-1 rounded-lg border border-line px-2 py-1.5 text-xs hover:border-lime"
        >
          + Imagem
        </button>
        <button
          type="button"
          data-testid="btn-add-shape"
          onClick={() => addOverlay('shape')}
          className="flex-1 rounded-lg border border-line px-2 py-1.5 text-xs hover:border-lime"
        >
          + Forma
        </button>
      </div>

      {overlays.length === 0 ? (
        <p className="text-xs text-muted">
          Nenhum overlay. Adicione texto, imagem ou forma — eles aparecem sobre o player no intervalo
          <code> enter → exit</code> (tempo de saída do remix) e podem ser arrastados.
        </p>
      ) : (
        <ul className="space-y-1" data-testid="overlay-list">
          {overlays.map((o, i) => (
            <li key={o.id}>
              <button
                type="button"
                data-testid={`overlay-item-${o.id}`}
                onClick={() => selectOverlay(o.id === selectedOverlayId ? null : o.id)}
                aria-pressed={o.id === selectedOverlayId}
                className={[
                  'w-full truncate rounded-lg border px-2 py-1.5 text-left text-xs',
                  o.id === selectedOverlayId ? 'border-lime bg-lime/10' : 'border-line hover:border-fg/40',
                ].join(' ')}
              >
                #{i + 1} · {o.kind === 'text' ? `“${o.text.slice(0, 24)}”` : o.kind === 'image' ? (o.src ? 'imagem' : 'imagem (sem src)') : o.shape === 'circle' ? 'círculo' : 'retângulo'}
              </button>
            </li>
          ))}
        </ul>
      )}

      {selected && (
        <div className="space-y-2 rounded-lg border border-line bg-panel-2 p-2" data-testid={`overlay-editor-${selected.id}`}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">
              {selected.kind === 'text' ? 'Texto' : selected.kind === 'image' ? 'Imagem' : 'Forma'}
            </span>
            <button
              type="button"
              data-testid="btn-overlay-delete"
              onClick={() => removeOverlay(selected.id)}
              className="rounded border border-line px-2 py-0.5 text-[11px] text-muted hover:border-red hover:text-red"
            >
              Remover
            </button>
          </div>

          <NumField label="X (centro, 0–1)" value={selected.x} min={0} max={1} step={0.01} testId="overlay-x" onChange={(v) => updateOverlay(selected.id, { x: v })} />
          <NumField label="Y (centro, 0–1)" value={selected.y} min={0} max={1} step={0.01} testId="overlay-y" onChange={(v) => updateOverlay(selected.id, { y: v })} />
          <NumField label="Opacidade" value={selected.opacity} min={0} max={1} step={0.05} testId="overlay-opacity" onChange={(v) => updateOverlay(selected.id, { opacity: v })} />
          <NumField label="Entrada (s)" value={selected.enter} min={0} max={100000} step={0.1} testId="overlay-enter" onChange={(v) => updateOverlay(selected.id, { enter: v })} />
          <label className="flex items-center justify-between gap-2 text-xs">
            <span className="text-muted">Saída (s) — vazio = até o fim</span>
            <input
              data-testid="overlay-exit"
              type="number"
              min={0}
              step={0.1}
              value={selected.exit ?? ''}
              onChange={(e) =>
                updateOverlay(selected.id, { exit: e.target.value === '' ? null : Number(e.target.value) })
              }
              className="w-24 rounded border border-line bg-panel-2 px-2 py-1 text-right outline-none focus:border-lime"
            />
          </label>

          {selected.kind === 'text' && (
            <>
              <label className="block text-xs">
                <span className="text-muted">Texto</span>
                <textarea
                  data-testid="overlay-text"
                  value={selected.text}
                  onChange={(e) => updateOverlay(selected.id, { text: e.target.value })}
                  rows={2}
                  className="mt-1 w-full rounded border border-line bg-panel px-2 py-1 outline-none focus:border-lime"
                />
              </label>
              <NumField label="Largura (0–1)" value={selected.w} min={0.01} max={1} step={0.01} testId="overlay-w" onChange={(v) => updateOverlay(selected.id, { w: v })} />
              <label className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted">Cor</span>
                <span className="flex items-center gap-1">
                  <input
                    data-testid="overlay-color"
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(selected.color) ? selected.color : '#ffffff'}
                    onChange={(e) => updateOverlay(selected.id, { color: e.target.value })}
                    className="h-6 w-8 cursor-pointer border border-line bg-transparent"
                  />
                  <input
                    type="text"
                    value={selected.color}
                    onChange={(e) => updateOverlay(selected.id, { color: e.target.value })}
                    className="w-20 rounded border border-line bg-panel px-2 py-1 font-mono outline-none focus:border-lime"
                  />
                </span>
              </label>
              <NumField label="Fonte (px em palco 1080)" value={selected.fontSize} min={8} max={400} step={1} testId="overlay-fontsize" onChange={(v) => updateOverlay(selected.id, { fontSize: v })} />
              <label className="block text-xs">
                <span className="text-muted">Família da fonte</span>
                <input
                  data-testid="overlay-font"
                  type="text"
                  value={selected.font}
                  onChange={(e) => updateOverlay(selected.id, { font: e.target.value })}
                  className="mt-1 w-full rounded border border-line bg-panel px-2 py-1 outline-none focus:border-lime"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted">Alinhamento</span>
                <select
                  data-testid="overlay-align"
                  value={selected.align}
                  onChange={(e) => updateOverlay(selected.id, { align: e.target.value as 'left' | 'center' | 'right' })}
                  className="rounded border border-line bg-panel px-2 py-1 outline-none focus:border-lime"
                >
                  <option value="left">esquerda</option>
                  <option value="center">centro</option>
                  <option value="right">direita</option>
                </select>
              </label>
            </>
          )}

          {selected.kind === 'image' && (
            <>
              <label className="block text-xs">
                <span className="text-muted">Src (URL ou dataURL)</span>
                <input
                  data-testid="overlay-src"
                  type="text"
                  value={selected.src}
                  onChange={(e) => updateOverlay(selected.id, { src: e.target.value })}
                  placeholder="https://… ou faça upload"
                  className="mt-1 w-full rounded border border-line bg-panel px-2 py-1 outline-none focus:border-lime"
                />
              </label>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onUploadImage} data-testid="overlay-file-input" />
              <button
                type="button"
                data-testid="btn-overlay-upload"
                onClick={() => fileRef.current?.click()}
                className="w-full rounded-lg border border-line px-2 py-1.5 text-xs hover:border-lime"
              >
                Enviar imagem…
              </button>
              <NumField label="Largura (0–1)" value={selected.w} min={0.01} max={1} step={0.01} testId="overlay-w" onChange={(v) => updateOverlay(selected.id, { w: v })} />
              <NumField label="Altura (0–1)" value={selected.h} min={0.01} max={1} step={0.01} testId="overlay-h" onChange={(v) => updateOverlay(selected.id, { h: v })} />
            </>
          )}

          {selected.kind === 'shape' && (
            <>
              <label className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted">Forma</span>
                <select
                  data-testid="overlay-shape"
                  value={selected.shape}
                  onChange={(e) => updateOverlay(selected.id, { shape: e.target.value as 'rect' | 'circle' })}
                  className="rounded border border-line bg-panel px-2 py-1 outline-none focus:border-lime"
                >
                  <option value="rect">retângulo</option>
                  <option value="circle">círculo</option>
                </select>
              </label>
              <label className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted">Cor</span>
                <span className="flex items-center gap-1">
                  <input
                    data-testid="overlay-color"
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(selected.color) ? selected.color : '#d6ff62'}
                    onChange={(e) => updateOverlay(selected.id, { color: e.target.value })}
                    className="h-6 w-8 cursor-pointer border border-line bg-transparent"
                  />
                  <input
                    type="text"
                    value={selected.color}
                    onChange={(e) => updateOverlay(selected.id, { color: e.target.value })}
                    className="w-20 rounded border border-line bg-panel px-2 py-1 font-mono outline-none focus:border-lime"
                  />
                </span>
              </label>
              <NumField label="Largura (0–1)" value={selected.w} min={0.01} max={1} step={0.01} testId="overlay-w" onChange={(v) => updateOverlay(selected.id, { w: v })} />
              <NumField label="Altura (0–1)" value={selected.h} min={0.01} max={1} step={0.01} testId="overlay-h" onChange={(v) => updateOverlay(selected.id, { h: v })} />
            </>
          )}
        </div>
      )}
    </div>
  );
}