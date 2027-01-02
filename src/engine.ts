/** Motor de preview: reproduz a sequência montada via IFrame Player API oficial. */
import type { AudioTrack, Segment } from './types';
import { buildTimeline, sourceTimeAt } from './lib/timeline';
import { getPlayerInstance } from './player-registry';
import { useStore } from './store';

const audioEls = new Map<string, HTMLAudioElement>();
let rafId = 0;
let lastVolume = -1;
let lastVolumeAt = 0;

function fadeVolume(seg: Segment, outInSeg: number): number {
  let v = 1;
  if (seg.fadeIn > 0 && outInSeg < seg.fadeIn) v = outInSeg / seg.fadeIn;
  if (seg.fadeOut > 0) {
    const outDur = (seg.end - seg.start) / seg.speed;
    const fromEnd = outDur - outInSeg;
    if (fromEnd < seg.fadeOut) v = Math.min(v, Math.max(0, fromEnd / seg.fadeOut));
  }
  return Math.max(0, Math.min(1, v));
}

function applySegmentAudio(player: NonNullable<ReturnType<typeof getPlayerInstance>>, seg: Segment, outInSeg: number, force = false): void {
  const now = performance.now();
  if (seg.muted) {
    player.mute();
    lastVolume = -1;
    return;
  }
  player.unMute();
  const v = fadeVolume(seg, outInSeg);
  if (!force && Math.abs(v - lastVolume) < 0.03 && now - lastVolumeAt < 120) return;
  lastVolume = v;
  lastVolumeAt = now;
  player.setVolume(v);
}

export function engineToggle(): void {
  if (useStore.getState().playing) enginePause();
  else enginePlay();
}

export function enginePlay(): void {
  const s = useStore.getState();
  const player = getPlayerInstance();
  if (!player || !s.playerReady || s.project.segments.length === 0) return;
  const { total } = buildTimeline(s.project.segments);
  let t = s.outputTime;
  if (t >= total - 0.05 || t < 0) t = 0;
  engineSeek(t, true);
  s.setPlaying(true);
  player.playVideo();
  startAudio();
  scheduleTick();
}

export function enginePause(): void {
  const player = getPlayerInstance();
  player?.pauseVideo();
  useStore.getState().setPlaying(false);
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  audioEls.forEach((el) => el.pause());
}

/** Move o playhead para um tempo de saída, reposicionando o player. */
export function engineSeek(outTime: number, keepPlaying = useStore.getState().playing): void {
  const s = useStore.getState();
  const player = getPlayerInstance();
  if (!player || !s.playerReady) return;
  const { items, total } = buildTimeline(s.project.segments);
  if (items.length === 0) return;
  const t = Math.min(Math.max(outTime, 0), Math.max(total - 0.01, 0));
  const pos = sourceTimeAt(items, t);
  if (!pos) return;
  player.seekTo(pos.source, true);
  player.setPlaybackRate(pos.timed.seg.speed);
  applySegmentAudio(player, pos.timed.seg, t - pos.timed.outStart, true);
  s.setOutputTime(t);
  syncAudioPositions(t);
  if (keepPlaying) scheduleTick();
}

function scheduleTick(): void {
  if (rafId) return;
  const step = () => {
    rafId = 0;
    tick();
  };
  rafId = requestAnimationFrame(step);
}

function tick(): void {
  const s = useStore.getState();
  const player = getPlayerInstance();
  if (!player || !s.playing) return;
  const { items, total } = buildTimeline(s.project.segments);
  if (items.length === 0) {
    s.setPlaying(false);
    return;
  }
  const srcTime = player.getCurrentTime();
  const pos = sourceTimeAt(items, srcTime);
  if (!pos) {
    scheduleTick();
    return;
  }
  const { timed } = pos;
  let out = timed.outStart + (srcTime - timed.seg.start) / timed.seg.speed;

  // Loop A/B em tempo de saída
  if (s.project.loop) {
    const { a, b } = s.project.loop;
    if (out >= b) {
      engineSeek(a, true);
      return;
    }
  }

  // Fim do segmento -> avança (ou encerra o remix no último)
  if (srcTime >= timed.seg.end - 0.03) {
    const next = items[timed.index + 1];
    if (next) {
      engineSeek(next.outStart, true);
      return;
    }
    s.setPlaying(false);
    s.setOutputTime(total);
    audioEls.forEach((el) => el.pause());
    return;
  }

  applySegmentAudio(player, timed.seg, out - timed.outStart);
  syncAudioVolume(out, !timed.seg.muted);
  s.setOutputTime(out);
  scheduleTick();
}

function ensureAudioEl(track: AudioTrack): HTMLAudioElement | null {
  if (!track.src) return null;
  let el = audioEls.get(track.id);
  if (!el) {
    el = new Audio();
    el.src = track.src;
    el.preload = 'auto';
    audioEls.set(track.id, el);
  }
  return el;
}

function startAudio(): void {
  const s = useStore.getState();
  for (const track of s.project.audio) {
    const el = ensureAudioEl(track);
    if (!el) continue;
    el.volume = track.volume;
    if (el.paused) {
      try {
        el.currentTime = Math.min(track.offset, el.duration || track.offset);
      } catch {
        // metadados ainda não carregados: ignora
      }
      el.play().catch(() => {
        useStore.getState().showToast('Política do navegador: interaja com a página para liberar o áudio das trilhas.');
      });
    }
  }
}

function syncAudioVolume(out: number, videoAudible: boolean): void {
  const s = useStore.getState();
  for (const track of s.project.audio) {
    const el = audioEls.get(track.id);
    if (!el) continue;
    const active = out >= track.enter && (track.exit === null || out <= track.exit);
    const target = track.volume * (track.ducking && videoAudible ? 0.25 : 1);
    el.volume = Math.max(0, Math.min(1, target));
    if (!active && !el.paused) el.pause();
    if (active && el.paused && s.playing) {
      el.play().catch(() => undefined);
    }
  }
}

function syncAudioPositions(out: number): void {
  const s = useStore.getState();
  for (const track of s.project.audio) {
    const el = audioEls.get(track.id);
    if (!el || !Number.isFinite(el.duration)) continue;
    const t = track.offset + Math.max(0, out - track.enter);
    if (t < el.duration) {
      try {
        el.currentTime = t;
      } catch {
        // ignora
      }
    }
  }
}

/** Remove elementos de áudio de trilhas que foram excluídas. */
export function pruneAudioElements(): void {
  const ids = new Set(useStore.getState().project.audio.map((a) => a.id));
  for (const [id, el] of audioEls) {
    if (!ids.has(id)) {
      el.pause();
      el.removeAttribute('src');
      audioEls.delete(id);
    }
  }
}