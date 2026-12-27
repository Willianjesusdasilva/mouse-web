# Mouse Web

Painel local para mouses Logitech compatíveis com HID++ 2.0. Abra o site pelo Chrome ou Edge no computador e selecione o receptor ou mouse na janela de permissão.

O painel consulta bateria, taxa atual e distância de levantamento conforme os recursos anunciados pelo dispositivo. No PRO X SUPERLIGHT 2 com perfil interno compatível (HID++ 0x8100, formato 7), **Salvar no mouse** grava o DPI do estágio padrão e a taxa da conexão em uso no perfil selecionado, confere o conteúdo gravado e ativa o perfil. A taxa de LIGHTSPEED e a de USB são independentes. No modo Host, os controles **Aplicar** alteram os ajustes ativos.

Os comandos passam diretamente entre o navegador e o mouse, sem servidor de aplicação. Para desenvolvimento, sirva esta pasta em localhost, por exemplo com py -m http.server 8000.

Referências de interoperabilidade: [WebHID](https://developer.mozilla.org/en-US/docs/Web/API/WebHID_API), [Solaar](https://github.com/pwr-Solaar/Solaar) e [documentação do formato de perfil](https://github.com/OpenMouse-Project/mouse-protocol/blob/main/docs/logitech-onboard-profiles.md).
