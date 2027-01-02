(() => {
  const fileInput = document.querySelector('#remix-file');
  const stage = document.querySelector('#remix-stage');
  const canvas = document.querySelector('#remix-canvas');
  const video = document.querySelector('#remix-source');
  const empty = document.querySelector('#remix-empty');
  const fileName = document.querySelector('#remix-file-name');
  const startField = document.querySelector('#remix-start');
  const endField = document.querySelector('#remix-end');
  const captionField = document.querySelector('#remix-caption');
  const exportButton = document.querySelector('#remix-export');
  const playButton = document.querySelector('#remix-play');
  const status = document.querySelector('#remix-status');
  const ctx = canvas.getContext('2d');
  let sourceUrl = '';
  let drawFrame = 0;
  let recorder = null;
  let recordedChunks = [];
  let activeStream = null;
  let exporting = false;

  function tell(message, kind) {
    status.textContent = message;
    status.className = 'status ' + (kind || '');
  }

  function draw() {
    const width = canvas.width;
    const height = canvas.height;
    ctx.fillStyle = '#08090b';
    ctx.fillRect(0, 0, width, height);
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth) {
      const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
      const drawWidth = video.videoWidth * scale;
      const drawHeight = video.videoHeight * scale;
      ctx.drawImage(video, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
      const shade = ctx.createLinearGradient(0, 0, 0, height);
      shade.addColorStop(0, 'rgba(0,0,0,.32)');
      shade.addColorStop(.22, 'rgba(0,0,0,0)');
      shade.addColorStop(.72, 'rgba(0,0,0,0)');
      shade.addColorStop(1, 'rgba(0,0,0,.4)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, width, height);
      paintCaption();
    } else {
      ctx.fillStyle = '#d6ff62';
      ctx.font = '700 56px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('SEU REMIX', width / 2, height / 2);
    }

  }

  function paintCaption() {
    const text = captionField.value.trim();
    if (!text) return;
    const maxWidth = canvas.width - 116;
    const fontSize = 74;
    ctx.font = '800 ' + fontSize + 'px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const words = text.split(/\s+/);
    const lines = [];
    let line = '';
    for (const word of words) {
      const trial = line ? line + ' ' + word : word;
      if (line && ctx.measureText(trial).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = trial;
      }
    }
    if (line) lines.push(line);
    const y = 150;
    lines.slice(0, 3).forEach((item, index) => {
      ctx.lineWidth = 15;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,.82)';
      ctx.strokeText(item, canvas.width / 2, y + index * 88, maxWidth);
      ctx.fillStyle = '#fff';
      ctx.fillText(item, canvas.width / 2, y + index * 88, maxWidth);
    });
  }

  function animate() { draw(); drawFrame = requestAnimationFrame(animate); }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      tell('Escolha um arquivo de vídeo.', 'error');
      fileInput.value = '';
      return;
    }
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    sourceUrl = URL.createObjectURL(file);
    video.src = sourceUrl;
    video.load();
    fileName.textContent = file.name;
    empty.hidden = true;
    stage.classList.add('loaded');
    tell('Carregando vídeo…');
  });

  video.addEventListener('loadedmetadata', () => {
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    startField.max = Math.max(0, duration).toFixed(1);
    endField.max = Math.max(0, duration).toFixed(1);
    startField.value = '0';
    endField.value = Math.min(60, duration).toFixed(1);
    startField.disabled = false;
    endField.disabled = false;
    if (!drawFrame) drawFrame = requestAnimationFrame(animate);
    draw();
    tell('Vídeo pronto para editar.', 'ok');
    playButton.disabled = false;
    exportButton.disabled = false;
  });

  video.addEventListener('timeupdate', () => {
    draw();
    if (exporting && video.currentTime >= Number(endField.value)) {
      video.pause();
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    }
  });

  video.addEventListener('ended', () => {
    if (exporting && recorder && recorder.state !== 'inactive') recorder.stop();
  });

  captionField.addEventListener('input', draw);
  startField.addEventListener('change', () => {
    const value = Math.max(0, Math.min(Number(startField.max) || 0, Number(startField.value) || 0));
    startField.value = value.toFixed(1);
    if (!exporting) video.currentTime = value;
  });
  endField.addEventListener('change', () => {
    const value = Math.max(0, Math.min(Number(endField.max) || 0, Number(endField.value) || 0));
    endField.value = value.toFixed(1);
  });

  playButton.addEventListener('click', async () => {
    if (!video.src) return;
    if (video.paused) {
      if (video.currentTime < Number(startField.value) || video.currentTime >= Number(endField.value)) {
        video.currentTime = Number(startField.value);
      }
      try {
        await video.play();
        playButton.textContent = 'Pausar prévia';
      } catch {
        tell('Não foi possível reproduzir este arquivo.', 'error');
      }
    } else {
      video.pause();
      playButton.textContent = 'Reproduzir prévia';
    }
  });
  video.addEventListener('pause', () => {
    if (!exporting) playButton.textContent = 'Reproduzir prévia';
  });
  video.addEventListener('play', () => {
    if (!exporting) playButton.textContent = 'Pausar prévia';
  });

  exportButton.addEventListener('click', async () => {
    if (!video.src || exporting) return;
    const from = Number(startField.value);
    const to = Number(endField.value);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || to > video.duration) {
      tell('Ajuste o início e o fim do trecho.', 'error');
      return;
    }
    if (!window.MediaRecorder || !canvas.captureStream || !(video.captureStream || video.mozCaptureStream)) {
      tell('A gravação deste remix precisa de um navegador atualizado.', 'error');
      return;
    }
    const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      .find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      tell('Este navegador não oferece exportação de vídeo compatível.', 'error');
      return;
    }

    try {
      video.pause();
      if (Math.abs(video.currentTime - from) > .08) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Não foi possível posicionar o vídeo.')), 8000);
          video.addEventListener('seeked', () => { clearTimeout(timer); resolve(); }, {once: true});
          video.currentTime = from;
        });
      }
      const pictureStream = canvas.captureStream(30);
      const sourceStream = video.captureStream ? video.captureStream() : video.mozCaptureStream();
      activeStream = new MediaStream([
        ...pictureStream.getVideoTracks(),
        ...sourceStream.getAudioTracks()
      ]);
      recordedChunks = [];
      recorder = new MediaRecorder(activeStream, {mimeType, videoBitsPerSecond: 8000000});
      recorder.addEventListener('dataavailable', event => {
        if (event.data && event.data.size) recordedChunks.push(event.data);
      });
      recorder.addEventListener('stop', () => {
        exporting = false;
        activeStream.getTracks().forEach(track => track.stop());
        activeStream = null;
        if (!recordedChunks.length) {
          tell('Não foi possível criar o arquivo.', 'error');
          exportButton.disabled = false;
          exportButton.textContent = 'Exportar remix';
          return;
        }
        const blob = new Blob(recordedChunks, {type: mimeType});
        const outputUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = outputUrl;
        anchor.download = 'meu-remix.webm';
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(outputUrl), 60000);
        tell('Remix exportado.', 'ok');
        exportButton.disabled = false;
        exportButton.textContent = 'Exportar remix';
        playButton.textContent = 'Reproduzir prévia';
      });
      exporting = true;
      exportButton.disabled = true;
      exportButton.textContent = 'Gravando trecho…';
      tell('Gerando o vídeo com áudio…');
      recorder.start(250);
      await video.play();
    } catch (error) {
      exporting = false;
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      if (activeStream) activeStream.getTracks().forEach(track => track.stop());
      activeStream = null;
      exportButton.disabled = false;
      exportButton.textContent = 'Exportar remix';
      tell(error.message || 'Não foi possível gerar o remix.', 'error');
    }
  });

  window.addEventListener('beforeunload', () => {
    if (drawFrame) cancelAnimationFrame(drawFrame);
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    if (activeStream) activeStream.getTracks().forEach(track => track.stop());
  });
})();