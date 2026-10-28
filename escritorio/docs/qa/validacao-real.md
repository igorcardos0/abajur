# Validação real (O4-QA-02) — roteiro com o usuário

| Versão | Data       | Dono    | Tarefa               |
| ------ | ---------- | ------- | -------------------- |
| 1.0    | 2026-10-28 | lead-qa | O4-QA-02 (preparação) |

Este roteiro é seguido pelo usuário **junto com o techlead**. O techlead roda os scripts de `tests/e2e/real/`; o usuário faz o que está na tela. Todos os scripts aceitam `--dry-run` (mostram o que fariam e não gravam nada). Comandos a partir da raiz `escritorio/`; `pnpm --filter @escritorio/e2e` abreviado como `E2E` abaixo.

**Metas que esta validação prova** (PLANO §3): M1 evento na tela em menos de 1 s (p95) sem perda com o app aberto · M2 sem perda com o app fechado · M3 mensagem chega no próximo passo de ferramenta · M4 pausar, retomar e parar · M5 execução do `/techlead` conduzida pelo app (sessão hospedada) · M6 33 agentes a ≥ 55 fps (medido na janela de testes, `window:all`; aqui só se confere a fluidez a olho). RNF-06 desta rodada: RAM ≤ 600 MB e CPU ociosa ≤ 5 %.

## 0. Antes de começar

- Usuário: feche o Claude Code e o app Claude (desktop) em todas as janelas; deixe o notebook na tomada.
- Techlead cria um **projeto de teste mínimo** fora do repositório, por exemplo `C:\Users\igord\abajur-teste\` com um `README.md` de uma linha e uma pasta `src\` com um arquivo `ola.txt`. Nada de segredo ali.
- Evidências: prints do usuário vão para `docs/qa/evidencias/<data>/validacao-real/prints/` com o nome `passo-<n>-<descrição>.png` (Win+Shift+S, salvar). Os scripts gravam os JSON na mesma pasta `validacao-real/`.
- Os scripts **não gravam o conteúdo** do `settings.json` no repositório (pode ter segredos): só hashes, contagens e caminhos de chaves. A cópia do "antes" fica em `%LOCALAPPDATA%\Temp\abajur-validacao\`.

## 1. Pré-requisitos e "foto" do settings.json (techlead)

```
E2E real:pre -- --dry-run     # confere sem gravar
E2E real:pre                  # grava a foto do antes
```
Esperado: `P1` Claude Code instalado (mostra a versão), `P2` nenhum Electron/Escritório aberto, `P3` settings.json legível com hash, `P4` nenhuma entrada nossa ainda, `P5` backups existentes. Saída `0`. Qualquer `FAIL` bloqueia o passo 2.
Registre: o hash `P3` e o caminho da foto (a evidência é o JSON `pre-check-*.json`).

## 2. Instalar o Abajur pelo instalador

Usuário: execute o `.exe` gerado pela O4-IN-02 (instalação por usuário, sem administrador) e abra o app.
Conferir na tela: o instalador termina sem erro; o atalho abre o app; a janela mostra o prédio (estado vazio, sem projetos) e **nenhum erro** de CSP ou de disco; o ícone e o nome estão corretos.
Print: `passo-2-app-aberto.png`.
Techlead: `E2E real:post-install -- --dry-run` só lista o que será conferido (não deve ter hooks ainda).

## 3. Instalar os hooks de verdade (com backup)

Usuário: Configurações → Hooks → **Instalar**. Leia a confirmação (mostra o caminho do `settings.json` e do backup) e confirme.
Conferir na tela: mensagem de sucesso, status "instalados", lista dos 13 eventos, o caminho do backup datado.
Print: `passo-3-hooks-instalados.png`.
Techlead:
```
E2E real:post-install
```
Esperado: `I1` hook de observação nos 13 eventos · `I2` hook de controle só em `PreToolUse` · `I3` mesma pasta de executáveis · `I4` settings.json mudou · `I5` **tudo o que não é nosso está igual** · `I8` o backup datado tem exatamente os bytes do "antes" (anote o nome `settings-AAAA-…Z.json`: é o do plano de reversão) · `I6` `manifest.json` bate com os executáveis (SHA-256 e tamanho) · `I7` hooks rodam da pasta do app instalado. `I9` aparece como aviso até haver sessão.
Se `I5` ou `I8` falharem: **pare e vá ao plano de reversão (§9)**.

## 4. Sessão real do `/techlead` (M1, M2, M3, M4)

Usuário: com o app aberto na tela do prédio, abra um terminal em `C:\Users\igord\abajur-teste`, rode `claude` e dê `/techlead` com um pedido pequeno (por exemplo: "crie um `ola.md` com uma saudação e revise"). Responda o questionário com o mínimo.
Techlead, em outro terminal, **durante** a sessão:
```
E2E real:post-install --watch 120 --expect-spool
```
Esperado: `I9` o spool cresce (linhas novas), `I10` linhas bem formadas, `I11` nenhum formato de credencial no spool.

**O que conferir na tela (M1):**
1. O projeto de teste aparece no prédio com a sessão "trabalhando" em até 1–2 s depois do primeiro comando.
2. Ao abrir a sala: o TechLead aparece e, conforme delegar, os leads e subagentes entram em cena; cada um com o nome, a cor da área e o balão da ferramenta ("Lendo ola.txt"…). Os números da lista acessível (texto) batem com a cena.
3. O balão muda quase junto com o que o terminal mostra (sem atraso perceptível de 1 s). Anote qualquer atraso.
4. Nenhum agente "preso" em trabalhando depois que a sessão termina; ao encerrar, todos vão para ocioso/dormindo.
Prints: `passo-4a-cena-ao-vivo.png`, `passo-4b-lista-acessivel.png`, `passo-4c-painel-do-agente.png`. Se possível, um vídeo curto (Win+G) de 30 s: `passo-4-video.mp4`.

**M3 (mensagem a um agente):** no painel de um agente que esteja trabalhando, envie "responda também com a palavra OK". Esperado: a mensagem aparece na trilha de ações; ela é entregue no **próximo passo de ferramenta** do agente (veja no terminal); o status da entrega fica "entregue". Print: `passo-4d-mensagem-entregue.png`. Meça no relógio quanto tempo passou até o próximo passo.

**M4 (pausar, retomar, parar) em sessão externa:** peça um trabalho que tenha vários passos. Clique em **Pausar**: o próximo passo de ferramenta deve parar (o terminal fica esperando) e o app mostra "pausado". **Retomar**: segue. Depois **Parar**: a sessão encerra de forma limpa, sem trava no terminal. Prints: `passo-4e-pausado.png`, `passo-4f-parada.png`. Se a pausa passar do limite do hook (570 s), o app deve avisar e oferecer "parar".

**M2 (app fechado):** com uma sessão ainda rodando, feche o app (bandeja → sair). Peça mais um passo no terminal. Reabra o app: os eventos do intervalo aparecem (0 % de perda) e o estado "atualizando" some. Print: `passo-4g-apos-reabrir.png`. Techlead: `E2E real:post-install` outra vez (spool sem linha malformada).

## 5. Métricas reais (RNF-01, RNF-02, RNF-06)

Cada comando também tem `-- --dry-run`. Rode um de cada vez, sem mexer no PC durante a medição.
```
E2E real:metrics -- --mode hooks                         # RNF-01: partida do executável; limite p95 ≤ 10 ms sobre o piso
E2E real:metrics -- --mode latency --seconds 300         # RNF-02: enquanto o usuário trabalha numa sessão (use o passo 4)
E2E real:metrics -- --mode resources --seconds 120 --label idle     # app aberto, nenhuma sessão ativa
E2E real:metrics -- --mode resources --seconds 120 --label session  # durante uma sessão ativa
```
- `--mode hooks --synthetic` (opcional) mede o caminho real de observação e **escreve linhas de spool** da sessão fantasma `abajur-validacao-sintetica`: apague esse projeto no app depois.
- **Limite honesto do método:** o app instalado não deixa um processo externo chamar `app.getAppMetrics()`. O script soma os mesmos números pelo Windows (memória de trabalho, bytes privados e tempo de CPU de todos os processos do app). É equivalente em RAM e CPU; o medidor oficial (`getAppMetrics` com o app de teste) continua na janela de testes (`window:all`, item RNF-06).
- `latency` mede **hook → banco** (±50 ms), que é um limite inferior de hook → tela. A parte da tela se confere pelo passo 4 (balão acompanha o terminal). Menos de 200 eventos = indicativo; para a conta oficial, deixe a medição rodar numa sessão longa.
Metas: RAM mediana e pico ≤ 600 MB (`M1`, `M2`); CPU ociosa ≤ 5 % da máquina (`M3` com `--label idle`); hook→banco p95 ≤ 1000 ms e p99 ≤ 2000 ms, sem perdas (`L1`–`L4`); partida do hook ≤ 10 ms sobre o piso (`H2`).
Evidência: os JSON `metrics-*-*.json` na pasta de evidências. Print do Gerenciador de Tarefas durante a medição `idle` (`passo-5-gerenciador.png`) como conferência independente.

## 6. Sessão hospedada pelo app, do início ao fim (M5)

Usuário: no app, **Novo projeto** → escolha `C:\Users\igord\abajur-teste` → inicie uma sessão hospedada com `/techlead` e o mesmo pedido pequeno. Conduza **só pelo app**: responda o questionário no formulário, aprove o plano, aprove ou negue um cartão de permissão. Não abra o app Claude nem o terminal.
Conferir: o chat mostra a conversa; perguntas viram formulário; aprovações e permissões viram cartões; a cena mostra os agentes como no passo 4; ao final o app marca "concluída" e o arquivo pedido existe na pasta do projeto. Se o login do Claude Code não for aceito pelo SDK (risco do PLANO §17), registre a mensagem exata: é achado para o lead-backend, não falha do usuário.
Prints: `passo-6a-questionario.png`, `passo-6b-permissao.png`, `passo-6c-conclusao.png`.
**M4 em sessão hospedada:** numa segunda sessão hospedada curta, pausar, retomar e parar pelo botão (prints `passo-6d-*.png`).

## 7. Replay e métricas (conferência rápida)

Abra o replay da sessão do passo 4: a linha do tempo anda, o seek não trava, e o último evento bate com o fim da sessão. Abra Métricas: tokens e tempo do projeto de teste aparecem (se o transcript não for legível, o painel deve dizer "indisponível", sem erro). Prints: `passo-7a-replay.png`, `passo-7b-metricas.png`.

## 8. Desinstalar (hooks e app)

1. Usuário: Configurações → Hooks → **Desinstalar**. Conferir a mensagem e que um **novo backup** foi criado.
   Techlead: `E2E real:post-uninstall -- --hooks-only`.
2. Usuário: feche o app e desinstale pelo Windows (Configurações → Aplicativos). Escolha **manter** os dados (ou remover; diga ao techlead qual).
   Techlead: `E2E real:post-uninstall -- --expect-data kept` (ou `removed`).
Esperado: `U1` nenhuma entrada nossa · `U2` settings.json **idêntico byte a byte** ao de antes (ou "igual salvo formatação", aviso aceitável; qualquer `FAIL` lista os caminhos de chave diferentes, sem valores) · `U3` backups datados mantidos · `U4` spool parou de crescer (sessões antigas abertas só param ao reiniciar) · `U5` nenhum processo do app · `U6` pasta do app removida · `U7` dados mantidos/removidos como escolhido.
Prints: `passo-8a-desinstalador.png`, `passo-8b-apps-instalados.png`. Abra uma sessão nova do `claude` no projeto de teste: ela deve rodar normalmente, sem aviso de hook.

## 9. Plano de reversão (se algo der errado em qualquer passo)

Quando usar: o `settings.json` ficou diferente do esperado, o Claude Code mostra "Settings Warning" ou erro de hook, ou a desinstalação falhou.
1. Usuário: feche todas as sessões do Claude Code e o app.
2. Techlead: veja o que seria restaurado (dry-run é o padrão):
   ```
   E2E real:restore
   ```
   Ele lista os backups datados de `%LOCALAPPDATA%\Escritorio\backups\` e marca o que tem os mesmos bytes do "antes". Confirme o nome com o usuário.
3. Aplicar: `E2E real:restore --apply` (ou `--apply --backup settings-AAAA-MM-DDTHH-mm-ss-SSSZ.json`). O script copia o arquivo atual para `settings-before-restore-<hora>.json` (a restauração também é desfazível), grava o backup por cima de forma atômica e confere o SHA-256 (`R4` PASS).
4. Conferir: `E2E real:post-uninstall -- --hooks-only` (`U1` e `U2` PASS). Abra o `claude` no projeto de teste e confirme que não há aviso.
5. Manualmente, sem script: copiar o arquivo do backup para `%USERPROFILE%\.claude\settings.json` (ou `%CLAUDE_CONFIG_DIR%`) é equivalente. Os backups ficam até 20 por padrão.
6. Se nem isso resolver: apagar a chave `hooks` do `settings.json` à mão deixa o Claude Code sem os nossos hooks; avise o techlead e guarde os JSON de evidência.
Registre o que aconteceu em `docs/qa/evidencias/<data>/validacao-real/incidente.md` (passo, mensagem exata, o que foi restaurado).

## 10. Fechamento (techlead e lead-qa)

Cada meta vira uma linha no relatório `docs/qa/relatorio-validacao-real-<data>.md`: meta → passo → resultado → evidência (print/JSON) → veredito. M6 vem da janela de testes (`E2E window:all`), não desta sessão. Achados no formato do PROTOCOLO §8. Resultado sem evidência não conta.

## Anexo A — Resumo dos scripts

| Script (`E2E ...`)              | Quando        | Lê/escreve o ~/.claude real?                      | Saída 0 significa                    |
| ------------------------------- | ------------- | ------------------------------------------------- | ------------------------------------ |
| `real:pre`                      | passo 1       | só lê; grava foto em `%LOCALAPPDATA%\Temp`        | pronto para instalar                 |
| `real:post-install`             | passos 3 e 4  | só lê                                             | hooks, manifesto, backup e spool OK  |
| `real:metrics --mode ...`       | passo 5       | só lê (banco em modo somente leitura)             | dentro das metas                     |
| `real:post-uninstall`           | passo 8       | só lê                                             | settings.json restaurado             |
| `real:restore [--apply]`        | passo 9       | **escreve só com `--apply`** (com cópia de segurança) | restaurado e verificado          |
| `window:all`                    | PC liberado   | não toca (E2E usa sandbox)                        | janela de testes visuais completa    |

Opções comuns: `--dry-run`, `--claude-dir`, `--data-dir`, `--app-dir`, `--state-dir`, `--evidence-dir` (para ensaiar contra pastas temporárias).

## Anexo B — Cobertura de segurança da janela de testes (gate de segurança, §10.3)

A janela (`window:all`) ganhou os passos `security`, `sec-packaged` e, com `--with-scanners`, `scanners`. O resumo da janela (`resumo-<data>.md`) repete esta tabela com o resultado de cada passo. Um SR só passa de NAO_VERIFICADO a ATENDIDO com o passo verde **e** a evidência lida pelo lead-seguranca.

| SR | Onde é provado | Passo da janela | Observação |
| --- | --- | --- | --- |
| SR-079 | `specs/security/electron-hardening.spec.ts`: `typeof process/require/module` indefinidos, janela fora da fábrica (`sandbox:false`, `nodeIntegration:true`, `sandbox:true` sem fábrica) destruída, `<webview>` sem WebContents | `security` | janelas de teste com `show:false` |
| SR-086, SR-134 | `packaged/inspect.spec.ts`: `--inspect-brk=9229`, `--inspect-brk-node=9229`, `--inspect`, `--inspect-wait`, `--remote-debugging-port/pipe`, `--js-flags`, `--no-sandbox`, `--disable-web-security` saem com código 1 em até 3 s e a 9229 não abre; 9 fuses; `ELECTRON_RUN_AS_NODE` | `sec-packaged` | precisa do instalador da O4-IN-02 (`apps/desktop/release/release/win-unpacked/Abajur.exe` ou `E2E_PACKAGED_EXE`); sem ele o passo é registrado como NAO_DISPONIVEL |
| SR-105, SR-108, SR-154 | `specs/security/xss.spec.ts` (36 vetores em prompt, briefing, comando, arquivo `.svg`, relatório, erro) e `hosted-cards.spec.ts` (pergunta, plano, fala do TechLead) | `security` | sentinela `window.__xss`, auditoria do DOM e monitor de requisições |
| SR-107 | `specs/security/hosted-cards.spec.ts`: Trojan Source, ANSI, largura zero, comando de 5 000+ caracteres com "+N caracteres" | `security` | usa o SDK de roteiro (QA-211) |
| SR-116, SR-162, SR-163 | `specs/security/canary.spec.ts`: tripwire compilado; corpus de 67 positivos em banco, logs, IPC e DOM; 10 linhas `redact_failed` | `security` | o binário do hook é coberto pelo `cargo test` (`observe.rs`); a flag de teste do redact (SR-163) não existe: `test.fixme` |
| SR-119 | `specs/security/csp-screens.spec.ts`: 3 fixtures x todas as telas, 0 violações de CSP | `security` | |
| gitleaks, OSV, Syft, Trivy, `cargo audit` | `real/scanners.ts` | `scanners` (`--with-scanners`) | só os que estão no PATH; offline por padrão; `--scanners-network` só com autorização do usuário |
