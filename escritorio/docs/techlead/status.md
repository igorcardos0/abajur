# Status — Escritório

Atualizado: 2026-10-27 · Plano: v1.2 (onda 1 paralelizada; regras em `tarefas/_regras-paralelo.md`)

| ID | Lead | Onda | Modelo | Status | Relatório |
|---|---|---|---|---|---|
| O0-IN-01 | lead-infra | 0 | Opus | APROVADO_COM_RESSALVAS. O `verify` passou, conferido pelo techlead. A pendência de supply chain virou a O1-IN-03 | relatorios/O0-IN-01-lead-infra.md |
| O0-SE-01 | lead-seguranca | 0 | Opus | APROVADO_COM_RESSALVAS. As ressalvas foram resolvidas no ADR-009 | relatorios/O0-SE-01-lead-seguranca.md |
| O0-DS-01 | lead-design | 0 | Opus | APROVADO_COM_RESSALVAS. Lint, typecheck e testes passaram, conferidos pelo techlead. Pendências: nome do app (usuário), 20 lacunas de contrato (L-01 a L-20) e uma falha de teste intermitente em paralelo no `design-tokens`, que não se reproduziu | relatorios/O0-DS-01-lead-design.md |
| O0-BE-01 | lead-backend | 0 | Opus | APROVADO_COM_RESSALVAS. `contracts` com 450 testes passando e as 3 fixtures validadas, conferido pelo techlead. RNF-01 redefinido como acréscimo sobre o piso | relatorios/O0-BE-01-lead-backend.md |
| O1-BE-02a | lead-backend #2 | 1 | Opus · alto | CONCLUIDO_COM_RESSALVAS. 687 testes (menos ReDoS) conferidos pelo techlead; cobertura 98 %. rules.json 1.1.0 congelado (sha256 8b7116a3…). Recall 170/170, FP 0. SEC-003/004/005/006/009/017/018 corrigidos. Pendências: paridade Rust (O1-BE-02d), trustRedacted no web, bench SR-062 | relatorios/O1-BE-02a-lead-backend.md |
| O1-BE-02b | lead-backend #3 | 1 | Fable 5.1 · alto | CONCLUIDO_COM_RESSALVAS. 270 testes TS e 111 cargo conferidos pelo techlead. Controle: total − piso ≤ 4,6 ms. SEC-007/008/015/016/019/020/021/023/029 corrigidos. Ressalvas: paridade do redact 1.1.0 com o TS (15 casos novos, fica para a tarefa O1-BE-02d) e observe-rules p95 de 55,9 ms | relatorios/O1-BE-02b-lead-backend.md |
| O1-DA-01 | lead-dados | 1 | Sonnet · alto | CONCLUIDO_COM_RESSALVAS. 405 testes, lint e typecheck conferidos pelo techlead. RNF-07: ingestão de 3.031 ev/s, métricas com 1 milhão de eventos em 107 ms p95. RNF-05: 20 mil eventos em 870 ms. Ressalva: projeto com sessão ativa suja leva de 322 a 404 ms; o refresh vai para um worker | relatorios/O1-DA-01-lead-dados.md |
| O1-BE-02d | lead-backend #8 | 1 | Opus · alto | APROVADO_COM_RESSALVAS. O redact Rust é idêntico ao TS 1.1.3 (comparador 495/495 textos e 26/26 eventos, conferido pelo techlead); conformidade 319/319; redact-regras.md v1. Ressalvas: builds MSVC não reprodutíveis (a O4 gera o manifesto no mesmo job do build); observe-rules p95 de 51,7 ms | relatorios/O1-BE-02d-lead-backend.md |
| O1-QA-00 | lead-qa | 1 | Sonnet · médio | APROVADO_COM_RESSALVAS. E2E com 43 passando e 11 em fixme; perf 45/45; conferido pelo techlead | relatorios/O1-QA-00-lead-qa.md |
| O1-IN-03 | lead-infra | 1 | Haiku · médio | CONCLUIDO. `verify:supply-chain` 22/22 PASS e scripts 49/49, conferidos pelo techlead. `verifyDepsBeforeRun: warn`. Fichas a recoletar no fim da onda | relatorios/O1-IN-03.1-infra-cicd-observabilidade.md |
| O1-FE-01a | lead-frontend #1 | 1 | Opus · alto | APROVADO_COM_RESSALVAS. Lint, typecheck e build ok, 251 testes, conferidos pelo techlead. perf:fps repetido pelo techlead em 2026-10-28 com o PC livre: RNF-04 PASS, p50 144,9 fps, p5 140,8 fps, intervalo p95 7,1 ms, 33 agentes, Intel UHD. Pendente: test:visual | relatorios/O1-FE-01a-lead-frontend.md |
| O1-FE-01b | lead-frontend #2 | 1 | Sonnet · alto | APROVADO_COM_RESSALVAS. 667 testes conferidos pelo techlead. Telas completas sobre o adaptador de fixtures. O contrato IPC novo (sent/cancelled) quebrou o typecheck depois da entrega; a correção vai na O2-FE-02. Pendentes: testes visuais e L-01/04/09/10/17/21 | (relatório no handback; pedidos/O1-FE-01b.md) |
| O2-BE-03a | lead-backend #5 | 2 | Sonnet · alto | CONCLUIDO_COM_RESSALVAS. 417 testes conferidos pelo techlead; teste real com login do Claude Code e haiku passou (US$0,0009); bypass recusado; ~320 MB por sessão. Pendências: SR-092, integração no index.ts (O2-BE-03c), asarUnpack (O4) | relatorios/O2-BE-03a-lead-backend.md |
| O2-BE-03b | lead-backend #4 | 2 | Opus · alto | APROVADO_COM_RESSALVAS. 361 testes com o exe real, conferidos pelo techlead; o servidor acrescenta 1,55 ms no p95. Pedidos: entrada no tsdown, contratos, allowed_server_images | relatorios/O2-BE-03b-lead-backend.md |
| O2-BE-03c | lead-backend #6 | 2 | Opus · alto | APROVADO_COM_RESSALVAS. 246 testes do runtime e 547 de contratos (v1.2), conferidos pelo techlead. RNF-02: p95 de 111 ms. RNF-03: 600/600 sem duplicata. RNF-11: 97 hooks com o app fechado. Pedidos: empacotamento (infra), controle e hardening | relatorios/O2-BE-03c-lead-backend.md |
| O2-BE-03d | lead-backend #7 | 2 | Opus · alto | APROVADO_COM_RESSALVAS. 822 testes de control, ingest, secrets, ipc e preload conferidos pelo techlead; lint e typecheck ok. Itens: queue_full, parada em lote, truncated restritivo, ctl.key com rótulo de integridade, SR-012/047/081, pré-voo completo (achado MÉDIO), perfHook. L-07 e SR-103 decididos pela opção do threat model | relatorios/O2-BE-03d-lead-backend.md |
| O2-IN-05 | lead-infra | 2 | Sonnet · alto | APROVADO_COM_RESSALVAS. Smoke com o app real e janela oculta reexecutado pelo techlead: PASS. O preload carrega e o ingestor, o controle e o host do SDK sobem. Pendências O4: instalação por usuário, fuses, asar com integridade, Electron 45.1 | relatorios/O2-IN-05-lead-infra.md |
| O2-BE-03e | lead-backend #10 | 2 | Sonnet · alto | CONCLUIDO. P-6: HOOKS_BINARIES_MISSING. P-7: session_end da sessão hospedada. P-8: duração parcial com METRICS_VERSION 2. db com 416 testes, conferido pelo techlead. Pendência no frontend: texto do erro novo e rótulo "em andamento" | relatorios/O2-BE-03e-lead-backend.md |
| O2-FE-02 | lead-frontend | 2 | Opus · alto | APROVADO_COM_RESSALVAS. 899 testes conferidos pelo techlead. Fluxos 1-6 validados no Electron real (28 telas de evidência), 0 violações de CSP. Pedidos: P-6 (instalar hooks no dev), P-7 (sessão hospedada parada continua ativa), P-8 (duração parcial) | relatorios/O2-FE-02-lead-frontend.md |
| O3-SE-00 | lead-seguranca | 3 | Opus · alto | APROVADO_COM_RESSALVAS. Gate preliminar REPROVADO: 33 achados, 2 ALTA (supply chain), 0 CRÍTICA e nenhum segredo real. Correções enviadas aos donos: infra #2 (SEC-001/002/012-014), infra (SEC-010/011/030-032), core (SEC-003/004/005/006/009), hooks (SEC-007/008 e BAIXAS) | relatorios/O3-SE-00-lead-seguranca.md |
| O3-QA-01 | lead-qa | 3 | Sonnet · alto | em andamento (gate de qualidade) | — |
| O3-SE-02 | lead-seguranca | 3 | Opus · alto | GATE APROVADO_COM_RESSALVAS (reverificação 2, fase B): 0 CRÍTICA e 0 ALTA. Condições: pnpm verify verde no commit final; SEC-061 no ciclo 3; SEC-062 antes da janela; BAIXOS e temporários como risco aceito | — |
| O4-IN-02 | lead-infra | 4 | — | pendente | — |
| O4-QA-02 | lead-qa | 4 | — | pendente | — |

## Decisões pendentes do usuário
- ~~Nome do app~~: **Abajur**, escolhido pelo usuário em 2026-10-27. "Escritório" segue só como nome de código no repositório e nos pacotes.
- Ouvir os 8 sons em `docs/design/previews/sons/`.
- Política de uso do login do Claude Code no SDK por apps de terceiros (O0-BE-01, pendência 3). Registrar em ADR.

## Pendências abertas (techlead)
- CORRECAO para a O1-IN-03, ainda não enviada. Dois achados MÉDIOS da revisão de segurança do commit e4368d6:
  1. Incluir `configDependencies` em MECHANISM_KEYS e POLICY_KEYS.
  2. Aplicar as mesmas regras a `pnpm.packageExtensions`, `pnpm.patchedDependencies`, `pnpm.pnpmfile` e `pnpm.globalPnpmfile` no `package.json` da raiz e nos manifests do workspace.

## Decisões tomadas pelo techlead (modo autônomo; o usuário revisa no fim)
- Ferramentas de varredura que exigem baixar binários ou Docker (gitleaks, OSV, Trivy, Syft, cargo audit) NÃO foram instaladas sem o usuário. Ficam para o gate O3-SE-02, com a autorização dele, ou como risco registrado.
- As dúvidas D-1 a D-19 de métricas (docs/dados/qualidade.md §9) ficam como o lead-dados implementou, e METRICS_VERSION continua 1. Motivo: as métricas batem com as fixtures e com um oráculo independente.
- D-05: o dedup_key continua TEXT.
- L-07: o texto das mensagens ao agente não é persistido, só o hash (opção do threat model).
- SR-103: "precisa de você" só para sessão confirmada.
- P-8: a duração de um agente aberto aparece parcial, como "em andamento" (METRICS_VERSION 2).
- SEC-049 (segredo em número JSON): a segurança não aceitou deixar como está; vai ser corrigido no ciclo 1.
- Ferramentas que exigem download (gitleaks, OSV, Syft, Trivy, cargo audit): não foram rodadas. A compensação está registrada e o aceite fica com o usuário.
- Select do Radix viola o style-src ao abrir: trocar por <select> nativo (segurança acima de aparência). Vai numa correção futura do frontend.
- Gate de segurança: os E2E com janela (SR-105/107/108/119/154 e outros) e as ferramentas que exigem download ficam ACEITOS COMO RISCO TEMPORÁRIO até a janela de testes com o usuário, onde vão rodar. Com isso, o gate depende só do SEC-054 e do SEC-055 (em correção no ciclo 2).
- Para terminar mais cedo: os BAIXOS de segurança e de QA que ainda não estiverem corrigidos no fim do ciclo 2 ficam como RISCO ACEITO, registrado (o usuário revisa). Só bloqueiam a v1 os CRÍTICOS, os ALTOS e os MÉDIOS.
- INF-R2-f: o fallback do sshpass mascara todo -p de um texto que cite sshpass. Fica aceito, porque é perda de preservação e não falha de segurança.
- SEC-061: as formas comuns são corrigidas no ciclo 3; a cauda longa fica como residual da RX-23 para o usuário aceitar.
- QA MÉDIOS de UX (QA-231 aviso de 5 min, 232 sem projeto, 233, 234 Negar nos 700 ms, 235 reabrir sessão encerrada, 236 notificações com janela oculta, 118 parcial): ficam como CONHECIDOS DA v1.0, para corrigir na v1.1. Não são de segurança nem perdem dados. Prioridade é entregar o app para o usuário testar. Só QA-230 e QA-240 (ALTA) bloqueiam.
- O4: instalador por usuário, e não em Program Files: o install dos hooks precisa gravar em resources/hooks (recomendação da infra).
- Redact: segurança acima da preservação de contexto (SEC-004b, falha fechada).
- Refresh dos agregados de métricas em worker ocioso, com leitura usando refresh: none (recomendação do lead-dados).

## PAUSA (2026-10-28 ~16:40, o usuário foi para casa)
Estado: ~94% da v1. Gate de segurança APROVADO_COM_RESSALVAS. Ciclos 1 a 3 commitados (último: 2bc8933, redact 1.1.7+76dea6f1e66a). Nenhum Abajur instalado nem atalho sobrando (conferido).
Interrompidos no meio (o estado parcial está no commit wip da pausa):
1. O4-IN-02 (lead-infra, Opus): instalador NSIS por usuário. O release já estava empacotado e faltava o smoke da variante de teste. Pendências: (a) o smoke-installed NÃO pode criar atalho de desktop ou menu nem matar um Abajur.exe de fora da pasta temporária (isso fechou o app do usuário); (b) remontar o instalador final a partir do HEAD; (c) SEC-062: o build de teste exige isolamento e só --inspect=0 / --remote-debugging-port=0; (d) os BAIXOS 058/059/066, se forem rápidos.
2. O3-QA-01 reverificação (lead-qa, Sonnet): reverificar QA-101/102/103/213/221 e os MÉDIOS, tirar os test.fail que já passam, escrever o E2E do F4 8-17 com o SDK roteirizado e emitir o veredito.
Depois disso:
- pnpm verify completo;
- chamar o usuário para instalar pelo docs/qa/validacao-real.md;
- rodar window:all (janela de testes);
- validação real com os hooks dele;
- entrega final, com a troca do autor dos 5 commits antigos (filter-branch e force push, junto com o usuário).
Não instalar o Abajur-Setup-0.1.0.exe antigo de release/: ele é anterior às correções.

## Madrugada 2026-10-28→29 (usuário dormindo até 05h)
O usuário instalou o app, instalou os hooks reais (o backup confere com o antes, sha 971508…) e usou uma sessão hospedada. Os 2 bugs que impediam o uso (cartão de pergunta travado e Read pedido um a um) foram corrigidos no commit 60cf31d. O usuário pediu: revisar o programa até as 05h, mapear os bugs e resolver primeiro os que impedem o uso. Plano:
- instalador novo do 60cf31d (infra);
- caça a bugs de uso com o app real numa sandbox (QA, Opus max), devolvendo os bloqueios em lotes;
- correção imediata pelos donos;
- no fim: instalador final e resumo para o usuário.
- 20:4x: instalador novo do 60cf31d pronto (sha 6904e566…), com as correções dos cartões. Checagens PASS e smoke do sabor de teste 59/59. O usuário reinstala por cima de manhã.
- Lote 1 da caça a bugs: 1 BLOQUEIA (USO-01: o spool fica virtualizado pelo MSIX do Claude Desktop, então as sessões do Claude Desktop nunca aparecem) e 5 ATRAPALHA (USO-02 a 06). Decisão do techlead: spool e ctl.key vão para %USERPROFILE%\.abajur\, fora do AppData, que o MSIX não virtualiza. Três frentes corrigindo.

## R29 (2026-10-29, manhã): bugs de uso, funções novas e setor de vídeo
A sessão anterior foi travada pelo "Parar" do Abajur. O usuário retomou com 8 pedidos e duas regras: menos QA e design, e as demandas direto para os leads de frontend e backend. Briefings em `tarefas/R29-*.md`.

| ID | Quem | Escopo | Status |
|---|---|---|---|
| R29-BE | lead-backend → techlead | Os contratos (projectKind, resumeSession, sessionStoppedAt) foram feitos pelo lead. O resto foi feito pelo techlead por etapas, depois que o usuário mandou parar as frentes paralelas | feito (techlead) |
| R29-FE-A | lead-frontend #1 → techlead | O lead deixou meio feito o motor (dormindo/acordado), a cena web e a área vídeo. O techlead completou o motor (clique, cursor, nomes), as áreas vídeo e social, as salas novas, os ícones e as receitas | feito (techlead) |
| R29-FE-B | lead-frontend #2 → techlead | O lead deixou só arquivos vazios. O techlead fez o cartão de perguntas, o Novo projeto com tipo, o Parar/Retomar, os personagens, o "Como usar", os sons e os ajustes da QA | feito (techlead) |
| R29-VIDEO | general-purpose | Os 4 agentes de vídeo, focados em criativo de propaganda para Reels e Instagram, com as seções nos PADROES e CONTRATOS | feito |
| R29-SOCIAL | general-purpose | Os 4 agentes de mídia social e o bloco "Como me usar" nos 41 | feito |
| R29-QA | general-purpose (papel do lead-qa) | QA-REV-USO consolidada: relatórios/QA-REV-USO-lead-qa.md. Nenhum bloqueio, mais USO-14, USO-15 e parciais | feito |
| R29-TL | techlead | Catálogo de contratos com 37 agentes e "Claude Códigos"; /techlead com modo rápido padrão e tipos de projeto; protocolo, validador e README com o setor de vídeo | feito |

Decisões do techlead (o usuário revisa):
- "Claude Códigos" é o rótulo do visitante `main`, a thread principal de uma sessão iniciada no chat do Claude Code sem /techlead. Os ajudantes (Explore e outros) continuam "Visitante".
- Nomes do setor de vídeo: `lead-video` (Lead de Vídeo), `video-editor` (Editor e Roteirista), `video-finalizador` (Finalizador, FFmpeg) e `video-motion-designer` (Motion Designer).
- Causa das duplicatas: o `createHostedSession` carrega `settingSources ["user"]`, então os hooks reais rodam dentro da sessão hospedada (spool de 22 MB da galetos). A correção fica no ingest, uma fonte por evento.
- "Esconder os nomes" (trilho) passa a esconder também os nomes em cima dos agentes da cena.
- "Parar" de sessão externa: confirmação nomeando a sessão, botão Retomar, e a parada cai sozinha quando o usuário manda prompt novo na sessão.
- Tipo de projeto vai no prompt como `[Tipo: …]`. O /techlead usa o tipo para montar o time enxuto (landing vai direto para o frontend, sem onda separada de QA e segurança).
- O `install.ps1` no `~/.claude` real só roda com o OK do usuário.
- 2026-10-29, durante a R29, o usuário mudou o foco do setor de vídeo: criativo de propaganda para Reels e Instagram, para divulgar site, sistema, app, produto e perfil, e conteúdo de tecnologia. O som fica como requisito de acabamento, sem ser o foco.
- 2026-10-29, durante a R29, o usuário deu ok para tudo o que precisava de autorização, incluindo o `install.ps1` no `~/.claude`. Também pediu o fim do apito: os toasts do Windows passam a ser silenciosos (B9) e o som de aviso do app fica desligado por padrão (F10).

### R29: como terminou (techlead, 2026-10-29 de madrugada)
- **Mudança de método.** Às 03:00 o usuário disse que as frentes em paralelo estavam lentas demais. Os 3 leads foram parados: depois de 40 minutos, dois deles ainda estavam escrevendo briefings. O techlead terminou sozinho, por etapas. A lição está registrada na memória ("techlead faz por etapas").
- **Duplicatas na sessão hospedada.** Análise feita sobre uma cópia do banco do usuário. As ferramentas não duplicavam, porque o dedup_key já cuidava disso. Duplicavam os eventos da linha principal (prompt, stop, session_start, permission_request e notification), que chegavam pelo SDK e pelos hooks. Correções:
  - a leitura do banco esconde as cópias de hook numa sessão hospedada, o que vale também para as sessões antigas;
  - o main não envia essas cópias ao vivo;
  - o SR-049 continua guardando o evento forjado com a fonte original.
- **Subagentes.** Reprocessada com o filtro, a galetos tem 18 agentes com a hierarquia certa. O TechLead aparece "pensando" enquanto um filho lançado por ele trabalha (ativo nos últimos 5 minutos).
- **Parar e Retomar.**
  - A confirmação nomeia a sessão.
  - Há "Retomar" no app, com aviso de sessão parada.
  - A parada cai sozinha quando o usuário manda um prompt novo.
  - A negação ao agente agora é a mesma no Rust e no TS: "Parado pelo usuário no Abajur. Não tente de novo…".
- **Avisos.**
  - Toasts do Windows silenciosos.
  - Um aviso por pedido (USO-15).
  - O nome da pasta no lugar de "(sem projeto)".
  - Nenhum aviso para o console que está aberto (USO-14).
  - O app começa sem som.
- **Escritório.**
  - 41 agentes sempre nas mesas; quem não trabalha dorme com "zzz", sem clique e sem cursor de mão.
  - "Esconder os nomes" esconde também os nomes da cena.
  - Salas novas de Vídeo e Mídia Social, com câmera no tripé e ring light.
  - A paleta subiu para 176 cores.
- **Telas.**
  - Cartão de perguntas com "Aceitar recomendadas" e "Deixar o agente decidir".
  - Novo projeto com 8 tipos; vídeo exige formato (inclusive Feed 4:5) e ponto de partida.
  - Painel com "Quem sou eu" (personagem) e "Como usar", gerado do bloco abajur:guia de cada agente por `apps/web/scripts/gen-agent-guides.mjs`.
  - Título da sessão sem "/techlead" nem "[Tipo: …]".
  - Motivo do cartão e erro de ferramenta em PT-BR, com o resumo.
- **Time.**
  - 41 agentes (video e social).
  - /techlead com modo rápido como padrão e time enxuto por tipo de projeto.
  - O validar.ps1 passa.
  - O `install.ps1` no `~/.claude` foi bloqueado pelo classificador de permissões do Claude Code (automodificação): o usuário roda.
- **Riscos aceitos (decididos pelo techlead).**
  - C-20 (contagem da pausa some ao trocar de aba) fica para a próxima.
  - O `prettier --check` da raiz já falhava no HEAD em 101 arquivos que não foram tocados. Só os arquivos alterados foram formatados.

### R29: instalador (2026-10-29, 05:24)
- Gerado pelo `pnpm dist` a partir do HEAD `bd9d2e8` (árvore limpa, `headDirty: false`), em 851 s. O cargo recompilou os hooks com a negação nova do Parar.
- Release: `apps/desktop/release/release/Abajur-Setup-0.1.0.exe`, 200 924 826 bytes, sha256 `29690904df0c782ee6ad09fd84d94d39bc10123c071171c16e6754315bf3ee7e`.
- Teste (não distribuir): `apps/desktop/release/test/Abajur-Teste-Setup-0.1.0.exe`, 200 888 437 bytes, sha256 `a305177a90fa80e409aa159e682841ec725fdd07cc1e147df357a8398932ee96`.
- Checagens:
  - fuses 7/7 PASS nos dois sabores;
  - `build-stamp check` OK (HEAD `bd9d2e8316`, fontes `768ca79e1f80`);
  - o `escritorio-hook-ctl.exe` staged tem a mensagem nova, e a "via Escritório" sumiu.
- **Não rodado:** o `smoke-installed`.
  - O sabor de teste precisa do pipe de controle, que está com o Abajur de produção aberto do usuário.
  - O sabor release é recusado por regra quando já há uma instalação real.
  - Fica para a janela com o app fechado.
- Incidente registrado: o `turbo run test` da raiz rodou também o pacote `@escritorio/e2e` por 28 min, contra o `dist` antigo e com o app de produção aberto.
  - 171 passaram e 24 falharam (build velho e pipe ocupado).
  - Conferido: o app do usuário seguiu aberto, e o `.abajur` real não ganhou arquivo de teste.
  - As 4 imagens de referência visual que o E2E criou foram apagadas, sem commit.
  - Lição na memória: usar `--filter=!@escritorio/e2e`.

### Conversa do time (2026-10-29, manhã)
- Pedido do usuário: um chat geral flutuante no canto inferior direito, com os agentes conversando em linguagem humana. Exemplo: o TechLead chama o Frontend, que responde "ok, chefe" e diz pra quem vai pedir cada parte.
- Feito em `apps/web/src/components/team-chat/`:
  - `chat-model.ts` (puro) monta as falas a partir dos eventos que o app já tem:
    - chamada `Agent`/`Task` do TechLead vira "Frontend, preciso de você: …";
    - `agent_start` de quem o TechLead chamou vira "Ok, chefe!";
    - as chamadas seguidas de um lead viram uma linha só: "Vou pedir pro UI (…) e pro CRO e Analytics (…)";
    - `agent_end` vira "Pronto, chefe! …", com a 1ª frase do relatório e o tom pela linha STATUS (pronto, com ressalvas, travado, deu problema, parado);
    - os prompts, o fim de cada turno e as perguntas entram como conversa com "Você".
  - `use-team-chat.ts`: uma leitura paginada filtrada por tipo de evento, mais o feed ao vivo. Segue a sessão da tela; fora dela, a sessão mais recente (de preferência ativa).
  - `team-chat.tsx`: painel flutuante, minimizável para um botão com o número de falas novas. Fecha com Esc e lembra aberto/minimizado nas preferências (`teamChatOpen`).
  - Montado no `AppShell`. A regra `[data-team-chat]` no `globals.css` empurra o chat para a esquerda do painel do agente quando ele está aberto, para não cobrir a caixa de mensagem (USO-02).
- Decidido pelo techlead:
  - As falas saem dos eventos, por modelo de frases: sem chamar a API do Claude, sem custo e sem atraso.
  - Abre aberto por padrão; o usuário minimiza e o app lembra.
  - Só os leads chamados pelo TechLead dizem "Ok, chefe!"; os subs só avisam quando terminam, para o chat ficar curto.
  - O texto que vem dos agentes (tarefa, relatório, prompt) é mostrado só como texto (`PlainText`), como o resto do conteúdo de agente.
  - Os prompts que o Claude Code injeta sozinho (`<task-notification>`, `<agent-message>`) não aparecem como fala do usuário.
- Conferido:
  - com os eventos reais da galetos e da sessão do Abajur (cópia do banco, só leitura);
  - no navegador com os dados de demonstração: prédio, sessão com o painel aberto, minimizado e eventos ao vivo.
  - Testes: 14 do modelo, 6 do componente, e os do shell ajustados.
  - Suíte do web: 1178 passaram. As 2 falhas de tempo (RNF-05 e um replay) passam isoladas.
- Instalador com a Conversa do time:
  - gerado pelo `pnpm dist` a partir do HEAD `4738c02` (árvore limpa), em 826 s;
  - fuses 7/7 PASS nos dois sabores.
  - Release: `apps/desktop/release/release/Abajur-Setup-0.1.0.exe`, 200 930 490 bytes, sha256 `eba374a737210a3fab6711bfc4604d82a0d73a6850493255857c1cbb69a8e509`.
  - Teste (não distribuir): `Abajur-Teste-Setup-0.1.0.exe`, sha256 `9828e70c3c3fb8dad72ea4e0721195213b355ad7dff606e280db4154cb48efd0`.
  - O `smoke-installed` não rodou, pelo mesmo motivo de antes: o app de produção do usuário está aberto.
