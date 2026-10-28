STATUS: BLOQUEADO (gate de qualidade segue REPROVADO: os 5 ALTA do ciclo 1 fecharam, mas a reverificação achou 2 ALTA novas e 7 MEDIA)
Tarefa: O3-QA-01 reverificação do ciclo 2 | Lead: lead-qa | Data: 2026-10-28 14:46 a 16:45 | Modelo do sub: Sonnet 5.5

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| qa-e2e-visual-a11y (O3-QA-01R.1) | F4 passos 8 a 17 com `ESCRITORIO_TEST_SDK_SCRIPT` + F2b (QA-101 ponta a ponta) | CONCLUIDO. 9 testes novos dos passos 8-17, 5 `fixme` justificados, 2 testes F2b. Briefing: `docs/techlead/tarefas/O3-QA-01R.1-qa-e2e-visual-a11y.md`; relatório: `docs/techlead/relatorios/O3-QA-01R.1-qa-e2e-visual-a11y.md` |
Reverificação dos itens corrigidos, remoção dos `test.fail` e correções de código de teste: feitas por mim. Não acionei os outros dois subs (nada novo a escrever em unitário/carga).

## Build e ambiente (pedido do techlead)
- `pnpm verify:build` às 14:46: STALE (sem carimbo; fonte `dist.ts` mais nova que a saída). Conferi processos (turbo/next/tsdown/cargo: nenhum) e `electron:lock status` (livre). Fiz **1** build da raiz: `NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1 pnpm build` (BelowNormal), 14:47 a 14:48, exit 0, carimbo `a5e6555247` / fontes `f7c9121d2e7a` (906 arquivos).
- Depois do build, outros leads editaram o fonte (`delivery-confirm.ts` 14:49; depois `window.ts`, `webcontents-guard.ts`, `rules.json`, scripts) e entraram os commits `46e7696`, `c4b3f72`, `2bc8933`. `verify:build` agora diz STALE só por isso. SHA-256 dos 4 artefatos iguais aos do carimbo (`dist/main/index.mjs` `53d1d8ea6bf7...`), então tudo abaixo vale para o build `a5e6555` de 14:48, **não** para `46e7696`/`2bc8933` (exigem novo build na próxima rodada).
- E2E sempre por `pnpm electron:lock run --owner lead-qa-reverif` (esperei o lock do `o4-in-02.2` duas vezes), janela oculta, retries 0, sem fps. `~/.claude` nunca tocado (guard `zz-isolation-guard` verde em todas as execuções).

## Veredito por ALTA do ciclo 1
| ID | Veredito | Evidência |
|---|---|---|
| QA-101 `unconfirmed` | FECHADO | `delivery-confirm.test.ts` no conteúdo do commit `a5e6555`: 22/22, 2 execuções (a árvore já tinha a edição da segurança e 2 testes antigos falhavam nela; rodei a versão commitada em cópia temporária, removida). Ligado em `ipc/runtime.ts:306`. Ponta a ponta (novo, F2b): sem `tool_use_id` vira "não confirmada" em 233 e 342 ms; com id que o spool nunca mostra, em 60.582 e 60.228 ms; mensagem cujo id o spool grava segue "Entregue". 2 execuções verdes |
| QA-102 trilha das 16 ações | FECHADO | `privileged-actions.test.ts` varre `IPC_CONTRACT` (falha se um handler privilegiado não grava) e usa o ControlApi real; 140 testes dos 9 arquivos do IPC/controle verdes 2x (menos o confirmador, ver acima). No app real a trilha agora mostra a tentativa cancelada e a confirmada (ajustei o F3, abaixo) |
| QA-103 instalador | FECHADO | `packages/hooks` installer/backup/mask: 85/85 2x; cobertura installer 96,7 % linhas / 94,8 % ramos (era 89,6/79,9), backup 100/96,2. **Mutação própria**: 3 mutantes na verificação pós-escrita (`protected keys changed`, `rest of the file`, `written file is empty` devolvendo ok) mortos por 5, 2 e 1 testes. Arquivo restaurado (diff vazio) |
| QA-213 axe link-in-text-block | FECHADO | axe dos 3 estados de Métricas verde; `test.fail` removido; `screens.spec.ts` 12/12 3x |
| QA-221 navegação por clique | FECHADO | `nav-links.spec.ts` 2/2 nas 3 execuções completas; todos os fluxos que navegam por clique voltaram a passar |

## MEDIAs reverificadas
- No app real (E2E, build de 14:48), os `test.fail` passaram a "esperado falhar, mas passou" e **removi** os 11: QA-216 (foco ao fechar o painel), QA-219 (A-10 métricas e novo projeto: sem rolagem horizontal, alvos 24 px), QA-213 x3, QA-202, QA-201, QA-204 (2ª parte, `onSessionsChanged`, agora verde), QA-210 (Reparar hooks), QA-212 (log do main sem erros). Mantidos por continuarem falhando: QA-203 (Home da cena) e QA-218 (PageUp/PageDown).
- Unitários, 2 execuções iguais: desktop 637 passaram/1 pulado (QA-106 ctl-key, QA-115 window/security, QA-121, QA-122 pin-hook, QA-210/211/212 hooks-config/session-host/ipc-gate, QA-214 supervisor-stall, QA-112 literais); contracts 568; office-engine 256 (QA-107/108/110); web 1027 (QA-111 approve-guard etc.); core: ver "Pendente" abaixo.
- QA-104/105 (core): resultado do core abaixo. QA-109 (Rust) aceito pelo relatório do backend (126 testes), não rodei de novo. QA-302/306 (infra): `verify:build` e `electron:lock` funcionam e foram usados; o carimbo exige que ninguém edite o fonte depois do build, o que não se sustenta com leads em paralelo (sugestão: `verify:build` dizer QUAIS arquivos mudaram).
- **Não reverificados**: QA-220 (baselines visuais da cena: nenhuma baseline aceita ainda; fica para a janela de testes) e QA-118 (PARCIAL declarado pelo backend: testes antigos de tempo real do desktop não reescritos). QA-118 é MEDIA aberta; peço ao techlead decidir (risco aceito ou 1 ciclo).

## F4 passos 8 a 17 e F2b (resultado do sub, conferido por mim)
F4: 13 passaram + 5 `fixme`, F2b 2 passaram; **2 execuções minhas seguidas** (2,6 e 2,5 min) mais as 2 do sub, todas verdes, 0 flaky. Zero `waitForTimeout`, `force`, `skip` (rg). Lint e typecheck do e2e limpos.
| Passo | Teste | Estado |
|---|---|---|
| 8-9 pergunta | passos 8-9 | verde 2x |
| 10 plano / pedir mudanças | passo 10 | verde 2x |
| 11 trava de 700 ms | passo 11 (resposta no mesmo tick = `CARD_TOO_RECENT`, determinístico) | verde 2x |
| 12 C1 / regra de sessão / settings intactos | passo 12 | verde 2x |
| 13 uma vez / negar / atalhos | passo 13 | verde 2x |
| 14 canal seguro | passo 14 (5 códigos) | verde 2x; o caminho "cartão recarrega" fixme (QA-233) |
| 15 `allow_session` sem C1 | passo 15 | verde 2x |
| 16 expiração | passo 16 (prazo curto) | verde 2x; aviso de 5 min fixme (QA-231) |
| 17 fechar com pendentes | passo 17 | verde 2x; reabrir fixme (QA-235) |
| 8 contador/título/prédio, aviso com projeto | 2 testes | fixme (QA-230, QA-232) |
Desvios aceitos: o console não mostra `afterAllow`/`afterDeny` (L-09), então a prova do que o roteiro recebeu é a linha do tempo; no passo 15 o C1 sempre aparece (SR-076, correto), e o teste prova "sem efeito sem confirmar o C1".

## Correções que fiz no código de teste (pedidos da regra de ouro)
- Removi os 11 `test.fail` (acima) e atualizei comentários.
- `f3-pausar-retomar-parar.spec.ts` (C7): a trilha do QA-102 passou a registrar a tentativa cancelada ("Parada · cancelada") além da confirmada; o localizador único quebrava em modo estrito. Agora espera 2 linhas, 1 de cada.
- `helpers/a11y.ts`: `scanWithAxe` espera por estado (`document.getAnimations()` sem animação finita rodando) antes do axe. Motivo: `color-contrast` em `.bg-button-danger-bg` apareceu 1 vez em 3 execuções logo depois de abrir o painel do agente (transição de entrada misturando cores). `screens.spec.ts` 12/12 em 3 execuções depois do ajuste. Não prova a causa, mas é o padrão correto (esperar estado estável).
- `tests/e2e/README.md`: linha dos fluxos atualizada.

## Suíte completa (flows + a11y + smoke + guard), build 14:48
| Execução | Resultado |
|---|---|
| 1 (antes de remover os test.fail) | 90 passaram, 12 "falharam" (11 eram "esperado falhar, mas passou" e 1 era o F3/C7 acima) |
| 2 | 101 passaram, 5 fixme, **1 falha: F1-B2** |
| 3 | 100 passaram, 5 fixme, 2 falhas: F1-B2 e o axe acima (corrigido) |
A suíte **não ficou verde 2x seguidas** por causa do F1-B2, que é defeito de produto (abaixo), não instabilidade do teste.

## Achados abertos (formato PROTOCOLO §8)

### QA-240 — Reinício com backlog no spool perde eventos de forma permanente (intermitente)
- Severidade: ALTA (RNF-03, "0 perdidos") | Área responsável: lead-backend (ingestor) | Local: `apps/desktop/src/main/ingest/**` (leitura do spool no arranque)
- Reprodução: em `tests/e2e`, `pnpm --dir ../.. electron:lock run -- pnpm --dir tests/e2e exec playwright test specs/flows/f1b-pipeline-real.spec.ts -g F1-B2` repetido. Falhou 1 de 3 e depois 2 de ~12 em execução isolada, e 2 de 3 na suíte completa. Cenário: app fechado com 161 eventos, o spool recebe as linhas 100 a 241 de novo (duplicata) e o resto do arquivo, o app reabre.
- Esperado × obtido: sessão com 1.128 eventos em menos de 1 s (observado em 8 de 10 execuções, 0,03 a 0,65 s) × trava em 1.077 ou 1.081, estável por 30 a 90 s, `ingest: live`, `pendingEvents: 0`. Uma terceira abertura do app no mesmo sandbox continua em 1.081: o dado não é relido, a perda é permanente.
- Evidência: erro `Expected 1128 / Received 1077` idêntico nas duas falhas da suíte; sondas temporárias (apagadas) com a série de contagens e a 3ª abertura.
- Correção sugerida: checkpoint do spool avançando além do que foi gravado (batch confirmado antes do commit?) ou corrida entre a leitura do backlog e o monitor de cauda; o desktop `ingest/` foi alterado em `a5e6555` (watchdog/QA-214), vale começar por aí. Não sei se é regressão do ciclo 2: o F1-B2 estava verde 2x no build das 06:41.

### QA-230 — "Precisa de você" nunca acende (título, barra, prédio) em sessão hospedada
- Severidade: ALTA (RF-19, F4 passo 8) | Área: lead-backend (main/db), conferir com frontend | Local: `packages/db/src/repos/sessions.ts:230` `setSessionLiveState` sem nenhum chamador em `apps/`; nada escreve `needs_attention`
- Reprodução: F4, teste `fixme` do passo 8 (tirar o `.fixme`), ou qualquer sessão hospedada com cartão pendente. Confirmei por `rg`: zero chamadores fora de teste.
- Esperado × obtido: "(1) loja · Abajur", "1 sessão precisa de você" e "Precisa de você · 1 pergunta" no prédio × nada.
- Correção sugerida: o main marca `needsAttention` ao chegar e ao resolver cada `PendingInteraction`.

### Demais (detalhe no relatório do sub, `O3-QA-01R.1-qa-e2e-visual-a11y.md`)
- QA-231 MEDIA frontend: não existe o aviso de "5 min restantes" no cartão (SR-095, WCAG 2.2.1).
- QA-232 MEDIA backend: aviso de sessão hospedada sai como "(sem projeto)" (`notifier.ts:347`).
- QA-233 MEDIA backend: falta gancho no SDK de roteiro para mudar o input de um pedido já exibido (caminho "O pedido mudou…" só em unitário).
- QA-234 MEDIA frontend+backend: "Negar" está livre nos 700 ms, mas o main devolve `CARD_TOO_RECENT`; decidir o contrato (negar sempre disponível × trava).
- QA-235 MEDIA frontend: ao reabrir, a sessão encerrada não mostra os pedidos ("A sessão terminou antes da resposta.") nem o texto de encerrada.
- QA-236 MEDIA backend (plausível por leitura, não visto na tela): com a janela de teste oculta o app dispara notificações reais do Windows.
- QA-237 BAIXA qa: estratégia §4.4 diverge do produto em 3 pontos (texto).
- Aceitos pelo techlead (BAIXA): QA-113, 116, 117, 119, 120, 205, 208, 209 e os demais BAIXA do ciclo 1.

## Veredito do gate
**REPROVADO (BLOQUEADO).** Bloqueiam: QA-240 e QA-230 (ALTA, backend); MEDIA abertas QA-231, 232, 233, 234, 235, 236 e QA-118 (parcial); QA-220 não reverificado. Fechados: QA-101, 102, 103, 213, 221 e as MEDIAs 104-112, 115, 121, 122, 201, 202, 204, 210, 212, 214, 216, 219 no escopo medido.
Para aprovar na próxima rodada: (1) backend corrige QA-240 e QA-230; (2) um novo build da raiz com ninguém editando; (3) reverificação só do F1-B2 (repetido 10x, 0 falhas), F4 fixme de QA-230/232 e a suíte completa 2x.

## Pendente / riscos
- Resultados do `packages/core` (2 execuções, inclui `redos.test.ts` 243 regras e sentinela de orçamento) entram no resumo final se terminarem; o orçamento exato é `test:budget` da janela.
- Visual (baselines), carga e RNF-04 seguem para a janela de testes, não foram tocados. Não medi fps.
- Nada de produto alterado por QA. Nenhum git add/commit feito por mim. Os spec/helper novos do sub (F4, F2b, hosted-script) e minhas edições ficam sem commit na árvore para o techlead commitar.

## RETOMADA (2026-10-28 18:00 a 18:20, após a pausa) - veredito final desta rodada
Mesmo build da rodada anterior (`a5e6555`, 14:48; `verify:build` = STALE por edições posteriores do infra e do backend; rodei assim mesmo, como pedido; SHA-256 dos 4 artefatos iguais ao carimbo). Nenhum build feito por mim; `electron:lock` e janela oculta em tudo; `~/.claude` intacto; fps não medido. Nenhum commit de produto novo desde a rodada (`git log` parado em `e7fa9c8`), então os achados abertos continuam abertos.

**Veredito: REPROVADO (BLOQUEADO).** Bloqueiam por regra do techlead (CRITICA/ALTA/MEDIA): QA-240 e QA-230 (ALTA, backend) e as MEDIA QA-231, 232, 233, 234, 235, 236 e QA-118 (parcial). Os 5 ALTA do ciclo 1 (QA-101, 102, 103, 213, 221) e as MEDIA 104-112, 115, 121, 122, 201, 202, 204, 210, 212, 214, 216, 219 seguem FECHADOS.

### O que refiz nesta retomada
| Item | Resultado |
|---|---|
| Unitários no HEAD (`delivery-confirm` 28 + `privileged-actions` + guarda + janela = 121; `packages/hooks` 315) | verdes (SEC-064/065 do ciclo 3 não quebraram o QA-101/102/103) |
| Suíte E2E completa (default do `playwright.config`, 6,5 min, 1 worker, retries 0): 140 passaram, 13 pulados, 19 falharam | 9 = `visual` sem baseline (QA-220, janela de testes); 1 = F1-B2 (QA-240); 9 = specs de segurança novos (commit 57ebfec), todos **defeitos do próprio spec**, corrigidos por mim abaixo |
| F4 passos 8 a 17 e F2b | verdes nesta suíte (e 2 vezes na rodada anterior); 5 `fixme` (QA-230/231/232/233/235) seguem como cobrem os achados |
| `specs/security` depois das correções de spec | 47 passaram, 1 pulado (inclui o canário SR-162/163: 0 trechos no banco, logs, IPC e DOM) |
| `tsc` e `eslint` do e2e | limpos |

### Correções que fiz em código de teste (regra de ouro)
1. `helpers/hostile.ts`: "document.baseURI changed" comparava com a URL da 1a página; com a navegação por clique funcionando (QA-221) a URL muda a cada rota. Passou a exigir `baseURI === document.URL` (continua pegando `<base>` injetado). Destravou 4 specs (hosted-cards x3, xss x2).
2. `helpers/hostile-data.ts`: `TROJAN_ESCAPES` exigia `⟨U+001B⟩`, mas o produto remove a sequência ANSI inteira (`stripAnsi`, decisão documentada) e o próprio teste confere que `[8m`/`[2K` somem. Tirei o ESC. Divergência de texto: o threat model RD-04/SR-107 diz "exibidos como escapes visíveis"; o produto mostra o texto escondido e não o ESC (BAIXA, texto, aceita).
3. `specs/security/xss.spec.ts`: abre a seção "Arquivos" (acordeão fechado) antes de procurar `logo-hostil.svg`.
4. `specs/security/electron-hardening.spec.ts`: `getLastWebPreferences` não devolve `navigateOnDragDrop` quando é o padrão `false`; ausente ou `false` passa, `true` falha.
5. `specs/security/canary.spec.ts`: (a) o minificador grava `máscara` como `máscara`, então o needle do tripwire nunca casava; agora usa a parte ASCII (o tripwire ESTÁ compilado no `out/`); (b) o TechLead não é linha da lista nesta sessão, removido da volta dos painéis; (c) na varredura ao vivo, `LOCK`/`Cookies`/`Cookies-journal` do Chromium (travados com o app aberto) ficam de fora, a varredura com o app fechado continua exigindo tudo lido.
6. Limpei do working tree 9 PNG de baseline que a suíte `visual` gravou sozinha na 1a execução (`git clean` em `screens.visual.spec.ts-snapshots/`; só `predio-vazio-win32.png` é rastreado). Baseline sem revisão do usuário não entra.
Sugestão ao techlead: `window:all` deve rodar `visual` com `--update-snapshots=none` fora do passo de aceitação, para uma suíte comum nunca criar baseline.

### QA-240 atualizado: causa localizada, não é intermitente
Reprodução (build `a5e6555`): `pnpm electron:lock run -- pnpm --dir tests/e2e exec playwright test specs/flows/f1b-pipeline-real.spec.ts -g F1-B2 --repeat-each=8 --workers=1 --retries=0` falhou **8 de 8** (1 de 1 isolado), sempre `1077` em vez de `1128`. Sonda temporária (apagada), mesmo cenário com e sem pausa:
- Sem pausa entre a 1a abertura e o fechamento: 2 de 3 execuções ficam com 1077 (tally: `usage/transcript` 291 em vez de 342; os 786 eventos de hook completos). Faltam exatamente **51 eventos `usage` vindos do transcript**.
- Com 1,5 s de pausa depois do primeiro lote: 1128 (ok). Em ambos a 3a abertura mantém o número: perda permanente.
Causa provável (por leitura, `apps/desktop/src/main/transcripts/reader.ts:331-357` e `:416-424`): `readFollowed` chama `options.submit(...)` sem esperar a confirmação do ingestor e já avança `positions`; `stop()` chama `persist()` e grava o checkpoint do transcript com o que foi só submetido. Em `ipc/runtime.ts:452-463` o leitor para antes do `ingest.stop()`. Fechar o app logo depois de uma rajada deixa o checkpoint do transcript à frente do que o banco confirmou, e a leitura não volta. (O comentário do arquivo assume "o ingestor confirma em ~100 ms".) O spool está correto (os 786 hooks chegam). Efeito para o usuário: tokens e custo de uma sessão ficam permanentemente subcontados se ele fechar o Abajur nos primeiros segundos de uma sessão ativa (RNF-03).
Correção sugerida (backend): gravar o checkpoint do transcript só depois do ack do lote pelo ingestor (ou, no `stop()`, esperar o drenar antes do `persist()`), e não em timer cego de 2 s. Teste que reproduz: o F1-B2 atual (já falha) mais um unitário do leitor com ingestor que confirma tarde.

### Ainda abertos (sem mudança)
QA-230 (ALTA, confirmado de novo: `setSessionLiveState` sem nenhum chamador fora de teste), QA-231/232/233/234/235/236 e QA-118 (MEDIA), QA-220 (baselines, janela de testes). Para aprovar: backend corrige QA-240 e QA-230 e decide as MEDIA com o techlead; novo build limpo (a rodada final do infra serve); reverificação só de F1-B2 x10, dos `fixme` de QA-230/232 e da suíte completa 2x.

