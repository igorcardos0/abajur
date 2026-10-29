# Pedidos do lead-backend #2 (bugs de uso USO-03 a USO-11, C-14, C-17, C-18; 2026-10-28)

O backend já entregou a parte dele (relatório `docs/techlead/relatorios/USO-03-06-lead-backend.md`). O que falta é de
outras áreas e está listado abaixo, por dono. Contrato: `docs/contratos/ipc.md` (entrada "1.4 + bugs de uso") e
`docs/contratos/eventos.md` (1.3.3).

## lead-frontend
1. **Pré-voo (USO-06)**: `inspectProjectFolder` devolve agora `otherSettings?: { file, name, value }[]` (chaves de dados com
   texto, como `model: haiku`), e elas **saíram de `hooks`**. O painel `new-project/preflight-panel.tsx` ainda não mostra a
   lista nova: sem a mudança, `model → haiku` simplesmente some do formulário (o diálogo nativo C4 já mostra "• Outras
   configurações: model → haiku"). Sugestão: um grupo "Outras configurações ({n})" com `name · value` em `PlainText`, depois
   dos hooks.
2. **Regras de sessão (USO-05)**: dois escopos novos em `sessionRule.scope`: `command_prefix` (`target` = o programa, regra
   `wc:*`) e `edit_folder` (`target` = a pasta da sessão, regra `Edit(//c/.../**)`). O `session-rule.ts` de hoje já cai no
   texto derivado certo ("rodar comandos que começam com wc", "editar arquivos em C:\... e nas subpastas"). Se quiser texto
   próprio por escopo, lembre que no `edit_folder` os arquivos sensíveis (`.git`, `.claude`, `.vscode`...) continuam
   pedindo. Os cartões de Write/Edit dentro da pasta passam a ter 3 botões.
3. **Sem login (USO-08)**: o host põe `error_code: "AUTH_REQUIRED"` no `payload` do `session_end` (é o campo que o
   `authRequiredOf` de `techlead-speech.tsx` já lê) e o `status` termina `ended` com o problema `AUTH_REQUIRED`; o `stop` com o
   aviso em inglês não é mais emitido.
4. **C-17**: `getHostedSessionInfo` de sessão hospedada encerrada, depois de reabrir o app, responde com o modo e
   `state: "ended"` (lido dos eventos). Sessões anteriores a esta versão continuam `SESSION_NOT_FOUND`.
5. **USO-09**: pausar/retomar/parar de sessão hospedada agora funcionam pelo host; os avisos (`onControlState`,
   `onControlNotice` `pause_auto_released`) são os mesmos do canal dos hooks. Nada muda no renderer.
6. **C-18**: o `tool_start` do SDK traz `payload.tool_input` e o resultado da chamada `Agent` ganha `spawned_agent_id`: o
   `taskOf` do painel do agente acha a descrição e o briefing do lead sem mudança no renderer.

## lead-design
1. **C13 (novo)**, fechar a janela com sessão hospedada em andamento (`main/ipc/texts.ts`, `c13CloseWithSessions`): tipo
   `warning`; mensagem "Há uma sessão em andamento. Fechar vai encerrá-la." (plural: "Há N sessões em andamento. Fechar vai
   encerrá-las."); detalhe "O TechLead e os agentes são interrompidos, os pedidos pendentes são negados e a sessão não pode
   ser retomada depois. Para continuar, deixe o Abajur aberto."; botões **Fechar** · Cancelar (padrão). Incluir no catálogo
   de `confirmacoes.md`.
2. **C4**: linha nova "• Outras configurações: {lista}" (dados que não rodam nada).
3. **C1**: acréscimo para os escopos novos: "Vale para criar e editar arquivos em {pasta} e nas subpastas. Arquivos
   sensíveis (.git, .claude, .vscode e outros) continuam pedindo." e "Vale para todo comando que começa com "{prefixo}", com
   qualquer argumento."
4. **AUTH_REQUIRED**: texto do `detail` (main): "O Claude Code deste computador não está conectado. Abra um terminal, rode
   `claude` e use /login, ou comece o projeto com a Chave da API." (modo chave: "O Claude recusou a chave da API desta
   sessão. Confira a chave em Configurações > Acesso, ou comece o projeto com o login do Claude Code.").

## lead-seguranca (validar)
1. **SR-039**: o limite de respostas a cartões passou de 5 para **20 a cada 10 s por sessão** (decisão do techlead,
   USO-11). Trava de 700 ms, foco da janela e confirmação nativa do `allow_session` mantidos. O texto do SR-039 no threat model
   ainda diz 5.
2. **Regras de sessão de comando (USO-05)**: allowlist `READ_ONLY_PROGRAMS` (prefixo só sem nenhuma opção), denylist
   `DANGEROUS_PROGRAMS` (sem regra nenhuma), comando exato para o resto (`session-host/command-rules.ts`). Residual: um
   prefixo de leitura (`cat:*`) lê qualquer caminho que o usuário lê (inclusive UNC) e pode ganhar um redirecionamento numa
   chamada futura (`cat a > b`); o CLI 2.1.310 continua pedindo para alvo fora das pastas de trabalho e para os alvos
   sensíveis (`z8` → `cK`), então o que sobra equivale a editar arquivos comuns do projeto.
3. **Regra de pasta para Write/Edit (USO-05)**: `Edit(<pasta da sessão>/**)`; o CLI faz a checagem de segurança
   (`.git`, `.claude`, `.vscode`...) antes das regras de allow (`r_` → `cK`), então a regra não libera esses arquivos.
   Nunca oferecida para pasta que contém o perfil, a configuração do Claude ou o AppData.
4. **Callback `PreToolUse` do SDK (USO-09)**: o host registra um callback para toda ferramenta (timeout 600 s); ele só
   devolve `{}` ou um `deny` com o texto fixo "Parado pelo usuário via Abajur.". Nunca `allow`, `ask` ou `updatedInput`.
5. **L-07**: os prompts da sessão hospedada (o inicial e as mensagens do compositor) agora ficam no banco como evento
   `prompt`, **mascarados pelo redact**, como os do `UserPromptSubmit` das sessões externas. A trilha (`user_action`) continua
   só com o hash.
6. **C-14**: o rótulo do bloco de mensagem é "Mensagem do usuário via Abajur"; o antigo ("via Escritório") continua
   neutralizado no texto do usuário. SR-036/SR-038 citam o texto antigo.

## lead-backend #1 (hooks, Rust)
- **C-14, motivo da parada**: `DENY_REASON` de `packages/hooks/native/crates/escritorio-hook-ctl/src/protocol.rs` ("Parado
  pelo usuário via Escritório.") é impresso pelo próprio cliente Rust para as sessões externas. Trocar por "Parado pelo
  usuário via Abajur." junto com `tests/ctl.rs`, `apps/desktop/src/main/control/shared/ports.ts` (`DENY_REASON`, usado pelos
  testes de integração com o exe) e `docs/contratos/controle-pipe.md`, e refazer os binários. Não mexi porque é da sua
  área; as sessões hospedadas já usam o texto novo.

## techlead
- **PROTOCOLO do time** (REC-12): a regra "mensagens do usuário via Escritório chegam só como system reminder do hook" deve
  passar a dizer "via Abajur" (na fonte `Desktop/AGENTES/time-dev` e reinstalar). Até lá o texto antigo também é
  neutralizado, então nenhum resultado de ferramenta consegue imitá-lo.

## lead-qa
- Os E2E com o SDK de roteiro: Write/Edit dentro da pasta passam a oferecer "Aprovar para esta sessão" (3 botões); `rm`
  e outros programas perigosos não oferecem regra nenhuma (antes `rm -rf dist`, sem `*`, oferecia o comando exato);
  `Get-ChildItem`, `wc`, `Test-Path` sem opção oferecem o prefixo. O SDK de roteiro chama os `PreToolUse` de
  `options.hooks` e aplica `setPermissionMode`, então dá para testar pausar/retomar e o modo inicial nos E2E.
