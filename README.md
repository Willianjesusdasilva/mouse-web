# Mouse Web

Painel local para mouses Logitech compatíveis com HID++ 2.0. Abra o site pelo Chrome ou Edge no computador e selecione o receptor ou mouse na janela de permissão.

O painel consulta nível de bateria, DPI do eixo X, taxa de atualização e modo de perfil conforme os recursos anunciados pelo dispositivo. A disponibilidade depende do modelo e da conexão. Em modo de memória interna, o painel bloqueia a edição de DPI e taxa. O modo Host permite alterar os ajustes ativos e não grava esses valores no perfil interno.

Os comandos passam diretamente entre o navegador e o mouse, sem servidor de aplicação. Para desenvolvimento, sirva esta pasta em localhost, por exemplo com `py -m http.server 8000`.

Referências de interoperabilidade: [WebHID](https://developer.mozilla.org/en-US/docs/Web/API/WebHID_API) e [Solaar](https://github.com/pwr-Solaar/Solaar).
