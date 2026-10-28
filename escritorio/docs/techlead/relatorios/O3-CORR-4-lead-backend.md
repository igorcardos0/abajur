STATUS: APROVADO_COM_RESSALVAS
Tarefa: O3-CORR-4 (CORRECAO de QA-240 e QA-230, ALTA) | Lead: lead-backend | Data: 2026-10-28 18:25 a 19:10

Ressalva única: o F1-B2 e o `fixme` de QA-230 do F4 rodam no app empacotado, que pede o build novo (proibido nesta
tarefa: o lead-infra está montando). Os dois cenários estão reproduzidos e verdes no runtime real em Node puro
(mesma composição `startRuntime`, ingestor em worker, sem Electron), com prova de que falham no código antigo.

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| (nenhum) | CORRECAO: feita por mim, como pede a regra de ouro | — |

## Diagnóstico

### QA-240: a causa real não é a "causa provável" (as duas foram corrigidas)
Contei a fixture `landing-pequena` contra o cenário do F1-B2 (script no scratchpad, nada versionado):
- os eventos 0..241 têm exatamente **161 eventos de hook** (o `halfway` do teste) e nenhum `usage`: a 1a abertura fecha
  antes do primeiro tick do leitor (1 s), que portanto não leu nada;
- dois subagentes têm `agent_start` **e** `agent_end` dentro de 0..241: `aaee43fc6826a4421` (índices 4 e 18, **4** usage)
  e `a8f39402e30950b90` (92 e 241, **47** usage). **4 + 47 = 51**, exatamente o que falta (1128 - 1077);
- o leitor só aprende caminhos de transcript pelo `onIngested`, que publica **só eventos inéditos** (duplicata nunca é
  rebroadcast). Na 2a abertura o arquivo principal e o `ac1b8d1b4de05b026` são anunciados de novo por eventos >= 242 e
  lidos do zero; os dois subagentes não aparecem em nenhum evento novo e nunca mais são seguidos. Perda permanente,
  determinística (8 de 8 do QA), igual na 3a abertura.

A hipótese do QA/techlead (checkpoint gravado no `stop()` antes do ack) **não** explica o F1-B2: no fechamento limpo o
`ingest.stop()` descarrega o lote depois do `transcripts.stop()`; se fosse ela, faltariam também os 28 + 18 usage do
principal e do `ac1b8d`. Mas ela é um defeito real e latente: o checkpoint do leitor andava (timer de 2 s ou `stop()`)
sem saber se o banco gravou, então um ingestor que não grava no fechamento (banco ocupado, disco cheio, worker
desistiu, tempo esgotado) ou uma queda depois do timer perdiam `usage` para sempre. Corrigi as duas.

### QA-230
Confirmado: `setSessionLiveState` sem chamador; o host do SDK avisa pedido (`interaction`) e fim (`interaction_resolved`
answered/denied/expired/aborted/session_closed; e o fim da sessão hospedada), mas nada chegava em `needs_attention`.

## Correções feitas pelo lead
QA-240 (leitor de transcripts e ingestor):
- `apps/desktop/src/main/transcripts/followed-store.ts` (novo): conjunto de arquivos seguidos persistido em
  `<dataDir>\transcripts\followed.json` (caminho como anunciado, sessão, agente, pasta do projeto, se terminou), escrita
  atômica, validação zod estrita na leitura, arquivo corrompido vai para `.corrupt`.
- `apps/desktop/src/main/transcripts/reader.ts`: (1) grava o conjunto ao seguir um arquivo novo (no fim do `observe`,
  raro e atômico) e ao tirar um arquivo; no `start()` segue de novo cada entrada, passando o caminho outra vez pela
  política SR-044 (entrada adulterada fora de `projects\` é recusada antes de qualquer leitura); (2) checkpoint só depois
  da confirmação: cada leitura vira um "avanço" que só move o offset (`committed`) quando `submitAndConfirm` resolve
  `true`; `false`, rejeição ou 60 s sem resposta devolvem o cursor ao offset confirmado (relê; o banco descarta o
  repetido pelo `dedup_key` de `usage`); (3) `stop()` drena: espera o tick em andamento e a confirmação dele (até 5 s, o
  fechamento inteiro tem teto de 20 s) e só então grava; o que não foi confirmado fica para a próxima abertura;
  (4) recuo de até 30 s entre ticks enquanto o ingestor não grava (não relê 4 MiB por segundo contra ingestor parado).
- `apps/desktop/src/main/ingest/service.ts`: `submitAndConfirm` nas duas fachadas, sobre os acks cumulativos que o
  motor já emitia (`Confirmations`): `true` só depois do commit (ou de descartar evento inválido, que retentar não muda);
  `false` em back-pressure, parado/parando, worker desistiu (`failAll`) e no fim do `stop()` para o que não foi
  confirmado. No worker o pedaço não confirmado é reenviado ao worker reiniciado (RNF-03) e a confirmação continua valendo.
- `apps/desktop/src/main/ingest/engine.ts`: `submit()` devolve quantos eventos caíram por back-pressure (antes eram
  confirmados como os inválidos, o que mentiria para o leitor no modo inline).
- `apps/desktop/src/main/ingest/checkpoint-store.ts`: `writeFileAtomic` extraído de `saveCheckpoints` (mesmo código).
- `apps/desktop/src/main/ingest/index.ts`: `createIngestService` devolve `IngestServiceImpl` (membros novos obrigatórios).
- `apps/desktop/src/main/ipc/runtime.ts`: o leitor recebe `submitAndConfirm` do ingestor; ordem de fechamento mantida
  (leitor drena com o ingestor ainda vivo, ingestor por último).

QA-230 ("Precisa de você" da sessão hospedada):
- `apps/desktop/src/main/ipc/needs-attention.ts` (novo): por sessão, ACENDE com o primeiro pedido pendente e APAGA com o
  último (respondido, negado, expirado, abortado, sessão fechada, `status` ended/stopped, `exited`, `fatal`). Escritas
  serializadas por sessão e coalescidas (só o último valor desejado é gravado); sessão ainda sem linha no banco
  (primeiro evento na janela do lote) é gravada quando o ingestor a reporta; falha é retentada (1, 2, 4, 8, 16 s).
- `apps/desktop/src/main/ingest/queries.ts`: `setNeedsAttention` (chama `setSessionLiveState`, devolve `applied`) e
  `clearHostedAttention` (no arranque nenhuma sessão hospedada está viva: apaga a marca que uma queda tenha deixado; só
  `origin = 'hosted'`). Expostos em `IngestService` (não em `DataQueries`: nenhum handler do renderer os alcança).
- `apps/desktop/src/main/ipc/runtime.ts`: rastreador alimentado pela assinatura do host (a mesma que segue viva durante
  `bridge.dispose()`, então o cartão negado no fechamento apaga a marca) e pelo `onIngested`; `clearHostedAttention` no
  arranque; `flush()` limitado a 2 s antes de `ingest.stop()`.
- `apps/desktop/src/main/ipc/register.ts` e `types.ts`: `IpcRegistration.notifySessionsChanged` (opcional), que reusa o
  agrupamento de 250 ms do `onSessionsChanged`; o renderer já refaz `listSessions` com ele, então título "(1) …",
  contador da barra e cartão do prédio acendem e apagam sem mudança no frontend.

## Evidências finais
Testes novos (19): `transcripts/reader-durability.test.ts` (6), `ipc/e2e/transcripts-restart.e2e.test.ts` (1, o F1-B2 no
runtime com a fixture real), `ingest/confirm.test.ts` (5), `ipc/needs-attention.test.ts` (5),
`ipc/e2e/hosted-needs-attention.e2e.test.ts` (2, host real em processo + SDK falso + resposta pelo IPC).
- Reprodução antes/depois (arquivo antigo via `git show HEAD:` temporário, restaurado e conferido com `cmp`):
  - `transcripts-restart.e2e.test.ts` no `reader.ts` antigo: **`expected 1077 to be 1128`, 3 de 3**; no novo: 1128, 6 de 6
    seguidas (junto com os 6 de durabilidade) e nas execuções completas abaixo;
  - `reader-durability.test.ts` no `reader.ts` antigo: 6 de 6 falham pelo motivo certo (sem conjunto persistido, leitura
    recusada nunca relida, `stop()` sem esperar a confirmação); no novo: 6 de 6;
  - `hosted-needs-attention.e2e.test.ts` no `runtime.ts` antigo: 2 de 2 falham (a marca nunca acende); no novo: 2 de 2.
- `pnpm --filter @escritorio/desktop lint` → limpo (0 avisos). `pnpm --filter @escritorio/desktop typecheck` → limpo
  (`tsc --noEmit` e `-p scripts`).
- `pnpm --filter @escritorio/desktop test -- --maxWorkers=4` → **3 execuções verdes**: 125 arquivos passaram, 2 pulados;
  **2140 testes passaram, 2 pulados**, exit 0 (64 s cada). A 1a antes do ajuste final dos limites de fechamento
  (`STOP_WAIT_MS` 10→5 s, flush de 2 s), a 2a e a 3a depois dele, seguidas, com lint e typecheck de novo limpos.
- Sem build. Nada tocado em `apps/desktop/scripts`, electron-builder, `tests/e2e` ou `~/.claude` (todo teste usa pasta
  temporária, `CLAUDE_CONFIG_DIR` temporário). Nenhum commit (os arquivos da infra em andamento na árvore não são meus).

## Contratos publicados/alterados
- `packages/contracts` (IPC): **sem mudança**. O renderer não muda.
- Portas internas (só membros opcionais): `IngestService.submitAndConfirm/setNeedsAttention/clearHostedAttention`,
  `TranscriptReaderOptions.submitAndConfirm`, `IpcRegistration.notifySessionsChanged`. `Engine.submit` devolve `number`.
- Protocolo main↔worker do ingestor: `QUERY_METHODS` ganhou `setNeedsAttention` e `clearHostedAttention` (mesmo
  bundle dos dois lados, sem troca de versão).
- Arquivo novo de dados: `%LOCALAPPDATA%\Escritorio\transcripts\followed.json` (no máximo 256 entradas; os caminhos já
  estavam nas chaves de `checkpoints.json`; protegido pela DACL da raiz, SR-012).

## Pendências, riscos e dependências de outras áreas
- **lead-qa (após o build do lead-infra)**: F1-B2 10x; tirar o `.fixme` do teste "passo 8: com pedido pendente, título
  (1) loja · Abajur…" (QA-230) em `tests/e2e/specs/flows/f4-novo-projeto-hospedado.spec.ts` e rodá-lo; a suíte 2x. Não
  editei a spec do QA. O passo 8-9 já existente segue válido: com o cartão pendente o título passa a "(1) loja · Abajur" e
  volta a "loja · Abajur" depois da resposta (o `toHaveTitle` final espera).
- **lead-seguranca (informativo)**: `followed.json` é entrada lida no arranque; validação estrita + política SR-044 antes
  de qualquer leitura, teste de entrada adulterada fora de `projects\`. Sem dado novo além de caminhos já guardados.
- **lead-infra (informativo, nada a mudar)**: `followed.json` fica em `%LOCALAPPDATA%\Escritorio\transcripts\`, que o
  desinstalador já apaga inteiro quando o usuário escolhe apagar os dados (`installer.nsh`, "os transcripts").
- Segue aberto (fora do escopo): QA-232 ("(sem projeto)" no aviso), QA-233, QA-236, QA-118 e as demais MEDIA.
