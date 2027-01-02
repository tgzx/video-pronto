/**
 * Rota A — captura de tela: grava a reprodução do remix via getDisplayMedia + MediaRecorder.
 * Sem instalação; saída em WebM (conversão opcional para MP4 via ffmpeg.wasm na etapa seguinte).
 */
import { useStore } from '../store';
import { enginePause, enginePlay } from '../engine';
import { buildTimeline } from './timeline';
import { registerExportRunner, type ExportResult, type ExportRunner } from './export-runners';

const END_EPS = 0.2;

function pickMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return undefined;
}

const captureRunner: ExportRunner = async (ctx) => {
  const { project, baseName, onStage, signal } = ctx;
  const s = useStore.getState();
  if (!s.playerReady) throw new Error('O player ainda não está pronto. Aguarde o vídeo carregar e tente novamente.');
  if (project.segments.length === 0) throw new Error('O remix não tem segmentos. Adicione cortes antes de exportar.');

  onStage('Escolha a aba desta página no seletor do navegador…', null);
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'browser' },
      audio: true,
      // Chrome-only; ignorado com segurança em outros navegadores
      preferCurrentTab: true,
    } as DisplayMediaStreamOptions);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotAllowedError') {
      throw new Error('Captura de tela cancelada ou não permitida. Selecione a aba do editor no seletor.');
    }
    throw new Error('Não foi possível iniciar a captura de tela neste navegador.');
  }

  const videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('Nenhuma faixa de vídeo foi capturada.');
  }
  const hasAudio = stream.getAudioTracks().length > 0;

  const total = buildTimeline(project.segments).total;
  const looped = project.loop !== null;

  const mime = pickMime();
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e: BlobEvent) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  let stoppedByUser = false;
  videoTrack.onended = () => {
    stoppedByUser = true;
  };

  let pollTimer = 0;
  let safetyTimer = 0;

  const cleanup = (): void => {
    if (pollTimer) window.clearInterval(pollTimer);
    if (safetyTimer) window.clearTimeout(safetyTimer);
    videoTrack.onended = null;
    stream.getTracks().forEach((t) => t.stop());
  };

  const abortHandler = (): void => {
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {
      // já inativo
    }
    cleanup();
  };
  signal.addEventListener('abort', abortHandler, { once: true });

  const finish = (error?: Error): void => {
    signal.removeEventListener('abort', abortHandler);
    cleanup();
    enginePause();
    if (error) {
      reject(error);
      return;
    }
    const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
    if (blob.size === 0) {
      reject(new Error('A gravação não capturou nenhum vídeo.'));
      return;
    }
    const notes: string[] = [];
    if (!hasAudio) notes.push('sem áudio');
    if (stoppedByUser) notes.push('encerrada antes do fim pelo usuário');
    if (notes.length > 0) useStore.getState().showToast(`Gravação concluída (${notes.join(', ')}).`);
    resolve({ blob, ext: 'webm', fileName: `${baseName}.webm` });
  };

  let reject: (e: Error) => void = () => undefined;
  let resolve: (r: ExportResult) => void = () => undefined;

  const promise = new Promise<ExportResult>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  recorder.onstop = () => finish();
  recorder.onerror = () => finish(new Error('Falha durante a gravação.'));

  // grava primeiro, depois inicia a reprodução do início
  onStage(hasAudio ? 'Gravando a reprodução do remix…' : 'Gravando (sem áudio na captura)…', null);
  recorder.start(1000);
  useStore.getState().setOutputTime(0);
  enginePlay();

  if (looped) {
    onStage('Loop ativo: a gravação continua até você parar de compartilhar ou cancelar.', null);
  }

  pollTimer = window.setInterval(() => {
    if (stoppedByUser) {
      if (recorder.state !== 'inactive') recorder.stop();
      return;
    }
    const st = useStore.getState();
    if (!looped && !st.playing && st.outputTime >= total - END_EPS) {
      if (recorder.state !== 'inactive') recorder.stop();
    }
  }, 250);

  // salvaguarda contra loop de fim não detectado
  if (!looped) {
    safetyTimer = window.setTimeout(() => {
      if (recorder.state !== 'inactive') recorder.stop();
    }, Math.ceil((total + 90) * 1000));
  }

  return promise;
};

registerExportRunner('capture', captureRunner);