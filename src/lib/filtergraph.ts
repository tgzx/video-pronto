/**
 * Builder puro do filtergraph do remix (fonte única compartilhada entre a renderização
 * no navegador (ffmpeg.wasm) e a ponte local (fluent-ffmpeg)). Sem DOM e sem imports de
 * runtime: recebe dados normalizados e devolve os args do ffmpeg.
 *
 * Convenções (idênticas ao preview):
 * - segmentos: start/end em segundos de FONTE; speed 0.5–2; fade em segundos de SAÍDA;
 * - overlays: PNGs já renderizados em pixels de saída, centrados em (x, y) px, com janela
 *   de exibição [enter, exit] em segundos de saída;
 * - trilhas: offset = posição inicial na trilha; enter/exit em segundos de saída;
 *   ducking via sidechaincompress (áudio principal como sidechain).
 * - loop A/B é recurso de preview e é ignorado na renderização (documentado).
 */

export interface FgSegment {
  start: number;
  end: number;
  speed: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
}

export interface FgOverlay {
  /** nome do arquivo PNG já escrito no filesystem do ffmpeg */
  file: string;
  /** centro em pixels de saída */
  x: number;
  y: number;
  /** dimensões do PNG em pixels */
  width: number;
  height: number;
  enter: number;
  exit: number | null;
}

export interface FgTrack {
  file: string;
  enter: number;
  exit: number | null;
  offset: number;
  volume: number;
  ducking: boolean;
}

export interface FiltergraphOptions {
  width: number;
  height: number;
  fps: number;
  segments: FgSegment[];
  overlays: FgOverlay[];
  tracks: FgTrack[];
  /** o arquivo de entrada possui faixa de áudio */
  hasSourceAudio: boolean;
  /** duração total do remix (saída), para limiter trilhas */
  totalDuration: number;
}

export interface FiltergraphResult {
  /** args completos do ffmpeg (sem -i do input principal; o chamador monta os -i) */
  args: string[];
  /** índices dos inputs de overlay/trilha usados (para o chamador saber a ordem dos -i) */
  overlayInputCount: number;
  trackInputCount: number;
  hasAudioOutput: boolean;
}

/** Dimensões de saída a partir da fonte e da resolução escolhida (fonte única wasm/ponte). */
export function targetSize(src: { width: number; height: number }, resolution: string): { W: number; H: number } {
  if (resolution === 'source') return { W: src.width, H: src.height };
  const h = Number(resolution);
  if (!Number.isFinite(h) || h <= 0) return { W: src.width, H: src.height };
  const w = Math.max(2, Math.round((h * src.width) / src.height / 2) * 2);
  return { W: w, H: h };
}

function atempoChain(speed: number): string {
  // atempo aceita 0.5–100 por instância; encadeia para fora dessa faixa
  let s = speed;
  const parts: string[] = [];
  while (s < 0.5) {
    parts.push('atempo=0.5');
    s /= 0.5;
  }
  while (s > 100) {
    parts.push('atempo=100');
    s /= 100;
  }
  parts.push(`atempo=${round(s)}`);
  return parts.join(',');
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function enableExpr(enter: number, exit: number | null): string {
  const e = round(Math.max(0, enter));
  return exit === null ? `gte(t,${e})` : `between(t,${e},${round(exit)})`;
}

/** Constrói o filtergraph + args de saída a partir de um remix normalizado. */
export function buildFiltergraph(o: FiltergraphOptions): FiltergraphResult {
  const { width: W, height: H, fps, segments, overlays, tracks, hasSourceAudio, totalDuration } = o;
  const N = segments.length;
  if (N === 0) throw new Error('Remix sem segmentos.');

  const parts: string[] = [];

  // ---- vídeo: split por segmento ----
  parts.push(`[0:v]split=${N}${segments.map((_, i) => `[vS${i}]`).join('')}`);
  segments.forEach((seg, i) => {
    const dur = (seg.end - seg.start) / seg.speed;
    const filters: string[] = [
      `trim=start=${round(seg.start)}:end=${round(seg.end)}`,
      `setpts=(PTS-STARTPTS)/${round(seg.speed)}`,
      `fps=${fps}`,
      `scale=${W}:${H}`,
      'setsar=1',
      'format=yuv420p',
    ];
    const fin = Math.min(Math.max(0, seg.fadeIn), dur);
    const fout = Math.min(Math.max(0, seg.fadeOut), dur);
    if (fin > 0) filters.push(`fade=t=in:st=0:d=${round(fin)}`);
    if (fout > 0) filters.push(`fade=t=out:st=${round(Math.max(0, dur - fout))}:d=${round(fout)}`);
    parts.push(`[vS${i}]${filters.join(',')}[v${i}]`);
  });

  // ---- áudio dos segmentos ----
  if (hasSourceAudio) {
    parts.push(`[0:a]asplit=${N}${segments.map((_, i) => `[aS${i}]`).join('')}`);
    segments.forEach((seg, i) => {
      const dur = (seg.end - seg.start) / seg.speed;
      const filters: string[] = [
        `atrim=start=${round(seg.start)}:end=${round(seg.end)}`,
        'asetpts=PTS-STARTPTS',
      ];
      if (!seg.muted) filters.push(atempoChain(seg.speed));
      else filters.push('volume=0');
      filters.push('aresample=44100', 'aformat=sample_fmts=fltp:channel_layouts=stereo');
      const fin = Math.min(Math.max(0, seg.fadeIn), dur);
      const fout = Math.min(Math.max(0, seg.fadeOut), dur);
      if (fin > 0 && !seg.muted) filters.push(`afade=t=in:st=0:d=${round(fin)}`);
      if (fout > 0 && !seg.muted) filters.push(`afade=t=out:st=${round(Math.max(0, dur - fout))}:d=${round(fout)}`);
      parts.push(`[aS${i}]${filters.join(',')}[a${i}]`);
    });
    const labels = segments.flatMap((_, i) => [`[v${i}]`, `[a${i}]`]);
    parts.push(`${labels.join('')}concat=n=${N}:v=1:a=1[cv][ca]`);
    parts.push('[ca]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[caN]');
  } else {
    // sem áudio de origem: só concat de vídeo
    const labels = segments.map((_, i) => `[v${i}]`);
    parts.push(`${labels.join('')}concat=n=${N}:v=1:a=0[cv]`);
  }

  // ---- overlays (PNGs centrados, janela de tempo) ----
  // inputs: 0 = vídeo principal; 1..O = overlays; O+1.. = trilhas
  const O = overlays.length;
  let videoOut = 'cv';
  overlays.forEach((ov, k) => {
    const next = k === O - 1 ? 'vout' : `tv${k}`;
    const x = Math.round(ov.x - ov.width / 2);
    const y = Math.round(ov.y - ov.height / 2);
    parts.push(
      `[${videoOut}][${1 + k}:v]overlay=x=${x}:y=${y}:enable='${enableExpr(ov.enter, ov.exit)}'[${next}]`,
    );
    videoOut = next;
  });

  // ---- trilhas de áudio + ducking + mix ----
  const audioInputs: string[] = [];
  const T = tracks.length;
  let audioOut: string | null = null;

  if (hasSourceAudio) {
    audioInputs.push('caN');
  } else if (T > 0) {
    // sem áudio de origem mas com trilhas: base de silêncio da duração total
    parts.push(`anullsrc=r=44100:cl=stereo,atrim=0:${round(totalDuration)}[sil]`);
    audioInputs.push('sil');
  }

  tracks.forEach((trk, j) => {
    const inputIdx = 1 + O + j;
    const start = Math.max(0, trk.offset);
    const end = trk.exit !== null ? start + Math.max(0, trk.exit - trk.enter) : null;
    const pre: string[] = [`atrim=start=${round(start)}${end !== null ? `:end=${round(end)}` : ''}`, 'asetpts=PTS-STARTPTS'];
    const enterMs = Math.round(Math.max(0, trk.enter) * 1000);
    pre.push(`adelay=${enterMs}:all=1`);
    pre.push(`volume=${round(trk.volume)}`);
    pre.push('aresample=44100', 'aformat=sample_fmts=fltp:channel_layouts=stereo');
    const preLabel = `tpre${j}`;
    parts.push(`[${inputIdx}:a]${pre.join(',')}[${preLabel}]`);
    if (trk.ducking && hasSourceAudio) {
      parts.push(`[${preLabel}][caN]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=300[t${j}]`);
      audioInputs.push(`t${j}`);
    } else {
      audioInputs.push(preLabel);
    }
  });

  if (T > 0 || hasSourceAudio) {
    if (audioInputs.length === 1) {
      audioOut = audioInputs[0];
    } else {
      parts.push(`${audioInputs.map((a) => `[${a}]`).join('')}amix=inputs=${audioInputs.length}:duration=first:dropout_transition=0:normalize=0[mix]`);
      audioOut = 'mix';
    }
    // corte final na duração do remix: amix duration=first não garante isso no ffmpeg 9
    // (evidência F2.4: vídeo 5s + trilha 6s → áudio saía com 6s) e trilhas não podem
    // ultrapassar o fim do remix.
    parts.push(`[${audioOut}]atrim=start=0:end=${round(totalDuration + 0.05)},asetpts=PTS-STARTPTS[aout]`);
    audioOut = 'aout';
  }

  // ---- args de saída ----
  const args: string[] = ['-filter_complex', parts.join(';')];
  args.push('-map', `[${videoOut}]`);
  if (audioOut) args.push('-map', `[${audioOut}]`);
  else args.push('-an');
  args.push(
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
  );
  if (audioOut) args.push('-c:a', 'aac', '-b:a', '192k');
  args.push('-movflags', '+faststart');

  return {
    args,
    overlayInputCount: O,
    trackInputCount: T,
    hasAudioOutput: audioOut !== null,
  };
}