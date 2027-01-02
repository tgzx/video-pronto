# Vídeo Pronto — YouTube Remix

Editor estático de remix do YouTube que roda 100% no navegador: cortes, reordenação,
velocidade, mute/fade, loop A/B, overlays (texto/forma), trilha de áudio e projetos
salvos localmente — com uma camada de operação por agente de IA via EDL (JSON) e URL
compartilhável.

Sem backend, sem cadastro, sem upload. A reprodução usa sempre a IFrame Player API
oficial do YouTube; nenhum stream é extraído.

## Rodar localmente

```bash
npm install
npm run dev      # http://localhost:5173
```

Build de produção (gera `dist/` estático puro):

```bash
npm run build    # tsc estrito + vite build
npm run preview  # serve o dist em http://localhost:4173
```

Requisitos: Node 20.19+ (recomendado 22+) e npm.

## Como funciona

- **Home (`#/`)** — cole um link/ID do YouTube (watch, youtu.be, shorts, embed, com `t=`) e abra o editor.
- **Editor (`#/edit`)** — player à esquerda, timeline na base, painel lateral direito (EDL,
  Overlays, Áudio). Atalhos: `Espaço` reproduz/pausa.
- **Agente (`#/agent`)** — documentação da camada de agente: schema do EDL v1, exemplo
  completo, tabela de `data-testid`, passos e limites.
- **EDL por texto** — qualquer JSON de EDL (ou o gerado por uma IA) pode ser colado no
  painel EDL e aplicado sem mouse. Validação reporta erro por campo.
- **Compartilhar** — o estado vive na URL (`#/edit?v=<id>&edl=<base64url>`); "Copiar link"
  gera o endereço do remix. Acima do limite (~28 KB) o `edl` é omitido e o app avisa.
- **Projetos** — autosave em `localStorage` (debounce 500 ms), renomear/duplicar/excluir,
  exportar/importar `.json` (roundtrip idêntico).
- **Termos/Privacidade** — `#/terms` e `#/privacy`.

## Deploy (GitHub Pages)

O repositório publica via GitHub Actions (`.github/workflows/deploy.yml`): a cada push
em `main` o `dist/` do build é publicado. O app usa roteamento por hash e `base: './'`,
portanto não precisa de rewrites nem de `404.html`.

## Estrutura

```
src/
  components/   Topbar, PlayerPane, Timeline, EdlPanel, OverlaysPanel,
                AudioPanel, ExportBar, Onboarding, OverlaysLayer, Toast, Footer
  pages/        Home, Edit, Agent, Terms, Privacy
  store.ts      estado Zustand + autosave + sync de hash
  edl.ts        schema/validação/serialização do EDL v1 (fonte única)
  youtube.ts    parse de URL/ID, oEmbed, loader da IFrame API
  engine.ts     mapeamento tempo fonte ↔ tempo de saída
  timeline.ts   buildTimeline (segmentos → clips de preview)
public/
  legacy/       fluxo antigo (remix de arquivo local) preservado intacto
  favicon.svg
```

## Limites conhecidos

- O player do YouTube exige rede e pode recusar embed (erros 101/150 exibem mensagem + link).
- Autoplay com som exige gesto do usuário (política do navegador).
- DataURLs grandes podem estourar a cota do `localStorage` (o app avisa e mantém em memória; o export `.json` sempre inclui os binários).
- Export do vídeo final não faz parte do MVP (apenas preview); ver a página `#/agent`.