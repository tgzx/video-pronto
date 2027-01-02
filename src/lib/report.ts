/** Construtores dos textos copiáveis pelo agente (EDL, créditos, link, relatório). */
import type { Project, PlayerErrorInfo } from '../types';
import { edlToHashParam } from '../edl';
import { buildTimeline } from './timeline';
import { estimateResolution } from '../youtube';
import { fmtTime } from './util';

export interface ReportContext {
  project: Project;
  duration: number;
  qualityLevels: string[];
  playerError: PlayerErrorInfo | null;
  hashOmitted: boolean;
  /** rótulo da rota de exportação usada (quando houve exportação na sessão) */
  exportRoute?: string | null;
}

export function buildCredits(ctx: ReportContext): string {
  const { project } = ctx;
  const lines = [
    `Remix: ${project.name}`,
    `Vídeo original: ${project.video.title ?? project.video.id}`,
  ];
  if (project.video.channel) lines.push(`Canal: ${project.video.channel}`);
  lines.push(`Link original: https://www.youtube.com/watch?v=${project.video.id}`);
  const { total } = buildTimeline(project.segments);
  lines.push(`Duração do remix: ${fmtTime(total)}`);
  lines.push('Montado no Vídeo Pronto (editor estático de remix do YouTube).');
  return lines.join('\n');
}

/** Texto do arquivo de créditos (.txt) baixado junto com o vídeo exportado. */
export function buildCreditsFile(ctx: ReportContext, routeLabel: string): string {
  const lines = [
    buildCredits(ctx),
    '',
    `Editado por: Vídeo Pronto — ${window.location.origin}${window.location.pathname}`,
    `Data da exportação: ${new Date().toLocaleDateString('pt-BR')}`,
    `Rota de exportação: ${routeLabel}`,
    '',
    'Aviso: a distribuição do remix está sujeita às políticas de direitos autorais do YouTube e do vídeo original (Content ID).',
  ];
  return lines.join('\n');
}

export function buildShareLink(ctx: ReportContext): string {
  const { project, hashOmitted } = ctx;
  if (!project.video.id) return '';
  const base = `${window.location.origin}${window.location.pathname}`;
  if (hashOmitted) {
    return `${base}#/edit?v=${project.video.id} (AVISO: EDL muito grande para caber no link — use Copiar EDL ou Exportar JSON)`;
  }
  const param = edlToHashParam(project);
  return param ? `${base}#/edit?v=${project.video.id}&edl=${param}` : `${base}#/edit?v=${project.video.id}`;
}

export function buildReport(ctx: ReportContext): string {
  const { project, duration, qualityLevels, playerError, hashOmitted } = ctx;
  const { items, total } = buildTimeline(project.segments);
  const warnings: string[] = [];

  if (!project.video.id) warnings.push('Nenhum vídeo carregado ainda.');
  if (playerError) warnings.push(`Player: ${playerError.message}`);
  if (hashOmitted) warnings.push('EDL não coube no link compartilhado — use "Copiar EDL" ou "Exportar JSON".');
  const missingAudio = project.audio.filter((a) => a.src === null);
  if (missingAudio.length > 0) {
    warnings.push(`Trilha(s) sem áudio no autosave: ${missingAudio.map((a) => a.name).join(', ')}. Exporte o JSON para preservar.`);
  }
  const emptyImage = project.overlays.filter((o) => o.kind === 'image' && !o.src);
  if (emptyImage.length > 0) {
    warnings.push(`${emptyImage.length} overlay(s) de imagem sem src (defina no JSON ou faça upload).`);
  }
  if (items.length === 0) warnings.push('Remix sem segmentos — adicione cortes ou cole um EDL.');
  if (project.loop && (project.loop.a < 0 || project.loop.b > total)) {
    warnings.push('Loop fora dos limites do remix.');
  }

  const lines = [
    `Projeto: ${project.name}`,
    `Vídeo: ${project.video.id}${project.video.title ? ` — ${project.video.title}` : ''}`,
    `Duração total do remix: ${fmtTime(total)} (${items.length} segmento${items.length === 1 ? '' : 's'})`,
    `Duração do vídeo fonte: ${fmtTime(duration)}`,
    `Resolução estimada: ${estimateResolution(qualityLevels)}`,
    `Overlays: ${project.overlays.length} | Trilhas de áudio: ${project.audio.length}`,
    project.loop ? `Loop: ${fmtTime(project.loop.a)} → ${fmtTime(project.loop.b)}` : 'Loop: desligado',
    ...(ctx.exportRoute ? [`Rota de exportação: ${ctx.exportRoute}`] : []),
    `Avisos: ${warnings.length === 0 ? 'nenhum' : ''}`,
    ...warnings.map((w) => `- ${w}`),
    '',
    `Gerado por Vídeo Pronto — ${window.location.origin}${window.location.pathname}#/`,
  ];
  return lines.join('\n');
}