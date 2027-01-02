/** Cálculos do timeline de SAÍDA (remix) a partir dos segmentos (tempos de fonte). */
import type { Segment } from '../types';

export interface TimedSegment {
  seg: Segment;
  index: number;
  /** início no timeline de saída */
  outStart: number;
  /** fim no timeline de saída */
  outEnd: number;
  /** duração em saída */
  outDur: number;
}

export interface TimelineInfo {
  items: TimedSegment[];
  total: number;
}

export function buildTimeline(segments: Segment[]): TimelineInfo {
  const items: TimedSegment[] = [];
  let t = 0;
  segments.forEach((seg, index) => {
    const outDur = (seg.end - seg.start) / seg.speed;
    items.push({ seg, index, outStart: t, outEnd: t + outDur, outDur });
    t += outDur;
  });
  return { items, total: t };
}

/** Segmento ativo no tempo de saída dado (último, se além do fim). */
export function segmentAt(items: TimedSegment[], outTime: number): TimedSegment | null {
  for (const it of items) {
    if (outTime >= it.outStart && outTime < it.outEnd) return it;
  }
  return items.length > 0 ? items[items.length - 1] : null;
}

/** Tempo de fonte correspondente a um tempo de saída. */
export function sourceTimeAt(items: TimedSegment[], outTime: number): { timed: TimedSegment; source: number } | null {
  const timed = segmentAt(items, outTime);
  if (!timed) return null;
  const source = timed.seg.start + (outTime - timed.outStart) * timed.seg.speed;
  return { timed, source };
}

/** Tempo de saída correspondente a um tempo de fonte (null se fora de todos os segmentos). */
export function outTimeOfSource(items: TimedSegment[], source: number): number | null {
  for (const it of items) {
    if (source >= it.seg.start && source <= it.seg.end) {
      return it.outStart + (source - it.seg.start) / it.seg.speed;
    }
  }
  return null;
}