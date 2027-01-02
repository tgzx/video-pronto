export default function TermsPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-bold">Termos de uso</h1>
      <div className="prose-invert mt-4 space-y-4 text-sm leading-relaxed text-muted">
        <p>
          O <strong className="text-fg">Vídeo Pronto</strong> é um editor estático que roda inteiramente no seu
          navegador. Ele não hospeda vídeos: a reprodução é feita pelo player oficial do YouTube, e o conteúdo
          pertence aos autores originais.
        </p>
        <p>
          Você é responsável por usar o remix apenas com vídeos que você tem direito de editar e compartilhar,
          respeitando os Termos de Serviço do YouTube e os direitos autorais aplicáveis. O dono do vídeo pode
          desativar a incorporação em outros sites; nesse caso o player exibirá um aviso.
        </p>
        <p>
          Os projetos (cortes, overlays, trilhas e EDL) são salvos apenas no armazenamento local do seu navegador.
          Não há conta, servidor ou envio de dados para nós. Limpar os dados do navegador apaga seus projetos.
        </p>
        <p>
          O software é fornecido "como está", sem garantias. Ao usar, você concorda em não tentar burlar as
          proteções de terceiros e em não representar o projeto como afiliado ao YouTube ou ao Google.
        </p>
      </div>
      <a href="#/" className="mt-6 inline-block text-lime underline-offset-2 hover:underline">← Voltar</a>
    </div>
  );
}