# O4-QA-02 (preparação 2) - lead-qa: cobertura de segurança na janela de testes

Feito pelo próprio lead-qa, sem subagentes. Nenhuma janela aberta, nenhum build, nenhuma ferramenta de scanner executada (nenhuma está no PATH). Só lint, typecheck, `playwright --list` e testes de lógica pura.

## Entregas
- Passos novos em `tests/e2e/real/window-all.ts`: `security` (specs/security, 1 execução), `sec-packaged` (app empacotado; pula como NAO_DISPONIVEL sem o `.exe`), `scanners` (só com `--with-scanners`; `--scanners-network` só com autorização do usuário). O resumo da janela traz a tabela SR -> passo -> resultado e a lista de NAO_DISPONIVEL. `anexo B` em `docs/qa/validacao-real.md` repete o mapa (§10.3 pedia que o roteiro citasse os SR).
- Specs novos (`tests/e2e/specs/security/`):
  - `xss.spec.ts`: SR-154/105/108. 36 vetores (>= 30) no pipeline real (spool -> ingestor -> banco -> push -> renderer) em prompt, briefing/descrição, comando Bash, caminho e conteúdo de `.svg`, relatório Markdown e erro de ferramenta. Sentinela `window.__xss`, auditoria do DOM (script novo, `on*`, frame/object/embed/webview/base, recurso externo, link `javascript:/data:/file:`), monitor de requisições do renderer e CSP. Teste à parte do Markdown do relatório (só `https:`, imagem remota nem requisitada).
  - `hosted-cards.spec.ts`: SR-107 e SR-154/105 em sessão hospedada com o SDK de roteiro: cartão de permissão com Trojan Source/ANSI/largura zero (escapes `⟨U+202E⟩` visíveis), comando de 5.200 caracteres ("+N caracteres" e expansão), AskUserQuestion com vetores em todos os campos e prévia, plano e fala do TechLead.
  - `electron-hardening.spec.ts`: SR-079. `typeof process/require/module/...` indefinidos em toda janela; webPreferences efetivas; 3 janelas criadas fora da fábrica (`sandbox:false`, `nodeIntegration:true`, `sandbox:true` sem fábrica, todas `show:false`) destruídas pela guarda; `<webview>` sem WebContents (EL-02).
  - `canary.spec.ts`: SR-162/163/116. Os 67 positivos do corpus de regressão, CRUS, em 5 campos de hook e numa linha de transcript; varredura em UTF-8, UTF-16LE e JSON-escapado do banco (+wal/shm), logs, IPC (leitura e push) e DOM (outerHTML + texto, 4 painéis), com o app aberto e de novo fechado; relatório só com contagens por lugar e caso, nunca o valor. Prova que o tripwire está compilado no build (SR-116). SR-163: 10 linhas `redact_failed`.
  - `csp-screens.spec.ts`: SR-119. 3 fixtures x (prédio, sessão, métricas da sessão, histórico, replay x3, métricas, configurações x4, novo projeto, 404) com 0 violações impostas.
- `tests/e2e/packaged/inspect.spec.ts` + `playwright.packaged.config.ts`: SR-086/134 no `win-unpacked\Abajur.exe` (sabor release; o de teste é recusado porque tem o fuse do inspector ligado): `--inspect-brk=9229`, `--inspect-brk-node=9229`, `--inspect`, `--inspect-wait`, `--remote-debugging-port/pipe`, `--js-flags`, `--no-sandbox`, `--disable-web-security` -> código 1 em <= 3 s e a 9229 nunca aceita conexão (registra se abriu por instantes); 9 fuses via `electron-fuses read`; `ELECTRON_RUN_AS_NODE=1 -e` não executa.
- `tests/e2e/real/scanners.ts`: gitleaks (com `--redact`), OSV-Scanner (v1 e v2), Syft, Trivy, `cargo audit` só se estiverem no PATH; senão NAO_DISPONIVEL e nada é baixado. Offline por padrão (`--offline`, `--skip-db-update`, `--no-fetch`, `SYFT_CHECK_FOR_APP_UPDATE=false`); sem banco local = NAO_DISPONIVEL, não falha. Evidência em `docs/seguranca/evidencias/<dia>/janela-scanners/`. Usa `gitleaks.toml` e `osv-scanner.toml` de `docs/seguranca/scanners/`.
- Helpers: `helpers/hostile-data.ts` (vetores, Trojan, varredura), `helpers/hostile.ts` (sentinela, auditoria do DOM, monitor, spool com patch, `sweepFolder`), `helpers/packaged.ts`.

## Verificação feita (sem janela)
- `pnpm --filter @escritorio/e2e lint` e `typecheck`: limpos. Prettier limpo nos arquivos novos.
- `test:real` (agora também cobre scanners, vetores e helpers do empacotado): 27/27 (eram 6). O `lint` já falhava em `real/restore.ts` (espaço irregular, BOM literal); corrigi.
- `playwright test --list`: 48 testes em 9 arquivos de specs/security (17 novos, 1 deles `test.fixme`) e 11 no empacotado. `window:all --dry-run --with-scanners`: plano correto, máquina quieta. `scanners.ts --dry-run`: as 5 ferramentas NAO_DISPONIVEL.
- NADA dos specs novos foi executado contra o app: seletores e textos vêm do código e das mensagens (`messages.generated.ts`), mas a primeira execução pode achar falsos negativos de seletor. Tratar a primeira janela como a que valida os próprios specs.

## Riscos e lacunas (registradas, não escondidas)
1. SR-163: não existe flag de teste que faça o `redact` lançar, nem a mensagem "conteúdo indisponível (falha de mascaramento)", nem o contador do SR-061 visível. Fica `test.fixme` com o pedido (lead-backend: flag só no build de teste; lead-frontend: mensagem). A falha fechada real do hook (`payload_error: redact_failed`) está testada.
2. SR-162: o ramo do binário do hook (mascara antes de gravar) NÃO é varrido aqui (o spool é escrito cru pelo teste, de propósito mais severo); é do `cargo test` (`observe.rs`). Notificações do sistema não são capturadas.
3. SR-105: o clique no link `https:` (chama só a API de abrir externo) segue coberto só por unitário (`open-external.test.tsx`); clicar abriria o navegador.
4. SR-107 também exige o snapshot visual das amostras: não incluído (baselines pendentes de aprovação humana).
5. A auditoria do DOM aceita scripts novos só se vierem de `app://escritorio/_next/static/` (chunks de rota do Next); se o Next injetar outro script inline na navegação, o primeiro run acusa e o filtro se ajusta.
6. `sec-packaged` depende do instalador da O4-IN-02 e da porta 9229 livre; sem isso o passo registra NAO_DISPONIVEL (não falha a janela). A asserção "<= 3 s" é `expect.soft` do SR; numa máquina ocupada a partida fria pode estourar sem ser defeito: reler com a máquina quieta.
7. Tempo da janela: os specs novos entram também em `e2e-1`/`e2e-2` (detecção de flaky); contar mais alguns minutos por execução, mais o passo `security` próprio.

## Para o techlead
- Rodar a janela com `pnpm --filter @escritorio/e2e window:all -- --with-scanners` (e `--scanners-network` só se o usuário autorizar). O build precisa ter `NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1` (passo `build`), e o `.exe` release precisa existir para o `sec-packaged`.
- Os SR 079, 105, 107, 108, 116, 119, 154, 162/163 e 086/134 ficam NAO_VERIFICADO até a janela rodar verde e o lead-seguranca ler a evidência.
