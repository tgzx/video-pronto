/** Schema EDL v1: validação, serialização e conversão projeto <-> EDL. */
import type { AudioTrack, ImageOverlay, LoopRange, Overlay, Project, Segment, ShapeOverlay, TextOverlay } from './types';
import { fromBase64Url, toBase64Url, uid } from './lib/util';

export interface EdlV1 {
  version: number;
  project: { name: string; id?: string };
  video: { id: string; url?: string; title?: string; channel?: string };
  segments: Segment[];
  overlays: Overlay[];
  audio: AudioTrack[];
  loop: LoopRange | null;
}

export type EdlValidateResult =
  | { ok: true; edl: EdlV1 }
  | { ok: false; errors: string[] };

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

function err(errors: string[], path: string, msg: string): void {
  errors.push(`${path}: ${msg}`);
}

function readSegment(v: unknown, path: string, errors: string[]): Segment | null {
  if (!isObj(v)) {
    err(errors, path, 'deve ser um objeto');
    return null;
  }
  let ok = true;
  const id = isStr(v.id) && v.id.length > 0 ? v.id : uid('s');
  const start = v.start;
  const end = v.end;
  if (!isNum(start)) { err(errors, `${path}.start`, 'deve ser um número'); ok = false; }
  if (!isNum(end)) { err(errors, `${path}.end`, 'deve ser um número'); ok = false; }
  if (isNum(start) && start < 0) { err(errors, `${path}.start`, 'deve ser >= 0'); ok = false; }
  if (isNum(start) && isNum(end) && end <= start) { err(errors, `${path}.end`, 'deve ser maior que start'); ok = false; }
  const speed = v.speed === undefined ? 1 : v.speed;
  if (!isNum(speed) || speed < 0.5 || speed > 2) { err(errors, `${path}.speed`, 'deve estar entre 0.5 e 2'); ok = false; }
  const muted = v.muted === undefined ? false : v.muted;
  if (typeof muted !== 'boolean') { err(errors, `${path}.muted`, 'deve ser true/false'); ok = false; }
  const fadeIn = v.fadeIn === undefined ? 0 : v.fadeIn;
  if (!isNum(fadeIn) || fadeIn < 0) { err(errors, `${path}.fadeIn`, 'deve ser >= 0'); ok = false; }
  const fadeOut = v.fadeOut === undefined ? 0 : v.fadeOut;
  if (!isNum(fadeOut) || fadeOut < 0) { err(errors, `${path}.fadeOut`, 'deve ser >= 0'); ok = false; }
  if (!ok) return null;
  return {
    id,
    start: start as number,
    end: end as number,
    speed: speed as number,
    muted: muted as boolean,
    fadeIn: fadeIn as number,
    fadeOut: fadeOut as number,
  };
}

function readOverlay(v: unknown, path: string, errors: string[]): Overlay | null {
  if (!isObj(v)) {
    err(errors, path, 'deve ser um objeto');
    return null;
  }
  const kind = v.kind;
  if (kind !== 'text' && kind !== 'image' && kind !== 'shape') {
    err(errors, `${path}.kind`, 'deve ser "text", "image" ou "shape"');
    return null;
  }
  let ok = true;
  const id = isStr(v.id) && v.id.length > 0 ? v.id : uid('o');
  const x = v.x === undefined ? 0.5 : v.x;
  const y = v.y === undefined ? 0.5 : v.y;
  const opacity = v.opacity === undefined ? 1 : v.opacity;
  const enter = v.enter === undefined ? 0 : v.enter;
  const exit = v.exit === undefined ? null : v.exit;
  if (!isNum(x) || x < 0 || x > 1) { err(errors, `${path}.x`, 'deve estar entre 0 e 1'); ok = false; }
  if (!isNum(y) || y < 0 || y > 1) { err(errors, `${path}.y`, 'deve estar entre 0 e 1'); ok = false; }
  if (!isNum(opacity) || opacity < 0 || opacity > 1) { err(errors, `${path}.opacity`, 'deve estar entre 0 e 1'); ok = false; }
  if (!isNum(enter) || enter < 0) { err(errors, `${path}.enter`, 'deve ser >= 0'); ok = false; }
  if (exit !== null && (!isNum(exit) || exit < (isNum(enter) ? (enter as number) : 0))) {
    err(errors, `${path}.exit`, 'deve ser null ou >= enter');
    ok = false;
  }
  const base = { id, x: x as number, y: y as number, opacity: opacity as number, enter: enter as number, exit: exit as number | null };

  if (kind === 'text') {
    const text = isStr(v.text) ? v.text : null;
    if (text === null) { err(errors, `${path}.text`, 'deve ser uma string'); ok = false; }
    const w = v.w === undefined ? 0.8 : v.w;
    if (!isNum(w) || w < 0.01 || w > 1) { err(errors, `${path}.w`, 'deve estar entre 0.01 e 1'); ok = false; }
    const color = isStr(v.color) && COLOR_RE.test(v.color) ? v.color : null;
    if (color === null) { err(errors, `${path}.color`, 'deve ser uma cor hex (ex.: #ffffff)'); ok = false; }
    const fontSize = v.fontSize === undefined ? 48 : v.fontSize;
    if (!isNum(fontSize) || fontSize < 8 || fontSize > 400) { err(errors, `${path}.fontSize`, 'deve estar entre 8 e 400'); ok = false; }
    const font = isStr(v.font) && v.font.length <= 120 ? v.font : null;
    if (font === null) { err(errors, `${path}.font`, 'deve ser uma string (<= 120 caracteres)'); ok = false; }
    const align = v.align === undefined ? 'center' : v.align;
    if (align !== 'left' && align !== 'center' && align !== 'right') { err(errors, `${path}.align`, 'deve ser "left", "center" ou "right"'); ok = false; }
    if (!ok) return null;
    const o: TextOverlay = { ...base, kind: 'text', text: text as string, w: w as number, color: color as string, fontSize: fontSize as number, font: font as string, align: align as 'left' | 'center' | 'right' };
    return o;
  }

  if (kind === 'image') {
    const src = isStr(v.src) && v.src.length > 0 ? v.src : null;
    if (src === null) { err(errors, `${path}.src`, 'deve ser uma string não vazia (dataURL ou https://)'); ok = false; }
    const w = v.w === undefined ? 0.3 : v.w;
    const h = v.h === undefined ? 0.2 : v.h;
    if (!isNum(w) || w < 0.01 || w > 1) { err(errors, `${path}.w`, 'deve estar entre 0.01 e 1'); ok = false; }
    if (!isNum(h) || h < 0.01 || h > 1) { err(errors, `${path}.h`, 'deve estar entre 0.01 e 1'); ok = false; }
    if (!ok) return null;
    const o: ImageOverlay = { ...base, kind: 'image', src: src as string, w: w as number, h: h as number };
    return o;
  }

  const shape = v.shape === undefined ? 'rect' : v.shape;
  if (shape !== 'rect' && shape !== 'circle') { err(errors, `${path}.shape`, 'deve ser "rect" ou "circle"'); ok = false; }
  const color = isStr(v.color) && COLOR_RE.test(v.color) ? v.color : null;
  if (color === null) { err(errors, `${path}.color`, 'deve ser uma cor hex (ex.: #d6ff62)'); ok = false; }
  const w = v.w === undefined ? 0.5 : v.w;
  const h = v.h === undefined ? 0.12 : v.h;
  if (!isNum(w) || w < 0.01 || w > 1) { err(errors, `${path}.w`, 'deve estar entre 0.01 e 1'); ok = false; }
  if (!isNum(h) || h < 0.01 || h > 1) { err(errors, `${path}.h`, 'deve estar entre 0.01 e 1'); ok = false; }
  if (!ok) return null;
    const o: ShapeOverlay = { ...base, kind: 'shape', shape: shape as 'rect' | 'circle', color: color as string, w: w as number, h: h as number };
  return o;
}

function readAudio(v: unknown, path: string, errors: string[]): AudioTrack | null {
  if (!isObj(v)) {
    err(errors, path, 'deve ser um objeto');
    return null;
  }
  let ok = true;
  const id = isStr(v.id) && v.id.length > 0 ? v.id : uid('a');
  const name = isStr(v.name) && v.name.length > 0 ? v.name : 'trilha';
  const volume = v.volume === undefined ? 0.6 : v.volume;
  if (!isNum(volume) || volume < 0 || volume > 1) { err(errors, `${path}.volume`, 'deve estar entre 0 e 1'); ok = false; }
  const ducking = v.ducking === undefined ? false : v.ducking;
  if (typeof ducking !== 'boolean') { err(errors, `${path}.ducking`, 'deve ser true/false'); ok = false; }
  const enter = v.enter === undefined ? 0 : v.enter;
  if (!isNum(enter) || enter < 0) { err(errors, `${path}.enter`, 'deve ser >= 0'); ok = false; }
  const exit = v.exit === undefined ? null : v.exit;
  if (exit !== null && (!isNum(exit) || exit < (isNum(enter) ? (enter as number) : 0))) {
    err(errors, `${path}.exit`, 'deve ser null ou >= enter');
    ok = false;
  }
  const offset = v.offset === undefined ? 0 : v.offset;
  if (!isNum(offset) || offset < 0) { err(errors, `${path}.offset`, 'deve ser >= 0'); ok = false; }
  const src = v.src === undefined || v.src === null ? null : v.src;
  if (src !== null && !isStr(src)) { err(errors, `${path}.src`, 'deve ser uma string ou null'); ok = false; }
  let peaks: number[] = [];
  if (v.peaks !== undefined) {
    if (!Array.isArray(v.peaks) || v.peaks.some((p) => !isNum(p) || p < 0 || p > 1)) {
      err(errors, `${path}.peaks`, 'deve ser um array de números entre 0 e 1');
      ok = false;
    } else {
      peaks = v.peaks as number[];
    }
  }
  if (!ok) return null;
  return {
    id,
    name: name as string,
    volume: volume as number,
    ducking: ducking as boolean,
    enter: enter as number,
    exit: exit as number | null,
    offset: offset as number,
    src: src as string | null,
    peaks,
  };
}

/** Valida um EDL cru (vindo de JSON colado). Erros apontam o campo exato. */
export function validateEdl(raw: unknown): EdlValidateResult {
  const errors: string[] = [];
  if (!isObj(raw)) {
    return { ok: false, errors: ['A raiz do JSON deve ser um objeto'] };
  }
  if (raw.version !== undefined && raw.version !== 1) {
    err(errors, 'version', 'somente a versão 1 é suportada');
  }

  const projectName = raw.project === undefined ? 'Meu remix' : isObj(raw.project) && isStr(raw.project.name) ? raw.project.name : null;
  if (raw.project !== undefined && projectName === null) {
    err(errors, 'project.name', 'deve ser uma string');
  } else if (isStr(projectName) && projectName.length > 120) {
    err(errors, 'project.name', 'deve ter no máximo 120 caracteres');
  }
  const projectId =
    raw.project !== undefined && isObj(raw.project) && isStr(raw.project.id) && raw.project.id.length > 0
      ? raw.project.id
      : undefined;

  if (!isObj(raw.video) || !isStr(raw.video.id) || !VIDEO_ID_RE.test(raw.video.id)) {
    err(errors, 'video.id', 'é obrigatório e deve ser um ID de 11 caracteres do YouTube');
  }

  const segmentsRaw = raw.segments === undefined ? [] : raw.segments;
  if (!Array.isArray(segmentsRaw)) {
    err(errors, 'segments', 'deve ser um array');
  }
  const segments: Segment[] = [];
  if (Array.isArray(segmentsRaw)) {
    segmentsRaw.forEach((s, i) => {
      const seg = readSegment(s, `segments[${i}]`, errors);
      if (seg) segments.push(seg);
    });
  }

  const overlaysRaw = raw.overlays === undefined ? [] : raw.overlays;
  if (!Array.isArray(overlaysRaw)) {
    err(errors, 'overlays', 'deve ser um array');
  }
  const overlays: Overlay[] = [];
  if (Array.isArray(overlaysRaw)) {
    overlaysRaw.forEach((o, i) => {
      const ov = readOverlay(o, `overlays[${i}]`, errors);
      if (ov) overlays.push(ov);
    });
  }

  const audioRaw = raw.audio === undefined ? [] : raw.audio;
  if (!Array.isArray(audioRaw)) {
    err(errors, 'audio', 'deve ser um array');
  }
  const audio: AudioTrack[] = [];
  if (Array.isArray(audioRaw)) {
    audioRaw.forEach((a, i) => {
      const tr = readAudio(a, `audio[${i}]`, errors);
      if (tr) audio.push(tr);
    });
  }

  let loop: LoopRange | null = null;
  if (raw.loop !== undefined && raw.loop !== null) {
    if (!isObj(raw.loop) || !isNum(raw.loop.a) || !isNum(raw.loop.b) || (raw.loop.a as number) < 0 || (raw.loop.b as number) <= (raw.loop.a as number)) {
      err(errors, 'loop', 'deve ser null ou { a, b } com a >= 0 e b > a');
    } else {
      loop = { a: raw.loop.a as number, b: raw.loop.b as number };
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const videoRaw = raw.video as Record<string, unknown>;
  const edl: EdlV1 = {
    version: 1,
    project: { name: (projectName as string) || 'Meu remix', ...(projectId ? { id: projectId } : {}) },
    video: {
      id: videoRaw.id as string,
      ...(isStr(videoRaw.url) ? { url: videoRaw.url } : {}),
      ...(isStr(videoRaw.title) ? { title: videoRaw.title } : {}),
      ...(isStr(videoRaw.channel) ? { channel: videoRaw.channel } : {}),
    },
    segments,
    overlays: overlays.map((o) => ({ ...o })),
    audio,
    loop: loop ? { ...loop } : null,
  };
  return { ok: true, edl };
}

/** Projeto -> EDL serializável. */
export function toEdl(project: Project): EdlV1 {
  return {
    version: 1,
    project: { name: project.name, id: project.id },
    video: {
      id: project.video.id,
      ...(project.video.url ? { url: project.video.url } : {}),
      ...(project.video.title ? { title: project.video.title } : {}),
      ...(project.video.channel ? { channel: project.video.channel } : {}),
    },
    segments: project.segments.map((s) => ({ ...s })),
    overlays: project.overlays.map((o) => ({ ...o })),
    audio: project.audio.map((a) => ({ ...a })),
    loop: project.loop ? { ...project.loop } : null,
  };
}

/** EDL -> Projeto. Preserva o id do projeto base quando houver. */
export function applyEdl(edl: EdlV1, base?: Project): Project {
  return {
    id: base?.id ?? edl.project.id ?? uid('p'),
    name: edl.project.name,
    video: { id: edl.video.id, ...(edl.video.url ? { url: edl.video.url } : {}), ...(edl.video.title ? { title: edl.video.title } : {}), ...(edl.video.channel ? { channel: edl.video.channel } : {}) },
    segments: edl.segments.map((s) => ({ ...s })),
    overlays: edl.overlays as unknown as Overlay[],
    audio: edl.audio as unknown as AudioTrack[],
    loop: edl.loop ? { ...edl.loop } : null,
    updatedAt: Date.now(),
  };
}

/** Limite de tamanho do parâmetro edl na URL (hash). Acima disso, omitimos e avisamos. */
export const EDL_HASH_LIMIT = 28000;

/** Projeto -> parâmetro edl (base64url) ou null quando não couber no hash. */
export function edlToHashParam(project: Project): string | null {
  if (!project.video.id) return null;
  const json = JSON.stringify(toEdl(project));
  if (json.length > EDL_HASH_LIMIT) return null;
  return toBase64Url(json);
}

/** Lê um projeto do parâmetro edl da URL. null se inválido. */
export function projectFromHashParam(param: string): Project | null {
  try {
    const raw = JSON.parse(fromBase64Url(param)) as unknown;
    const res = validateEdl(raw);
    return res.ok ? applyEdl(res.edl) : null;
  } catch {
    return null;
  }
}

/** Exemplo completo usado na página #/agent e no placeholder do painel EDL. */
export const EDL_EXAMPLE = JSON.stringify(
  {
    version: 1,
    project: { name: 'Melhores momentos' },
    video: { id: 'dQw4w9WgXcQ' },
    segments: [
      { id: 's1', start: 0, end: 12.5, speed: 1, muted: false, fadeIn: 0, fadeOut: 0.5 },
      { id: 's2', start: 40, end: 52, speed: 1.25, muted: false, fadeIn: 0.5, fadeOut: 0 },
    ],
    overlays: [
      { id: 'o1', kind: 'text', text: 'Olá!', x: 0.5, y: 0.15, w: 0.8, opacity: 1, color: '#ffffff', fontSize: 64, font: 'system-ui', align: 'center', enter: 0, exit: 8 },
      { id: 'o2', kind: 'shape', shape: 'rect', color: '#d6ff62', x: 0.5, y: 0.85, w: 0.6, h: 0.08, opacity: 0.6, enter: 0, exit: null },
    ],
    audio: [
      { id: 'a1', name: 'trilha.mp3', volume: 0.6, ducking: true, enter: 0, exit: null, offset: 0, src: null, peaks: [] },
    ],
    loop: null,
  },
  null,
  2,
);