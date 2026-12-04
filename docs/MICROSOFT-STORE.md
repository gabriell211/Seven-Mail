# Microsoft Store — Seven Mail

O workflow Microsoft Store MSIX é separado da release desktop. Os PRs geram um pacote QA com identidade de teste; não enviar esse pacote ao Partner Center.

Para obter o MSIX de submissão, copie da página Product identity do Partner Center os valores de Package/Identity/Name, Package/Identity/Publisher e Publisher display name. Configure as variáveis SEVEN_MAIL_STORE_IDENTITY_NAME, SEVEN_MAIL_STORE_PUBLISHER e SEVEN_MAIL_STORE_PUBLISHER_DISPLAY_NAME ou execute o workflow manualmente na main com os três campos. O MSIX e seu SHA-256 estarão nos artifacts. A Store assina o pacote após aceitação; instalação local exige assinatura de teste apropriada.

Privacidade: https://seven-mail-legal.vercel.app/privacy.html
Suporte: https://seven-mail-legal.vercel.app/support.html

Pacote x64 desktop full trust para protocolos de e-mail, armazenamento local, credenciais do sistema e arquivos. Atualizador externo bloqueado na compilação Store. Pressupõe WebView2 instalado. Validar no Windows 10/11: primeiro início, WACK, protocolos, associações de arquivos, credenciais, envio/recebimento, notificações, autostart e atualização pela Store. Revisar a política de privacidade antes de submeter.
