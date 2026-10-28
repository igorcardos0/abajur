# O3: correções do ciclo 1 (gate de segurança O3-SE-02 reprovado)
De: techlead | Tipo: CORRECAO | Ciclo 1 de no máximo 3

## Contexto
O gate O3-SE-02 reprovou pela regra §7.1, item 2: há SRs ligados a ameaças CRÍTICA/ALTA que não estão ATENDIDOS. Não há nenhum achado CRÍTICO ou ALTO aberto.

Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Leia antes:
- `docs/techlead/relatorios/O3-SE-02-lead-seguranca.md`
- `docs/seguranca/relatorio-2026-10-28.md` (detalhe de cada SEC: arquivo:linha, reprodução e correção sugerida)
- `docs/seguranca/threat-model.md` v1.1
- `docs/techlead/tarefas/_regras-paralelo.md`

O usuário está usando o PC:
- nada de janela visível nem medição de fps;
- Electron só com a janela oculta;
- folga de CPU (`--maxWorkers=4`, `cargo -j 4`).

## Regras
- Cada achado leva um teste que o reproduz (falha antes da correção, passa depois).
- Ao final, atualize a linha do SEC no `docs/seguranca/relatorio-2026-10-28.md`, numa coluna "correção", com o commit pendente e o teste. Não altere o veredito, que é do lead-seguranca.
- Escopo: só os arquivos da sua área. Se precisar mexer em arquivo de outra área, abra um pedido em `docs/techlead/pedidos/`.
- Chame os subagentes em primeiro plano e não devolva com subagente rodando.

## Por área

### lead-backend
- SEC-035 (MÉDIA): 7 formas de senha passam no redact. Corrija no TS e no Rust, com paridade 100 % no comparador e catalog 1.1.5.
- SEC-036 (MÉDIA): switches de depuração com um só "-". O arquivo `src/main/debug-switches.ts` é da infra; corrija em coordenação com ela, mas a correção fica com você.
- SEC-039, 043, 044, 049 (segredo em número JSON: corrigir no walker, TS e Rust) e 050.
- SEC-028, que continua aberto.
- Deixe ATENDIDOS os SR-048, SR-051, SR-079 e SR-086.

### lead-frontend
- SEC-034 (MÉDIA): o parser de Markdown é quadrático; 64 KiB congelam a UI por 7 s. Deixe linear e acrescente um teste de tempo.
- SEC-042 e SEC-027.
- SR-116 e SR-120.
- Pendências do O2-BE-03e:
  - texto específico para HOOKS_BINARIES_MISSING;
  - rótulo "em andamento" quando `open=true` nas métricas (`metrics-section.tsx`, `metrics-view.tsx`/`model.ts`, `lib/fixtures/metrics-v1.ts`).

### lead-dados
- SEC-040 (`trusted_schema` ligado), SEC-041, SEC-045 e SEC-046.
- SR-124 e SR-129.

### lead-infra
- SEC-037 (MÉDIA): conferir o dono da porta 3417 no modo dev, pelo PID.
- SEC-038 (MÉDIA): o hook em `release/` está na 1.1.0. Faça o stage a partir do build atual e falhe se o `REDACT_VERSION` do exe divergir do core.
- SEC-047 e SEC-048.
- SEC-025, 026, 030 e 031, que continuam abertos. O SEC-031 (Electron 45.1.0) só libera pela regra de 72 h em 30/10: registre isso e não force.
- SR-080, SR-144 e SR-148.

### lead-design
- SEC-033: agente chamado `constructor` ou `__proto__` quebra a composição em `brand-assets/src/pixel/recipes.ts:75`.

## Entrega
Relatório em `docs/techlead/relatorios/O3-CORR-1-<lead>.md`, com resumo em até 40 linhas.
