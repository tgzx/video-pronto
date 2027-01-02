import { EDL_EXAMPLE } from '../edl';
import { copyText } from '../lib/clipboard';
import { useStore } from '../store';

const SHORTCUTS: Array<[string, string]> = [
  ['Espaço', 'Reproduzir / pausar'],
  ['J / K / L', 'Voltar 5s / pausar / reproduzir'],
  ['← / →', 'Pular 5s (Shift: 1s)'],
  ['M', 'Mudo no segmento selecionado'],
  ['S', 'Dividir segmento no playhead'],
  ['A / B', 'Marcar início / fim do loop'],
  ['F', 'Tela cheia no player'],
  ['Delete', 'Excluir segmento selecionado'],
];

const TESTIDS: Array<[string, string]> = [
  ['input-url / btn-load', 'Home: colar link e abrir editor'],
  ['player-host', 'Iframe oficial do YouTube'],
  ['btn-play', 'Play/pause do preview'],
  ['seg-<id>', 'Bloco de segmento no timeline (clicar seleciona, arrastar reordena)'],
  ['btn-split / btn-delete-seg', 'Dividir / excluir segmento'],
  ['input-move-pos / btn-move-seg', 'Reordenar por comando (posição numérica)'],
  ['btn-zoom-in / btn-zoom-out / btn-zoom-fit', 'Zoom do timeline'],
  ['btn-loop-a / btn-loop-b / btn-loop-clear', 'Loop A/B'],
  ['edl-textarea', 'EDL JSON editável'],
  ['btn-apply-edl', 'Aplicar EDL (valida campo a campo)'],
  ['edl-errors', 'Lista de erros de validação do EDL'],
  ['btn-copy-edl / btn-copy-credits / btn-copy-link / btn-copy-report', 'Copiar EDL / créditos / link / relatório'],
  ['btn-export-json / btn-import-json', 'Exportar / importar projeto (.json)'],
  ['tab-edl / tab-overlays / tab-audio', 'Abas do painel lateral'],
  ['btn-add-text / btn-add-image / btn-add-shape', 'Adicionar overlay'],
  ['overlay-item-<id> / overlay-<id>', 'Item da lista / elemento arrastável do overlay'],
  ['audio-file / btn-add-audio', 'Upload de trilha MP3/WAV'],
  ['audio-volume-<id> / audio-ducking-<id>', 'Volume e ducking da trilha'],
  ['input-rename / btn-projects-menu', 'Renomear projeto / menu de projetos'],
  ['btn-new-project / btn-duplicate / btn-delete-project', 'Novo / duplicar / excluir projeto'],
];

/** Página #/agent: documentação viva para agentes operarem o editor por texto. */
export default function AgentPage() {
  const showToast = useStore((s) => s.showToast);

  return (
    <div className="mx-auto max-w-4xl px-4 py-10" data-testid="agent-page">
      <a href="#/" className="text-sm text-lime underline-offset-2 hover:underline">← Voltar ao início</a>
      <h1 className="mt-3 text-3xl font-bold tracking-tight">Operando o editor por agente de IA</h1>
      <p className="mt-2 max-w-2xl text-muted">
        O editor é 100% estático: tudo acontece no navegador. Um agente (humano ou IA) opera o remix escrevendo
        EDL JSON, clicando nos elementos com <code>data-testid</code> abaixo ou compartilhando o link com EDL na URL.
        Não há login, banco de dados nem upload para servidores.
      </p>

      <h2 className="mt-8 text-xl font-semibold">Passos</h2>
      <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">
        <li>Abra o editor e cole o link do YouTube em <code>input-url</code> (ou acesse <code>#/edit?v=&lt;ID&gt;</code>).</li>
        <li>Abra a aba <strong>EDL</strong> (<code>tab-edl</code>): o JSON atual do projeto aparece em <code>edl-textarea</code>.</li>
        <li>Edite o JSON (segmentos, overlays, áudio, loop) e clique em <strong>Aplicar EDL</strong> (<code>btn-apply-edl</code>).</li>
        <li>Se houver erro, a lista <code>edl-errors</code> aponta o campo exato (ex.: <code>segments[1].speed: deve estar entre 0.5 e 2</code>). Corrija e aplique de novo.</li>
        <li>Para reproduzir o remix, use <code>btn-play</code> ou a tecla Espaço; o preview segue a ordem dos segmentos com velocidade, mudo e fades.</li>
        <li>Para compartilhar, use <strong>Copiar link</strong> (<code>btn-copy-link</code>): o EDL viaja embutido na URL (<code>#/edit?v=…&amp;edl=…</code>). Quem abrir o link vê o mesmo remix.</li>
      </ol>

      <h2 className="mt-8 text-xl font-semibold">Schema EDL v1</h2>
      <div className="mt-3 overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-left text-xs">
          <thead className="bg-panel-2 text-muted">
            <tr>
              <th className="px-3 py-2 font-semibold">Campo</th>
              <th className="px-3 py-2 font-semibold">Tipo</th>
              <th className="px-3 py-2 font-semibold">Regras</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            <tr><td className="px-3 py-1.5 font-mono">version</td><td className="px-3 py-1.5">número</td><td className="px-3 py-1.5">opcional; 1</td></tr>
            <tr><td className="px-3 py-1.5 font-mono">project.name</td><td className="px-3 py-1.5">string</td><td className="px-3 py-1.5">opcional; ≤ 120 caracteres</td></tr>
            <tr><td className="px-3 py-1.5 font-mono">video.id</td><td className="px-3 py-1.5">string</td><td className="px-3 py-1.5"><strong>obrigatório</strong>; ID de 11 caracteres</td></tr>
            <tr><td className="px-3 py-1.5 font-mono">segments[]</td><td className="px-3 py-1.5">array</td><td className="px-3 py-1.5">cada item: <code>start</code>, <code>end</code> (segundos de fonte, end &gt; start), <code>speed</code> 0.5–2, <code>muted</code>, <code>fadeIn</code>/<code>fadeOut</code> ≥ 0 (segundos de saída), <code>id</code> opcional</td></tr>
            <tr><td className="px-3 py-1.5 font-mono">overlays[]</td><td className="px-3 py-1.5">array</td><td className="px-3 py-1.5"><code>kind</code>: text | image | shape; <code>x</code>/<code>y</code> centro 0–1; <code>enter</code>/<code>exit</code> em tempo de saída (exit null = até o fim); text: <code>text</code>, <code>w</code>, <code>color</code> hex, <code>fontSize</code> 8–400, <code>font</code>, <code>align</code>; image: <code>src</code> (dataURL ou https); shape: <code>shape</code> rect|circle, <code>color</code>, <code>w</code>, <code>h</code></td></tr>
            <tr><td className="px-3 py-1.5 font-mono">audio[]</td><td className="px-3 py-1.5">array</td><td className="px-3 py-1.5"><code>name</code>, <code>volume</code> 0–1, <code>ducking</code>, <code>enter</code>/<code>exit</code>, <code>offset</code>, <code>src</code> (dataURL|null), <code>peaks</code> 0–1</td></tr>
            <tr><td className="px-3 py-1.5 font-mono">loop</td><td className="px-3 py-1.5">objeto|null</td><td className="px-3 py-1.5"><code>{'{'}</code> a, b <code>{'}'}</code> com a ≥ 0 e b &gt; a, ou null</td></tr>
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex items-center justify-between">
        <h2 className="text-xl font-semibold">Exemplo completo</h2>
        <button
          type="button"
          data-testid="btn-copy-example"
          onClick={async () => {
            const ok = await copyText(EDL_EXAMPLE);
            showToast(ok ? 'Exemplo copiado.' : 'Não foi possível copiar.');
          }}
          className="rounded-lg border border-line px-3 py-1.5 text-xs hover:border-lime"
        >
          Copiar exemplo
        </button>
      </div>
      <pre
        data-testid="edl-example"
        className="mt-2 max-h-96 overflow-auto scrollbar-thin rounded-xl border border-line bg-panel p-3 font-mono text-xs leading-relaxed"
      >
        {EDL_EXAMPLE}
      </pre>

      <h2 className="mt-8 text-xl font-semibold">Elementos com data-testid</h2>
      <div className="mt-3 overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-left text-xs">
          <thead className="bg-panel-2 text-muted">
            <tr>
              <th className="px-3 py-2 font-semibold">Testid</th>
              <th className="px-3 py-2 font-semibold">Função</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {TESTIDS.map(([id, fn]) => (
              <tr key={id}>
                <td className="px-3 py-1.5 font-mono text-lime">{id}</td>
                <td className="px-3 py-1.5">{fn}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="mt-8 text-xl font-semibold">Atalhos de teclado</h2>
      <ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
        {SHORTCUTS.map(([key, desc]) => (
          <li key={key} className="flex gap-2">
            <kbd className="rounded border border-line bg-panel-2 px-1.5 py-0.5 font-mono text-xs">{key}</kbd>
            <span className="text-muted">{desc}</span>
          </li>
        ))}
      </ul>

      <h2 className="mt-8 text-xl font-semibold">Limites e garantias</h2>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
        <li>Reprodução somente via player oficial do IFrame do YouTube (sem extração de stream, sem download).</li>
        <li>Projetos ficam no localStorage do navegador; o compartilhamento viaja na URL (hash, sem servidor).</li>
        <li>Se o EDL não couber no link (limite de ~28 KB), o app avisa e pede "Copiar EDL" ou "Exportar JSON".</li>
        <li>Autosave pode descartar binários (áudio/imagens) quando o espaço do navegador enche; o JSON exportado preserva tudo.</li>
        <li>Vídeos com embed desativado (erros 101/150) mostram mensagem clara e link de orientação.</li>
      </ul>

      <a
        href="#/edit"
        data-testid="link-open-editor"
        className="mt-8 inline-block rounded-lg bg-lime px-4 py-2 text-sm font-semibold text-lime-ink"
      >
        Abrir editor
      </a>
    </div>
  );
}