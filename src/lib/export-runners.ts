/** Tipos e registro dos renderizadores de exportação (Rota A cobalt/captura, Rota B ponte). */
import type { Project } from '../types';
import type { ExportFps, ExportResolution, ExportRoute, ExportSettings } from './export-settings';

export interface ExportRunnerContext {
  settings: ExportSettings;
  project: Project;
  resolution: ExportResolution;
  fps: ExportFps;
  /** nome base do arquivo (sem extensão) */
  baseName: string;
  /** reporta etapa atual + progresso opcional (0–1, null = indeterminado) */
  onStage: (stage: string, ratio: number | null) => void;
  signal: AbortSignal;
}

export interface ExportResult {
  blob: Blob;
  ext: 'mp4' | 'webm';
  fileName: string;
}

export type ExportRunner = (ctx: ExportRunnerContext) => Promise<ExportResult>;

const runners = new Map<ExportRoute, ExportRunner>();

export function registerExportRunner(route: ExportRoute, runner: ExportRunner): void {
  runners.set(route, runner);
}

export function getExportRunner(route: ExportRoute): ExportRunner | undefined {
  return runners.get(route);
}