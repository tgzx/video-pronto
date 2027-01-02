/** Store central (Zustand): projeto, UI, persistência e sincronização por hash. */
import { create } from 'zustand';
import type { AudioTrack, ImageOverlay, Overlay, PlayerErrorInfo, Project, ShapeOverlay, Segment, TextOverlay } from './types';
import { applyEdl, edlToHashParam, projectFromHashParam, toEdl, validateEdl } from './edl';
import { fetchOEmbed } from './youtube';
import { parseHash } from './router';
import { debounce, uid } from './lib/util';
import { loadExportSettings, saveExportSettings, type ExportRoute, type ExportSettings } from './lib/export-settings';

const LS_PROJECTS = 'vp:projects:v1';
const LS_LAST = 'vp:last';
const LS_ONBOARD = 'vp:onboard';

export type OverlayPatch = Partial<Omit<TextOverlay, 'id' | 'kind'>> &
  Partial<Omit<ImageOverlay, 'id' | 'kind'>> &
  Partial<Omit<ShapeOverlay, 'id' | 'kind'>>;
export type SegmentPatch = Partial<Omit<Segment, 'id'>>;
export type AudioPatch = Partial<Omit<AudioTrack, 'id'>>;

export interface AppState {
  project: Project;
  selectedSegmentId: string | null;
  selectedOverlayId: string | null;
  edlText: string;
  edlErrors: string[];
  metaStatus: 'idle' | 'loading' | 'ok' | 'error';
  metaError: string | null;
  playerReady: boolean;
  playerError: PlayerErrorInfo | null;
  duration: number;
  qualityLevels: string[];
  playing: boolean;
  outputTime: number;
  pendingStartAt: number | null;
  toast: string | null;
  onboardingDone: boolean;
  hashOmitted: boolean;
  exportOpen: boolean;
  exportSettings: ExportSettings;
  /** última exportação desta sessão (para o relatório copiável) */
  lastExport: { route: ExportRoute; at: number } | null;

  init: () => void;
  loadVideo: (id: string, startAt?: number) => void;
  refreshMeta: (id: string) => void;
  renameProject: (name: string) => void;
  newProject: () => void;
  duplicateProject: () => void;
  deleteProject: (id: string) => void;
  selectSegment: (id: string | null) => void;
  updateSegment: (id: string, patch: SegmentPatch) => void;
  splitSegment: (id: string, atSourceTime: number) => void;
  removeSegment: (id: string) => void;
  moveSegmentTo: (id: string, pos: number) => void;
  reorderSegments: (fromIdx: number, toIdx: number) => void;
  setLoopA: (t: number) => void;
  setLoopB: (t: number) => void;
  clearLoop: () => void;
  selectOverlay: (id: string | null) => void;
  addOverlay: (kind: Overlay['kind']) => void;
  updateOverlay: (id: string, patch: OverlayPatch) => void;
  removeOverlay: (id: string) => void;
  addAudioTrack: (track: Omit<AudioTrack, 'id'>) => void;
  updateAudioTrack: (id: string, patch: AudioPatch) => void;
  removeAudioTrack: (id: string) => void;
  setEdlText: (text: string) => void;
  applyEdlText: (text: string) => boolean;
  importProjectJson: (text: string) => boolean;
  exportProjectJson: () => string;
  dismissOnboarding: () => void;
  showToast: (msg: string) => void;
  openExport: () => void;
  closeExport: () => void;
  updateExportSettings: (patch: Partial<ExportSettings>) => void;
  markExported: (route: ExportRoute) => void;
  setPlayerReady: (ready: boolean) => void;
  setPlayerError: (info: PlayerErrorInfo | null) => void;
  setDuration: (d: number, levels: string[]) => void;
  setPlaying: (playing: boolean) => void;
  setOutputTime: (t: number) => void;
  consumeStartAt: () => number | null;
  ensureInitialSegment: (duration: number) => void;
}

export function emptyProject(): Project {
  return {
    id: uid('p'),
    name: 'Meu remix',
    video: { id: '' },
    segments: [],
    overlays: [],
    audio: [],
    loop: null,
    updatedAt: Date.now(),
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function readProjects(): Record<string, Project> {
  try {
    const raw = localStorage.getItem(LS_PROJECTS);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const out: Record<string, Project> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (isRecord(v) && isRecord(v.video) && typeof v.video.id === 'string') {
        out[k] = v as unknown as Project;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function stripBinaries(project: Project): Project {
  return {
    ...project,
    overlays: project.overlays.map((o) => (o.kind === 'image' ? { ...o, src: '' } : o)),
    audio: project.audio.map((a) => ({ ...a, src: null })),
  };
}

let quotaWarned = false;

function persistProject(project: Project): void {
  const map = readProjects();
  map[project.id] = project;
  try {
    localStorage.setItem(LS_PROJECTS, JSON.stringify(map));
    localStorage.setItem(LS_LAST, project.id);
    quotaWarned = false;
  } catch {
    try {
      const stripped = { ...map, [project.id]: stripBinaries(project) };
      localStorage.setItem(LS_PROJECTS, JSON.stringify(stripped));
      localStorage.setItem(LS_LAST, project.id);
      if (!quotaWarned) {
        quotaWarned = true;
        useStore.getState().showToast('Autosave sem áudio/imagens (espaço do navegador cheio). Exporte o JSON para preservar tudo.');
      }
    } catch {
      useStore.getState().showToast('Não foi possível salvar projetos neste navegador.');
    }
  }
}

const pretty = (v: unknown): string => JSON.stringify(v, null, 2);

let initialized = false;
let metaSeq = 0;

const scheduleAutosave = debounce(() => persistProject(useStore.getState().project), 500);

const scheduleHashSync = debounce(() => {
  const s = useStore.getState();
  const { path } = parseHash();
  if (path !== '/edit' || !s.project.video.id) return;
  const param = edlToHashParam(s.project);
  const params = new URLSearchParams();
  params.set('v', s.project.video.id);
  if (param) params.set('edl', param);
  const newHash = `#/edit?${params.toString()}`;
  if (window.location.hash !== newHash) {
    window.history.replaceState(null, '', newHash);
  }
  const omitted = param === null;
  if (s.hashOmitted !== omitted) useStore.setState({ hashOmitted: omitted });
}, 250);

export const useStore = create<AppState>()((set, get) => {
  /** Aplica uma mudança no projeto + efeitos padrão (autosave, hash, espelho EDL). */
  const mutate = (fn: (p: Project) => Project): void => {
    set((s) => ({ project: { ...fn(s.project), updatedAt: Date.now() } }));
    scheduleAutosave();
    scheduleHashSync();
    set({ edlText: pretty(toEdl(get().project)) });
  };

  return {
    project: emptyProject(),
    selectedSegmentId: null,
    selectedOverlayId: null,
    edlText: '',
    edlErrors: [],
    metaStatus: 'idle',
    metaError: null,
    playerReady: false,
    playerError: null,
    duration: 0,
    qualityLevels: [],
    playing: false,
    outputTime: 0,
    pendingStartAt: null,
    toast: null,
    onboardingDone: false,
    hashOmitted: false,
    exportOpen: false,
    exportSettings: loadExportSettings(),
    lastExport: null,

    init: () => {
      if (initialized) return;
      initialized = true;

      const onboardingDone = localStorage.getItem(LS_ONBOARD) === '1';
      const { params } = parseHash();
      const vParam = params.get('v');
      const edlParam = params.get('edl');

      let project: Project | null = null;
      if (edlParam) project = projectFromHashParam(edlParam);
      if (!project && vParam && /^[A-Za-z0-9_-]{11}$/.test(vParam)) {
        project = { ...emptyProject(), video: { id: vParam, url: `https://www.youtube.com/watch?v=${vParam}` } };
      }
      if (!project) {
        const map = readProjects();
        const lastId = localStorage.getItem(LS_LAST);
        project = (lastId && map[lastId]) || Object.values(map)[0] || emptyProject();
      }

      set({
        project,
        onboardingDone,
        edlText: pretty(toEdl(project)),
        selectedSegmentId: project.segments[0]?.id ?? null,
      });

      if (project.video.id) get().refreshMeta(project.video.id);

      useStore.subscribe((state, prev) => {
        if (state.project !== prev.project) {
          scheduleAutosave();
          scheduleHashSync();
        }
      });

      window.addEventListener('beforeunload', () => persistProject(useStore.getState().project));
    },

    loadVideo: (id, startAt) => {
      const s = get();
      if (s.project.video.id === id) {
        set({ pendingStartAt: startAt ?? s.pendingStartAt });
        if (s.metaStatus !== 'ok') get().refreshMeta(id);
        return;
      }
      mutate((p) => ({
        ...p,
        video: { id, url: `https://www.youtube.com/watch?v=${id}` },
        segments: [],
        overlays: [],
        loop: null,
      }));
      set({
        pendingStartAt: startAt ?? null,
        selectedSegmentId: null,
        selectedOverlayId: null,
        duration: 0,
        qualityLevels: [],
        playerReady: false,
        playerError: null,
        playing: false,
        outputTime: 0,
      });
      get().refreshMeta(id);
    },

    refreshMeta: (id) => {
      const seq = ++metaSeq;
      set({ metaStatus: 'loading', metaError: null });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      fetchOEmbed(id, controller.signal)
        .then((meta) => {
          clearTimeout(timer);
          if (seq !== metaSeq) return; // resposta obsoleta: vídeo mudou
          set((s) => ({
            metaStatus: 'ok',
            project: {
              ...s.project,
              video: {
                ...s.project.video,
                title: meta.title ?? s.project.video.title,
                channel: meta.channel ?? s.project.video.channel,
                thumb: meta.thumb ?? s.project.video.thumb,
              },
            },
          }));
        })
        .catch((err: unknown) => {
          clearTimeout(timer);
          if (seq !== metaSeq) return;
          const message = err instanceof Error ? err.message : 'Falha ao carregar metadados.';
          set({ metaStatus: 'error', metaError: message });
        });
    },

    renameProject: (name) => mutate((p) => ({ ...p, name: name.slice(0, 120) })),

    newProject: () => {
      const p = emptyProject();
      set({
        project: p,
        selectedSegmentId: null,
        selectedOverlayId: null,
        edlText: pretty(toEdl(p)),
        duration: 0,
        qualityLevels: [],
        playerReady: false,
        playerError: null,
        playing: false,
        outputTime: 0,
      });
      scheduleAutosave();
      scheduleHashSync();
    },

    duplicateProject: () => {
      const src = get().project;
      const copy: Project = {
        ...structuredClone(src),
        id: uid('p'),
        name: `${src.name} (cópia)`.slice(0, 120),
        updatedAt: Date.now(),
      };
      set({ project: copy, edlText: pretty(toEdl(copy)) });
      scheduleAutosave();
      scheduleHashSync();
      get().showToast('Projeto duplicado.');
    },

    deleteProject: (id) => {
      const map = readProjects();
      delete map[id];
      try {
        localStorage.setItem(LS_PROJECTS, JSON.stringify(map));
      } catch {
        // ignora: nada a excluir se não salva
      }
      const remaining = Object.values(map);
      if (get().project.id === id) {
        const next = remaining[0] ?? emptyProject();
        set({
          project: next,
          selectedSegmentId: next.segments[0]?.id ?? null,
          selectedOverlayId: null,
          edlText: pretty(toEdl(next)),
          duration: 0,
          qualityLevels: [],
          playerReady: false,
          playerError: null,
          playing: false,
          outputTime: 0,
        });
      }
      if (localStorage.getItem(LS_LAST) === id) {
        if (remaining[0]) localStorage.setItem(LS_LAST, remaining[0].id);
        else localStorage.removeItem(LS_LAST);
      }
    },

    selectSegment: (id) => set({ selectedSegmentId: id }),

    updateSegment: (id, patch) =>
      mutate((p) => ({
        ...p,
        segments: p.segments.map((s) => (s.id === id ? { ...s, ...patch } : s)),
      })),

    splitSegment: (id, atSourceTime) => {
      const s = get();
      const seg = s.project.segments.find((x) => x.id === id);
      if (!seg) return;
      // snap: se o corte está a menos de 0.25s de uma borda, usa a borda
      let cut = atSourceTime;
      if (Math.abs(cut - seg.start) < 0.25) cut = seg.start;
      if (Math.abs(cut - seg.end) < 0.25) cut = seg.end;
      if (!(cut > seg.start + 0.05 && cut < seg.end - 0.05)) {
        get().showToast('Nada para dividir aqui: o corte precisa estar entre as bordas do segmento.');
        return;
      }
      const first: Segment = { ...seg, end: cut };
      const second: Segment = { ...seg, id: uid('s'), start: cut };
      mutate((p) => {
        const idx = p.segments.findIndex((x) => x.id === id);
        const segments = [...p.segments];
        segments.splice(idx, 1, first, second);
        return { ...p, segments };
      });
      set({ selectedSegmentId: second.id });
    },

    removeSegment: (id) => {
      const s = get();
      const idx = s.project.segments.findIndex((x) => x.id === id);
      if (idx < 0) return;
      mutate((p) => ({ ...p, segments: p.segments.filter((x) => x.id !== id) }));
      const remaining = get().project.segments;
      set({ selectedSegmentId: remaining[Math.min(idx, remaining.length - 1)]?.id ?? null });
    },

    moveSegmentTo: (id, pos) => {
      const s = get();
      const n = s.project.segments.length;
      const from = s.project.segments.findIndex((x) => x.id === id);
      if (from < 0) return;
      const to = Math.min(Math.max(pos, 1), n) - 1;
      if (to === from) return;
      get().reorderSegments(from, to);
    },

    reorderSegments: (fromIdx, toIdx) =>
      mutate((p) => {
        if (fromIdx < 0 || fromIdx >= p.segments.length || toIdx < 0 || toIdx >= p.segments.length) return p;
        const segments = [...p.segments];
        const [moved] = segments.splice(fromIdx, 1);
        segments.splice(toIdx, 0, moved);
        return { ...p, segments };
      }),

    setLoopA: (t) =>
      mutate((p) => {
        const b = p.loop && p.loop.b > t ? p.loop.b : t + 5;
        return { ...p, loop: { a: t, b } };
      }),

    setLoopB: (t) =>
      mutate((p) => {
        const a = p.loop && p.loop.a < t ? p.loop.a : Math.max(0, t - 5);
        return { ...p, loop: { a, b: t } };
      }),

    clearLoop: () => mutate((p) => ({ ...p, loop: null })),

    selectOverlay: (id) => set({ selectedOverlayId: id }),

    addOverlay: (kind) => {
      const base = { id: uid('o'), x: 0.5, y: 0.5, opacity: 1, enter: 0, exit: null };
      let overlay: Overlay;
      if (kind === 'text') {
        overlay = { ...base, kind, text: 'Novo texto', w: 0.8, color: '#ffffff', fontSize: 48, font: 'system-ui', align: 'center' };
      } else if (kind === 'image') {
        overlay = { ...base, kind, src: '', w: 0.3, h: 0.2 };
      } else {
        overlay = { ...base, kind, shape: 'rect', color: '#d6ff62', w: 0.5, h: 0.12 };
      }
      mutate((p) => ({ ...p, overlays: [...p.overlays, overlay] }));
      set({ selectedOverlayId: overlay.id });
    },

    updateOverlay: (id, patch) =>
      mutate((p) => ({
        ...p,
        overlays: p.overlays.map((o) => (o.id === id ? ({ ...o, ...patch } as Overlay) : o)),
      })),

    removeOverlay: (id) => {
      mutate((p) => ({ ...p, overlays: p.overlays.filter((o) => o.id !== id) }));
      if (get().selectedOverlayId === id) set({ selectedOverlayId: null });
    },

    addAudioTrack: (track) => {
      const t: AudioTrack = { ...track, id: uid('a') };
      mutate((p) => ({ ...p, audio: [...p.audio, t] }));
    },

    updateAudioTrack: (id, patch) =>
      mutate((p) => ({
        ...p,
        audio: p.audio.map((a) => (a.id === id ? { ...a, ...patch } : a)),
      })),

    removeAudioTrack: (id) => {
      mutate((p) => ({ ...p, audio: p.audio.filter((a) => a.id !== id) }));
    },

    setEdlText: (text) => set({ edlText: text }),

    applyEdlText: (text) => {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch (e) {
        set({ edlErrors: [`JSON inválido: ${e instanceof Error ? e.message : String(e)}`] });
        return false;
      }
      const res = validateEdl(raw);
      if (!res.ok) {
        set({ edlErrors: res.errors });
        return false;
      }
      const prevVideoId = get().project.video.id;
      const project = applyEdl(res.edl, get().project);
      set({
        project,
        edlErrors: [],
        edlText: pretty(toEdl(project)),
        selectedSegmentId: project.segments[0]?.id ?? null,
        selectedOverlayId: null,
      });
      scheduleAutosave();
      scheduleHashSync();
      if (project.video.id !== prevVideoId) {
        set({
          duration: 0,
          qualityLevels: [],
          playerReady: false,
          playerError: null,
          playing: false,
          outputTime: 0,
          pendingStartAt: null,
        });
        get().refreshMeta(project.video.id);
      }
      get().showToast('EDL aplicado.');
      return true;
    },

    importProjectJson: (text) => {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        get().showToast('Arquivo não é um JSON válido.');
        return false;
      }
      const res = validateEdl(raw);
      if (!res.ok) {
        get().showToast('JSON importado não segue o schema EDL v1.');
        set({ edlErrors: res.errors });
        return false;
      }
      const project = applyEdl(res.edl);
      set({
        project,
        edlErrors: [],
        edlText: pretty(toEdl(project)),
        selectedSegmentId: project.segments[0]?.id ?? null,
        selectedOverlayId: null,
        duration: 0,
        qualityLevels: [],
        playerReady: false,
        playerError: null,
        playing: false,
        outputTime: 0,
      });
      scheduleAutosave();
      scheduleHashSync();
      if (project.video.id) get().refreshMeta(project.video.id);
      get().showToast('Projeto importado.');
      return true;
    },

    exportProjectJson: () => pretty(toEdl(get().project)),

    dismissOnboarding: () => {
      set({ onboardingDone: true });
      try {
        localStorage.setItem(LS_ONBOARD, '1');
      } catch {
        // não bloqueia
      }
    },

    showToast: (msg) => {
      set({ toast: msg });
      setTimeout(() => {
        if (get().toast === msg) set({ toast: null });
      }, 4000);
    },

    openExport: () => set({ exportOpen: true }),
    closeExport: () => set({ exportOpen: false }),

    updateExportSettings: (patch) => {
      const next = { ...get().exportSettings, ...patch };
      set({ exportSettings: next });
      saveExportSettings(next);
    },

    markExported: (route) => set({ lastExport: { route, at: Date.now() } }),

    setPlayerReady: (ready) => set({ playerReady: ready }),
    setPlayerError: (info) => set({ playerError: info }),
    setDuration: (d, levels) => set({ duration: d, qualityLevels: levels }),
    setPlaying: (playing) => set({ playing }),
    setOutputTime: (t) => set({ outputTime: t }),

    consumeStartAt: () => {
      const t = get().pendingStartAt;
      if (t !== null) set({ pendingStartAt: null });
      return t;
    },

    ensureInitialSegment: (duration) => {
      const s = get();
      if (!duration || duration <= 0) return;
      if (s.project.segments.length > 0) return;
      const seg: Segment = { id: uid('s'), start: 0, end: duration, speed: 1, muted: false, fadeIn: 0, fadeOut: 0 };
      set({
        project: { ...s.project, segments: [seg], updatedAt: Date.now() },
        selectedSegmentId: seg.id,
        edlText: pretty(toEdl({ ...s.project, segments: [seg] })),
      });
      scheduleAutosave();
      scheduleHashSync();
    },
  };
});