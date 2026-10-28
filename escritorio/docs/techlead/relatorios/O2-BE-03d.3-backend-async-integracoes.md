STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O2-BE-03d.3 | Agente: backend-async-integracoes

(Ressalva unica: 1 teste de `ipc/handlers.test.ts` (`openExternal`) falha por causa da falha fechada do SR-081; arquivo de outra frente, alteracao exata na secao "Pendencias".)

## O que foi feito

### SR-047 (watchdog do lote = 8 s)
- `ingest/constants.ts`: vinculo explicito. Novas constantes `DB_BUSY_TIMEOUT_MS = 5_000` (espelho de `BUSY_TIMEOUT_MS` do `@escritorio/db`) e `BATCH_JOB_LIMIT_MS = 8_000`, usada em `JOB_LIMIT_MS.batch`; comentario com a decisao do techlead e o porque. Nao importei `@escritorio/db` em `constants.ts` de proposito: o arquivo e usado tambem no main (`protocol.ts`, `service.ts`), e o import carregaria o `better-sqlite3` nativo na thread principal. Em troca, o teste trava o espelho contra o valor do pacote e contra o PRAGMA real de uma conexao.
- `ingest/watchdog.test.ts` (novo, 4 testes, ~14 s):
  1. invariante: `JOB_LIMIT_MS.batch === 8_000`, `> busy_timeout`, folga >= 2 s, `HANG_TIMEOUT_MS > batch`.
  2. `DB_BUSY_TIMEOUT_MS === BUSY_TIMEOUT_MS` do pacote e `PRAGMA busy_timeout` de uma conexao aberta por `openDatabase` = esse valor.
  3. limite padrao SEM override (`new WorkerIngestService(opts)` sem `WorkerInternals`): worker travado no lote continua vivo aos 5,5 s (acima dos 2 s do requisito) e e encerrado em `8 s <= t < 10,5 s` (`worker_job_timeout_batch`); o worker seguinte e o real, reprocessa a linha e grava (strike 1 = isolar o lote, nao falha fechada ainda); `worker_restarted`, servico nao para.
  4. falha fechada + continuidade: lote encerrado 2 vezes pelo watchdog -> o worker real sobe com a faixa em strike 2 e grava a linha suspeita so com metadados (`payload_omitted`, `payload_error: 'redact_failed'`), a linha vizinha normal; 0 ocorrencias do conteudo no banco, na timeline e na pasta `ingest/` (SR-061); `worker_crashed` nao ocorre; um evento anexado depois entra (ingestao continua). Aqui so a duracao do limite e encurtada (`jobLimitMs.batch = 600`); o 8 s ja esta provado no teste 3.
- Como o travamento e produzido: um lock nao serve (o SQLite desiste em 5 s com `BUSY` tipado, abaixo dos 8 s; e o proprio ponto do 8 s) e o worker nao tem gancho de teste para lote lento (`beforeBatch` existe no `EngineConfig`, mas `worker/entry.ts` nao o expoe). Usei um worker-fixture gerado em pasta temporaria pelo proprio teste (`workerPath` e opcao publica do servico): nos primeiros spawns responde `init`, declara `busy batch` com a faixa real da linha e bloqueia a thread (`Atomics.wait`); do spawn seguinte em diante importa o `worker/entry.ts` REAL. Watchdog, contagem de strikes, reinicio e gravacao fail-closed sao os de producao. Nenhuma alteracao em `service.ts`/`engine.ts`/`worker*`.

### SR-081 (allowlist do `openExternal`, falha fechada)
- `ipc/external-allowlist.ts` (novo):
  - `DEFAULT_EXTERNAL_HOSTS = ['code.claude.com']`.
  - `isExternalHostAllowed(host, allowlist)`: minuscula so ASCII; host exato ou subdominio; lista vazia (ou sem entrada utilizavel) nega tudo; host nao-ASCII/nao-LDH nega; IP literal (com `:`, `[`, ultimo rotulo numerico ou `0x..`) nunca casa, nem como entrada; host com rotulo `xn--` so casa entrada `xn--` identica; entradas invalidas (`*`, `.x`, com `/`) sao ignoradas; ponto final (`host.`) nega.
  - `isExternalUrlAllowed(href, allowlist)`: `https:` + porta padrao (qualquer porta explicita nega; o parser ja descarta `:443`) + host. A porta entra aqui porque o corpus do EL-05 pede "porta estranha" e `normalizeExternalUrl` nao a trata.
- `ipc/handlers-settings.ts`: removida a `hostAllowed` (lista vazia = passa tudo); usa `isExternalUrlAllowed(url, deps.externalHostAllowlist ?? DEFAULT_EXTERNAL_HOSTS)`. Fora da lista a resposta continua `VALIDATION_FAILED` + `HOST_NOT_ALLOWED` ("copie o link"), sem dialogo e sem `shell.openExternal`. Lista injetada vazia = nega tudo; lista injetada nao vazia substitui o padrao.
- `ipc/external-allowlist.test.ts` (novo, 89 testes): unitarios do casador; corpus de 72 URLs pelo handler real (42 de formato: `file:`, `ms-msdt:`, `search-ms:`, `ms-officecmd:`, `ms-search:`, UNC `\\host\share`, `//host`, `javascript:`, `data:`, `blob:`, `vbscript:`, `http:`, `ftp:`, `https://user:pw@`, `https://code.claude.com@evil.com`, controle/espaco/NUL, 2 100+ caracteres... testadas com lista PERMISSIVA para provar que a negacao vem do formato; 30 de host/porta com a lista padrao: homografo `https://аpple.com`, `xn--` sob host permitido, `docs.anthropic.com.evil.com`, `code.claude.com.evil.com`, imitacoes de prefixo/sufixo, pai/irmao (`claude.com`, `docs.claude.com`), portas 8443/80/22, IPs `127.0.0.1`, `0x7f.1`, `2130706433`, `0177.0.0.1`, `[::1]`, `[::ffff:127.0.0.1]`, `169.254.169.254`, `localhost`, `intranet`, `%2e` embutido, github). Cada URL usa um harness novo (o limite de 10/min do `openExternal` nao mascara negacoes). Criterio: 100 % negadas com `VALIDATION_FAILED`, 0 caixas de dialogo, `shell.openExternal` = 0. Mais: so https+lista chega ao dialogo (URL normalizada em punycode no `detail`), dialogo cancelado = 0 chamadas, "Abrir" = 1 chamada, lista injetada substitui a padrao, lista vazia nega ate `code.claude.com`.
- Duas URLs foram tiradas do corpus de formato por NAO serem maliciosas: `https:code.claude.com` e `https:///code.claude.com` o parser WHATWG normaliza para `https://code.claude.com/`, que o handler mostra no dialogo ja normalizado.

### Hosts da allowlist padrao (justificativa)
Levantamento em `apps/web/src/**` (so leitura): a UI nao tem nenhum link proprio fixo; todo `openExternal` vem de `<MarkdownView onOpenExternal>` renderizando texto de agente (`report-section`, `task-section`, `plan-card`, `question-card`, `techlead-speech`) via `untrusted/open-external.ts`, que trata `HOST_NOT_ALLOWED` como "Copiar link". Nos textos/docs do produto o unico host de destino citado e `code.claude.com` (paginas hooks, settings, env-vars, agent-sdk/permissions, agent-sdk/user-input; ~60 ocorrencias; `ipc/folders.ts` cita `code.claude.com/docs/en/settings-reference`). `api.anthropic.com` aparece so como endpoint de API (nao e link de leitura) e `claude.ai` so como rotulo de login. Portanto: `code.claude.com` (documentacao do Claude Code). Candidatos que NAO entrei por falta de uso real: `docs.claude.com`/`docs.anthropic.com` (redirecionam; o texto do briefing os cita como exemplo), `support.claude.com`. Se o produto passar a linkar algum, e uma decisao explicita do lead (lista de 1 linha).

## Arquivos
- alterado: `apps/desktop/src/main/ingest/constants.ts` — `DB_BUSY_TIMEOUT_MS`, `BATCH_JOB_LIMIT_MS`, decisao do SR-047 registrada
- criado: `apps/desktop/src/main/ingest/watchdog.test.ts` — invariante, limite padrao, falha fechada e continuidade
- criado: `apps/desktop/src/main/ipc/external-allowlist.ts` — allowlist e casador (falha fechada)
- criado: `apps/desktop/src/main/ipc/external-allowlist.test.ts` — unitarios + corpus EL-05
- alterado: `apps/desktop/src/main/ipc/handlers-settings.ts` — `openExternal` usa o modulo (net -8 linhas)

## Verificacao (evidencia)
- `npx vitest run src/main/ipc/external-allowlist.test.ts --maxWorkers=4` -> 89/89 passam.
- `npx vitest run src/main/ingest/watchdog.test.ts --maxWorkers=4` -> 4/4 passam (13,7 s).
- `npx vitest run src/main/ingest src/main/ipc --maxWorkers=4` -> 271 passam, 1 falha: `handlers.test.ts > openExternal` (esperada, ver Pendencias). Os testes de ingest (`worker.test.ts`, RNF-02/03/11) seguem verdes.
- Prova de que os testes falham sem a mudanca:
  - SR-081: restaurei temporariamente o `handlers-settings.ts` original (HEAD) -> 33 testes do `external-allowlist.test.ts` falharam (todo o corpus de host, lista vazia, `HOST_NOT_ALLOWED`); com a minha versao, 0 falhas. Arquivo restaurado e conferido.
  - SR-047: com `BATCH_JOB_LIMIT_MS = 2_000` falham o invariante (`expected 2000 to be 8000`), o espelho (`2000 > 5000`) e o teste do limite padrao ("nao deveria ter `worker_job_timeout_batch` aos 5,5 s"); com `DB_BUSY_TIMEOUT_MS = 9_000` falham invariante e espelho. Constantes restauradas.
  - Os testes 3 e 4 do watchdog (kill + falha fechada + continuidade) exercitam codigo de producao que nao pude mutar (`service.ts`/`engine.ts` fora do escopo); eles falhariam se o servico deixasse de contar strikes (asserts `init_strikes_1`), deixasse de reiniciar, ou o motor gravasse o conteudo. Nao rodei mutacao nesses.
- `npx tsc --noEmit` -> 1 erro, FORA do meu escopo e de outra frente em andamento: `src/main/control/domain/control-state.ts(440,5)` (`sessionStops` ausente). Nenhum erro nos meus arquivos. `npx tsc --noEmit -p scripts` -> limpo.
- `npx eslint <5 arquivos> --max-warnings 0` -> limpo. `npx prettier --check <5 arquivos>` -> limpo.
- Observacao de higiene: ao editar `handlers-settings.ts` com script, o arquivo virou CRLF; reverti para LF (original) e o `git diff --stat` ficou em 4 insercoes/12 delecoes.

## Desvios do briefing
- `constants.ts` espelha o `busy_timeout` em vez de importar `BUSY_TIMEOUT_MS` de `@escritorio/db`: o briefing previa os dois caminhos ("importe se exportada; senao teste"); escolhi o espelho + teste porque `constants.ts` e carregado na thread principal e o import traria o SQLite nativo para ela.
- `isExternalUrlAllowed` tambem nega porta explicita (o briefing lista "porta estranha" no corpus, mas descreve so `isExternalHostAllowed`).
- Worker-fixture para o teste do 8 s (nao existe gancho de lote lento em `entry.ts`/`service.ts`; descrito acima). Se o lead preferir um gancho, o minimo seria `worker/entry.ts` repassar `beforeBatch` por uma variavel de ambiente de teste ao `createEngine`; nao foi preciso.

## Pendencias e riscos
1. **Aplicar pelo lead em `ipc/handlers.test.ts`** (caso `async openExternal()`, linha ~669): trocar `h = setup();` por
   `h = setup({ externalHostAllowlist: ['example.com', 'xn--pple-43d.com'] });`
   O resto do caso fica igual (homografo cancelado com `detail` em punycode; `https://example.com/a?b=1` abre 1 vez). O fluxo equivalente esta coberto e passa em `external-allowlist.test.ts` ("an injected list replaces the default"). O caso `openExternal honours the host allowlist...` (linha ~877) continua verde.
2. **Aplicar pelo lead em `ipc/types.ts`** (comentario de `externalHostAllowlist`, linha ~141, hoje diz "Empty/absent = any https host"): trocar por "SR-081: absent = `DEFAULT_EXTERNAL_HOSTS` (external-allowlist.ts); an explicit empty list denies every host. Only these hosts (and their subdomains), on the default https port, may be opened by `openExternal`, always after the native confirmation that shows the normalized URL."
3. **Texto pronto para o lead-seguranca atualizar o SR-047** (`docs/seguranca/threat-model.md`, linha do SR-047): "...Um watchdog encerra o worker se um lote passar de **8 s** (decisao do techlead de 2026-10-28; ficou em 2 s no rascunho), aplica falha fechada (SR-061) ao lote e recria o worker. O limite fica acima do `busy_timeout` do SQLite (5 s) para que a espera legitima pelo lock de escrita nao seja confundida com travamento; o invariante `JOB_LIMIT_MS.batch (8 s) > busy_timeout (5 s)` e travado por teste (`ingest/watchdog.test.ts`). Verificacao: lote travado sem override e encerrado em 8 s (nao antes), 2 encerramentos do mesmo lote o gravam so com metadados e a ingestao seguinte continua." E no SR-081: acrescentar "so a porta padrao (443) e aceita; allowlist padrao = `code.claude.com`; lista vazia nega tudo (falha fechada)".
4. Efeito de produto: links de agente para qualquer host fora de `code.claude.com` (GitHub, etc.) agora respondem `HOST_NOT_ALLOWED` e a UI oferece "Copiar link". Se isso for restritivo demais, ampliar `DEFAULT_EXTERNAL_HOSTS` (uma linha, com decisao explicita).
5. `showItemInFolder`/`openPath`: nenhum uso encontrado em `apps/desktop/src` nem em `apps/web/src` (so relato, fora de escopo).
6. `tsc` global do desktop esta vermelho por `control-state.ts` (frente paralela); o lead confirma no fim com as tres frentes juntas.
