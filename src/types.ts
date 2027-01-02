/** Tipos do domínio do remix. Fonte única para projeto, EDL, overlays e áudio. */

export interface Segment {
  id: string;
  /** segundos no vídeo fonte */
  start: number;
  /** segundos no vídeo fonte (maior que start) */
  end: number;
  /** 0.5 a 2 */
  speed: number;
  muted: boolean;
  /** fade de entrada em segundos de SAÍDA (timeline do remix) */
  fadeIn: number;
  /** fade de saída em segundos de SAÍDA */
  fadeOut: number;
}

export interface OverlayBase {
  id: string;
  /** centro, normalizado 0–1 */
  x: number;
  y: number;
  opacity: number;
  /** tempo de SAÍDA (segundos no timeline do remix) */
  enter: number;
  /** null = até o fim do remix */
  exit: number | null;
}

export interface TextOverlay extends OverlayBase {
  kind: 'text';
  text: string;
  /** largura normalizada 0–1 */
  w: number;
  color: string;
  fontSize: number;
  font: string;
  align: 'left' | 'center' | 'right';
}

export interface ImageOverlay extends OverlayBase {
  kind: 'image';
  /** dataURL ou URL http(s) */
  src: string;
  w: number;
  h: number;
}

export interface ShapeOverlay extends OverlayBase {
  kind: 'shape';
  shape: 'rect' | 'circle';
  color: string;
  w: number;
  h: number;
}

export type Overlay = TextOverlay | ImageOverlay | ShapeOverlay;

export interface AudioTrack {
  id: string;
  name: string;
  volume: number;
  /** reduz o volume da trilha enquanto o vídeo principal está audível */
  ducking: boolean;
  enter: number;
  exit: number | null;
  /** segundos da trilha a iniciar quando o remix começa no tempo 0 */
  offset: number;
  /** dataURL do arquivo; null quando não sobreviveu ao autosave */
  src: string | null;
  /** picos normalizados 0–1 para a waveform */
  peaks: number[];
}

export interface LoopRange {
  a: number;
  b: number;
}

export interface Project {
  id: string;
  name: string;
  video: {
    id: string;
    url?: string;
    title?: string;
    channel?: string;
    thumb?: string;
  };
  segments: Segment[];
  overlays: Overlay[];
  audio: AudioTrack[];
  loop: LoopRange | null;
  updatedAt: number;
}

export interface PlayerErrorInfo {
  code?: number;
  message: string;
  link?: string;
}