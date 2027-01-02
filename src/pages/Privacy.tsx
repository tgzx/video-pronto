export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-bold">Privacidade</h1>
      <div className="mt-4 space-y-4 text-sm leading-relaxed text-muted">
        <p>
          <strong className="text-fg">Não hospedamos vídeos.</strong> O app não armazena, transmite ou redistribui
          conteúdo de vídeo. A reprodução usa o player oficial do YouTube, sujeito à política de privacidade do
          Google.
        </p>
        <p>
          <strong className="text-fg">Seus projetos ficam no seu navegador.</strong> Cortes, overlays, trilhas de
          áudio e EDL são salvos em localStorage, no seu dispositivo. Não há login, banco de dados ou upload para
          nenhum servidor nosso.
        </p>
        <p>
          <strong className="text-fg">Cookies:</strong> o próprio app não usa cookies. O player do YouTube pode
          usar cookies próprios conforme a política do Google.
        </p>
        <p>
          <strong className="text-fg">Compartilhamento:</strong> o link do projeto codifica o EDL na URL (não há
          servidor envolvido). Quem receber o link verá os ajustes do remix, mas o vídeo em si só carrega se o
          dono permitir incorporação.
        </p>
        <p>
          Para apagar tudo: limpe os dados do site no seu navegador, ou use a ação "Excluir" no menu de projetos.
        </p>
      </div>
      <a href="#/" className="mt-6 inline-block text-lime underline-offset-2 hover:underline">← Voltar</a>
    </div>
  );
}