import { useEffect, useRef, type ChangeEvent } from 'react';
import type { AudioTrack } from '../types';
import { useStore } from '../store';

/** Picos normalizados 0–1 para desenhar a waveform. */
function computePeaks(audio: AudioBuffer, n: number): number[] {
  const data = audio.getChannelData(0);
  const out: number[] = [];
  const size = Math.max(1, Math.floor(data.length / n));
  for (let i = 0; i < n; i++) {
    let max = 0;
    const start = i * size;
    for (let j = start; j < start + size && j < data.length; j++) {
      const v = Math.abs(data[j]);
      if (v > max) max = v;
    }
    out.push(Math.min(1, max));
  }
  return out;
}

function Waveform({ peaks }: { peaks: number[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 240;
    const h = 36;
    cv.width = w * dpr;
    cv.height = h * dpr;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#d6ff62';
    if (peaks.length === 0) {
      ctx.fillRect(0, h / 2 - 1, w, 2);
      return;
    }
    const bw = w / peaks.length;
    peaks.forEach((p, i) => {
      const bh = Math.max(1, p * (h - 4));
      ctx.fillRect(i * bw, (h - bh) / 2, Math.max(1, bw - 0.5), bh);
    });
  }, [peaks]);
  return <canvas ref={ref} data-testid="audio-wave" className="h-9 w-full rounded bg-panel" aria-hidden="true" />;
}

/** Painel de áudio: upload MP3/WAV local, volume, ducking, janela enter/exit e waveform. */
export default function AudioPanel() {
  const audio = useStore((s) => s.project.audio);
  const addAudioTrack = useStore((s) => s.addAudioTrack);
  const updateAudioTrack = useStore((s) => s.updateAudioTrack);
  const removeAudioTrack = useStore((s) => s.removeAudioTrack);
  const showToast = useStore((s) => s.showToast);
  const fileRef = useRef<HTMLInputElement>(null);

  const onAudioFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const buf = await f.arrayBuffer();
      let peaks: number[] = [];
      try {
        const ctx = new AudioContext();
        const decoded = await ctx.decodeAudioData(buf);
        peaks = computePeaks(decoded, 96);
        void ctx.close();
      } catch {
        showToast('Não foi possível decodificar o áudio; a waveform ficará vazia.');
      }
      const src = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('leitura'));
        reader.readAsDataURL(f);
      });
      addAudioTrack({ name: f.name, volume: 0.6, ducking: true, enter: 0, exit: null, offset: 0, src, peaks });
      showToast(`Trilha "${f.name}" adicionada.`);
    } catch {
      showToast('Falha ao processar o arquivo de áudio.');
    }
  };

  return (
    <div className="flex h-full flex-col gap-3" data-testid="panel-audio">
      <input ref={fileRef} type="file" accept="audio/mpeg,audio/mp3,audio/wav,audio/*" className="hidden" data-testid="audio-file" onChange={onAudioFile} />
      <button
        type="button"
        data-testid="btn-add-audio"
        onClick={() => fileRef.current?.click()}
        className="rounded-lg border border-dashed border-line px-3 py-2 text-xs text-muted hover:border-lime hover:text-fg"
      >
        + Adicionar trilha (MP3 ou WAV local)
      </button>

      {audio.length === 0 ? (
        <p className="text-xs text-muted">
          Nenhuma trilha. Áudio local fica no seu navegador (dataURL); o autosave pode descartá-lo se o espaço
          apertar — nesse caso exporte o JSON.
        </p>
      ) : (
        <ul className="space-y-3" data-testid="audio-list">
          {audio.map((t) => (
            <AudioTrackRow key={t.id} track={t} onUpdate={updateAudioTrack} onRemove={removeAudioTrack} />
          ))}
        </ul>
      )}
    </div>
  );
}

function AudioTrackRow({
  track,
  onUpdate,
  onRemove,
}: {
  track: AudioTrack;
  onUpdate: (id: string, patch: Partial<Omit<AudioTrack, 'id'>>) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <li className="space-y-2 rounded-lg border border-line bg-panel-2 p-2" data-testid={`audio-item-${track.id}`}>
      <div className="flex items-center gap-2">
        <input
          data-testid={`audio-name-${track.id}`}
          type="text"
          value={track.name}
          onChange={(e) => onUpdate(track.id, { name: e.target.value })}
          className="min-w-0 flex-1 rounded border border-line bg-panel px-2 py-1 text-xs outline-none focus:border-lime"
          aria-label="Nome da trilha"
        />
        <button
          type="button"
          data-testid={`btn-remove-audio-${track.id}`}
          onClick={() => onRemove(track.id)}
          className="rounded border border-line px-2 py-0.5 text-[11px] text-muted hover:border-red hover:text-red"
        >
          Remover
        </button>
      </div>

      <Waveform peaks={track.peaks} />

      <label className="flex items-center gap-2 text-xs">
        <span className="w-14 shrink-0 text-muted">Volume</span>
        <input
          data-testid={`audio-volume-${track.id}`}
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={track.volume}
          onChange={(e) => onUpdate(track.id, { volume: Number(e.target.value) })}
          className="flex-1 accent-lime"
        />
        <span className="w-8 text-right font-mono">{track.volume.toFixed(2)}</span>
      </label>

      <label className="flex items-center gap-2 text-xs">
        <input
          data-testid={`audio-ducking-${track.id}`}
          type="checkbox"
          checked={track.ducking}
          onChange={(e) => onUpdate(track.id, { ducking: e.target.checked })}
          className="accent-lime"
        />
        <span className="text-muted">Ducking (abaixa a trilha quando o vídeo está audível)</span>
      </label>

      <div className="grid grid-cols-3 gap-1 text-[11px]">
        <label className="text-muted">
          Entra (s)
          <input
            data-testid={`audio-enter-${track.id}`}
            type="number"
            min={0}
            step={0.5}
            value={track.enter}
            onChange={(e) => onUpdate(track.id, { enter: Math.max(0, Number(e.target.value)) })}
            className="mt-0.5 w-full rounded border border-line bg-panel px-1 py-0.5 outline-none focus:border-lime"
          />
        </label>
        <label className="text-muted">
          Sai (s)
          <input
            data-testid={`audio-exit-${track.id}`}
            type="number"
            min={0}
            step={0.5}
            value={track.exit ?? ''}
            placeholder="fim"
            onChange={(e) => onUpdate(track.id, { exit: e.target.value === '' ? null : Number(e.target.value) })}
            className="mt-0.5 w-full rounded border border-line bg-panel px-1 py-0.5 outline-none focus:border-lime"
          />
        </label>
        <label className="text-muted">
          Offset (s)
          <input
            data-testid={`audio-offset-${track.id}`}
            type="number"
            min={0}
            step={0.5}
            value={track.offset}
            onChange={(e) => onUpdate(track.id, { offset: Math.max(0, Number(e.target.value)) })}
            className="mt-0.5 w-full rounded border border-line bg-panel px-1 py-0.5 outline-none focus:border-lime"
          />
        </label>
      </div>

      {track.src === null && (
        <p className="text-[11px] text-red" role="status">
          Áudio não sobreviveu ao autosave (espaço do navegador). Reenvie o arquivo ou use o JSON exportado.
        </p>
      )}
    </li>
  );
}