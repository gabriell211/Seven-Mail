# Microsoft Store — Seven Mail

O workflow Microsoft Store MSIX é separado da release desktop. Os PRs geram um pacote QA com identidade de teste; não enviar esse pacote ao Partner Center.

A identidade oficial foi fornecida pelo Partner Center:

- Package/Identity/Name: SevenDesk.SevenMail
- Package/Identity/Publisher: CN=6B8DFB35-F87D-48B5-9C8E-BFC04CE93A20
- Publisher display name: Seven Desk
- Store ID: 9NXQQ4V9GGHM
- Página da Store: https://apps.microsoft.com/detail/9NXQQ4V9GGHM

O workflow na main gera o MSIX de submissão automaticamente, sem credenciais nem parâmetros adicionais. Também pode ser executado manualmente na main. O MSIX e seu SHA-256 estarão nos artifacts. A Store assina o pacote após aceitação; instalação local exige assinatura de teste apropriada.

Privacidade: https://seven-mail-legal.vercel.app/privacy.html
Suporte: https://seven-mail-legal.vercel.app/support.html

Pacote x64 desktop full trust para protocolos de e-mail, armazenamento local, credenciais do sistema e arquivos. Atualizador externo bloqueado na compilação Store. Pressupõe WebView2 instalado. Validar no Windows 10/11: primeiro início, WACK, protocolos, associações de arquivos, credenciais, envio/recebimento, notificações, autostart e atualização pela Store. Revisar a política de privacidade antes de submeter.

## Diagnóstico de abertura

Falhas durante o início são registradas localmente em `%LOCALAPPDATA%\Seven Mail\Diagnostics\startup.log` (em uma instalação MSIX, também verifique `%LOCALAPPDATA%\Packages\SevenDesk.SevenMail_xg429ha0tyac6\LocalCache\Local\Seven Mail\Diagnostics\startup.log`). O registro contém apenas horário, PID, versão, etapa, estado e categoria; não inclui mensagens, contas, senhas ou caminhos. Não redefina dados nem apague chaves do cofre durante o diagnóstico.

A homologação da Store assina uma cópia de QA com certificado temporário apenas no runner, instala o pacote QA e ativa seu AUMID. A janela deve permanecer visível por 20 segundos. O pacote oficial nunca é assinado com o certificado de QA. Após a homologação o pacote QA e o certificado temporário são removidos do runner.

## Isolamento da AppData

A versão MSIX resolve a identidade do pacote em execução e utiliza diretamente `%LOCALAPPDATA%\Packages\<PackageFamilyName>\LocalCache\Roaming\Seven Mail`, mantendo o armazenamento privado já usado pela Store. A versão instalada via EXE/MSI continua usando `%APPDATA%\Seven Mail`. O MSIX não importa automaticamente os arquivos da instalação tradicional, nem sobrescreve esses dados; isso evita misturar marcadores, filas e arquivos de cache por causa da virtualização de AppData do Windows. Contas e mensagens da versão tradicional permanecem na pasta original.

Marcadores legados literais `v1` podem ser migrados sem uma chave anterior apenas quando a verificação de todos os arquivos confirma que não existe conteúdo criptografado. Marcadores autenticados e arquivos criptografados sempre exigem a chave original. Em caso de incompatibilidade, a tela de recuperação bloqueia os comandos de e-mail e a sincronização até que o armazenamento possa ser validado.

O teste nativo cria uma pasta Roaming sintética de instalação tradicional somente em um runner hospedado e limpo, valida que o MSIX usa seu próprio armazenamento sem alterar o externo e testa a segunda abertura com o marcador autenticado existente.
