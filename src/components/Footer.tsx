export default function Footer() {
  return (
    <footer className="border-t border-line px-4 py-4 text-sm text-muted">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-6 gap-y-2 text-center">
        <span>Vídeos reproduzidos pelo player oficial do YouTube.</span>
        <a href="#/terms" className="underline-offset-2 hover:text-fg hover:underline">Termos</a>
        <a href="#/privacy" className="underline-offset-2 hover:text-fg hover:underline">Privacidade</a>
        <a href="legacy/index.html" className="underline-offset-2 hover:text-fg hover:underline">
          Ferramentas antigas (download de link e remix de arquivo local)
        </a>
      </div>
    </footer>
  );
}