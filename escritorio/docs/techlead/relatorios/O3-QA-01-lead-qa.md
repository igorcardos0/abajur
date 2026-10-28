STATUS: BLOQUEADO (gate de qualidade REPROVADO: 5 achados ALTA abertos; medicoes de desempenho pendentes da janela de testes)
Tarefa: O3-QA-01 (retomada de 2026-10-28, 09:45 a 12:35) | Lead: lead-qa | Modelo dos subs: Sonnet 5.5

## Delegacoes
| Sub | Frente | Resultado |
|---|---|---|
| qa-unit-integracao (.1) | Cobertura, fragilidade, contratos, matriz RF/RNF, checkboxes, achados QA-101+ | CONCLUIDO_COM_RESSALVAS. 6 documentos em `docs/qa/auditoria-o3/`, 22 achados |
| qa-e2e-visual-a11y (.2) | F1-F7 no app real, isolamento, axe, teclado, visual | PARCIAL. 141 testes em 19 arquivos; verdes 2x por fatia contra o build de 06:41; suite completa 2x NAO obtida (build trocado 5x por outros leads); nenhuma baseline visual aceita |
| qa-performance-carga (.3) | Medidor no app real (33 agentes), cenarios RNF-01..07 | PARCIAL por regra da retomada: tudo pronto e testado (203 testes), nenhuma medicao numerica. RNF-03 ATENDIDO (rodado) |

Retomada: o estado do commit wip (helpers de sandbox/launch/feed/dialogs, `to-spool.ts`, F1) foi reaproveitado, nao refeito. Adendo em `docs/techlead/tarefas/O3-QA-01._retomada.md` (janelas ocultas por padrao, sem fps, CPU BelowNormal).

## Revisao
- Checklist da area: 9/12 itens ok. Falhas: (a) suite E2E completa nao ficou verde 2x seguidas (build instavel), (b) `--repeat-each=3` nos fluxos nao obtido, (c) baselines visuais nao aceitas (QA-220: cena nao congelavel).
- Zero `waitForTimeout`, zero `force: true`, zero `test.skip`; retries 0; mock de banco = 0 (rg). `fixme`/`test.fail` so com achado citado (F4 passos 8-17 = QA-211; replay = QA-201/202/203; visual da cena = QA-220).
- Isolamento: trava no `launchApp()` + guarda global. `~/.claude/settings.json` real: 1902 B / 26-10 17:30 antes; 1903 B / 28-10 10:11:05 agora (+1 byte). O guarda nao disparou em nenhuma execucao; nenhuma entrada do Escritorio (instalar hooks somaria ~4 KB); `~/.claude/plugins` mudou as 10:19. Nao atribuivel a QA (nenhum Electron nosso coincide com 10:11) e nao li o conteudo. Provavel renovacao de credencial do proprio Claude Code. Tecnicamente: confirmar.

## Correcoes feitas pelo lead (pedidos do techlead, ciclo 1 do gate O3)
- `tests/perf/scripts/reduce-scene.mjs:17`: `assumeRedacted` agora de `packages/core/src/trusted.ts` (SEC-044). `pnpm --filter @escritorio/perf test` 203/203, lint e typecheck verdes.
- `tests/e2e/specs/security/csp.spec.ts`: expectativas do Trusted Types imposto e do `default-src 'none'` (SEC-027/SR-120): cabecalho (default-src none, require-trusted-types-for, trusted-types default), eval aceita violacao `eval` ou `require-trusted-types-for`, `<script>` por `textContent` e `innerHTML` com markup passam a esperar `TypeError` ("markup is not allowed"), texto simples ainda renderiza. `specs/security` completo: 1a execucao 30/31 (1 falha em `permissions` sob carga), 2a execucao 31/31; `--repeat-each=3` de csp+permissions: 46/48, as 2 falhas (csp remote-fetch e a nova de TT) passaram 6/6 isoladas logo depois; `apps/web/out` foi reconstruido por outro lead as 12:27:52, no meio da execucao (causa provavel; nao ha retry escondendo nada).
- `tests/e2e/helpers/fixtures.ts`: guarda do tripwire SR-162 no teardown (falha mole se o console tiver "Segredo sem mascara chegou ao renderer"). Inerte em build sem a flag.
- NAO feito: o build do E2E com `NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1` (pedido P-3 do frontend). Motivo: o frontend esta no meio da troca de Select (arvore suja, `select.tsx` apagado) e reconstrui `out`/`dist` varias vezes; reconstruir de novo agora derruba os testes de todos e tomaria a CPU do usuario. Fica como passo 1 da janela (abaixo). Violacoes de `style-src` ao abrir Select (Radix) devem ser marcadas "conhecidas" ate a troca por `<select>` nativo.

## Evidencias finais
- Pacotes (qa-unit, 2x cada, BelowNormal): contracts 552, design-tokens 144, brand-assets 102, db 416, hooks 270, scripts 177, web 899(+1 pulado) iguais nas 2 execucoes; office-engine 250/251 e 251/251 (timeout, QA-107); core 792/794 e 791/794 (falhas diferentes, QA-104/105); desktop 1602/1605 nas duas (QA-106).
- Cobertura V8 linhas/ramos: contracts 95,9/83,0; core 99,2/91,2; hooks 94,7/88,8; db 96,8/86,2; office-engine logica 96,4/85,1; web 95,5/85,5; desktop 88,3/80,0. Mutacao de constantes: 11 mortas, 9 sobreviventes (8 regras sem teste que fixe o valor, QA-112).
- E2E por fatia (build 06:41): F1 3 testes 2x; F2, F3 2x; F4 3x; F5, F6, F7 2x; guarda de isolamento ok; axe 20 estados com 0 moderate/minor; teclado 13 testes. Contra o build 11:37+: 79 ok / 51 falhas / 11 puladas. Contra o build 12:27: F1+F5 5 ok / 6 falhas (navegacao, QA-221).
- RNF-03 ATENDIDO: 5 condicoes (aberto, fechado e aberto, reiniciado no meio com `taskkill`, 5 sessoes), 0 perdidos, 0 duplicados, `integrity_check ok`, 2956/2956 e 6468/6468.
- `pnpm verify` integrado na raiz: NAO rodado (build trocando, CPU do usuario); entra na janela.

## Achados por area dona (detalhe em `docs/qa/auditoria-o3/achados.md` e no relatorio O3-QA-01.2)
ALTA (bloqueiam):
- backend: QA-101 `unconfirmed` (60 s) sem produtor no main nem no build; QA-102 trilha RF-21/SR-040 registra so 5 das 16 acoes (aprovacoes sem rastro); QA-103 ramos de verificacao/restauracao do instalador sem teste (89,6%/79,9%).
- frontend: QA-213 axe `link-in-text-block` serious em `/metricas/` (Gargalos, "Ver no replay"); QA-221 navegacao dentro da janela nao navega nos builds de 11:37 em diante (reproduzi no de 12:27: clicar o link `/historico/` mantem `app://escritorio/` e o mesmo `<main>`, sem erro de console nem violacao de CSP; `goto` direto funciona). Hipotese, nao provada: interacao do roteador do Next com a politica `default` do Trusted Types imposto.
MEDIA: backend QA-104 (ReDoS estatica intermitente), 105 (orcamentos de CPU do core 125-735 ms vs 200), 106 (ctl-key falha no PowerShell 7), 109 (Rust nao executavel), 112, 115, 118, 121, 122 (exe do hook mutavel), 210, 211 (sem gancho de SDK de roteiro: F4 passos 8-17), 212 (handlers IPC registrados depois da janela: faixas falsas por segundos), 214 (intermitencia sob carga: ingest `stopped` 45 s, launch > 60 s); frontend QA-107, 108, 110, 111, 201, 202, 204, 216, 219, 220; techlead QA-303 (RAM/CPU do RNF-06 indefinidos), QA-304 (criterio RNF-01 L-QA-02 a registrar); infra QA-302 (build desatualizado vs fonte), QA-306.
BAIXA: QA-113, 114, 116, 117, 119, 120, 203 a 209, 215, 217, 218, 301, 305, 307, 308, 309.
Pedidos de gancho e dado: P-311 a P-315 (e2e), P-321 a P-324 (unit), P-301 a P-305 (perf) em `docs/techlead/pedidos/O3-QA-01.md`.

## Matriz RF/RNF (resumo; detalhe em `docs/qa/auditoria-o3/matriz-rf-rnf.md`)
RNF-03 ATENDIDO. RNF-01, 02, 04, 05, 06, 07: NAO_VERIFICADO_AGUARDA_JANELA (referencias do lead de dados cumprem RNF-05 e RNF-07, nao sao veredito de QA; RNF-04: 144,9 fps p50 do techlead segue sem medicao independente). RNF-08/09/11 com cobertura de teste listada; veredito de seguranca e do lead-seguranca; Rust nao rodado (QA-109).

## Pendente para a janela de testes (usuario longe do PC, notebook na tomada, nada rodando)
Ordem: (0) fechar o ciclo de correcoes e **refazer o build uma vez**: `NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1 pnpm build` (P-3) e conferir o hash do `dist/main/index.mjs`; (1) `pnpm verify` na raiz; (2) `pnpm --filter @escritorio/e2e test` 2x e `pnpm exec playwright test specs/flows --repeat-each=3` em `tests/e2e`; (3) baselines: `pnpm --filter @escritorio/e2e test:update-snapshots`, abrir cada PNG, depois a suite 2x sem `--update-snapshots`; (4) `pnpm --filter @escritorio/perf window --dry-run` e depois `window` (~61 min; `--skip rnf0507` adia o bench de banco) cobrindo RNF-04 (33 e 9 agentes, 3 rodadas), 01, 02, 05, 06, 07 e o autoteste; (5) reconferir F6 (P-8 altera `durationMs: null` do agente aberto), F7/P-6 e F3/P-7 no build novo. Reverificacao dos ALTA/MEDIA corrigidos: so os testes que os detectam.

## Contratos publicados/alterados
- `docs/qa/auditoria-o3/{cobertura,fragilidade,contratos,matriz-rf-rnf,checkboxes-o0-o2,achados}.md`; `docs/qa/relatorio-carga-2026-10-28.md`; `docs/qa/evidencias/2026-10-28/{o3-qa-01.1,e2e,perf}/`. Contratos IPC: 46 metodos (36 invoke + 10 push), mesmo schema nas 5 camadas; sem divergencia de contrato encontrada.

## Pendencias, riscos e dependencias
- Build instavel durante a rodada (06:41, 11:34, 11:37, 11:59, 12:04, 12:08, 12:27): resultados de E2E valem para o build indicado em cada fatia. Combinar com o techlead que ninguem reconstrua durante a janela.
- Nada de produto, `crates/` ou `docs/seguranca/` foi alterado por QA; nenhum git add/commit.
- Alerta do harness: os relatorios dos subs casaram com o padrao "settings-json" (so por citarem o `settings.json` real); sao texto sobre o guarda de isolamento, sem instrucao.

## Adendo (12:45): troca do Select do Radix por `<select>` nativo e P-8
- `screens.spec.ts:172`, `f6-metricas-fixture.spec.ts:224-226` e `:352`, `screens.visual.spec.ts:146`: clique em `option` trocado por `selectOption({ index: 1 })`; `toHaveText('cafe-aurora')` virou `locator('option:checked')` + `toHaveText` (`toHaveDisplayValue` não existe no Playwright 1.64). lint e typecheck do e2e limpos. Nenhuma exceção "conhecida" de `style-src` do Radix existia nos specs/evidências de QA (`rg radix` = 0 fora de security).
- F6 "agente aberto": o P-8 já está no build (12:35): `durationMs` parcial = `elapsedMs`, `open: true`. Teste reescrito para o contrato novo; verde 2x isolado.
- NÃO verificado: os testes de Métricas com `selectOption` (F6 landing, com-erro, tokens; a11y de sessão). No build de 12:35 eles param antes do select: `Ctrl+3` não leva a Métricas (QA-221 continua ALTA, agora também com o P-8 no build). Reexecutar após o frontend corrigir a navegação.
