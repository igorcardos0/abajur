STATUS: APROVADO
Tarefa: O4-IN-02-R3 (CORRECAO/BUILD: instaladores release e test do HEAD) | Lead: lead-infra (Opus) | Data: 2026-10-28 23:44 a 2026-10-29 00:05

## Resumo

Os dois instaladores foram gerados de novo, no lugar, a partir do HEAD **`e09c29a`** com a árvore limpa
(`headDirty: false`). Esse commit traz as duas correções da allowlist (`4aa9f85` e `e09c29a`). Os hooks são os staged
**`b12b550c`**: não houve cargo nesta montagem, então não há divergência de binário. A REDACT_VERSION é
`1.1.7+76dea6f1e66a`, igual nos hooks e no core.

| Sabor | Instalador | Bytes | SHA-256 |
|---|---|---|---|
| release | `C:\Users\igord\Desktop\AGENTES\escritorio\apps\desktop\release\release\Abajur-Setup-0.1.0.exe` | 200 902 906 | `dd70b04a5339a82d2578483423c974e0ab99a9c0dc7865993bae823aec6eec55` |
| teste (GT-18, não distribuir) | `C:\Users\igord\Desktop\AGENTES\escritorio\apps\desktop\release\test\Abajur-Teste-Setup-0.1.0.exe` | 200 878 763 | `906abc771db22ab3bbe50cb67f29f008d53d6f1b854f5977482a1c157456efb1` |

| Peça | release | teste |
|---|---|---|
| exe (`win-unpacked`) | `Abajur.exe` 249 800 704 B, `3cdbe32c54a7bf18304d5f9924e7f68dfff3030c6806421595188715c6f20479` | `Abajur Teste.exe` 249 800 704 B, `f313bb59a95c537aff9ee03320c417fd69714491e52559fa4239fe462adbbba8` |
| `app.asar` | 6 243 891 B, `69f0e95281f0becfd92c8ed576f2df21a531ea131ceff16145829c0e653da470` | 6 244 295 B, `358fd407e281b98d6abc014644262f04ba84b704fd5ad4abd708475e83813263` |
| hooks (`resources\hooks`) | `escritorio-hook.exe` `b12b550c30f50be315188590e6df939e2e1bd6cd2b971436df88f9188de28f4b`, `escritorio-hook-ctl.exe` `c83af716cb47cb4af2f21f3a620177aa61b7b797f62fcdb140f91e7e8eef7d60` | iguais |
| build do desktop | `{ flavor: release, dev: false }` | `{ flavor: test, dev: false }` |

Proveniência gravada no `build-info.json` de cada sabor:
- `source`: HEAD `e09c29a79ea07d593d1cf97b3110e1ffc4025d55`, `headDirty: false`, fontes
  `e38500721713797690f1d3ad33fd7b6501e67bf7e1af15376c8bcfcf5dd9c37e` (938 arquivos), `builtAt 2026-10-29T02:45:18.795Z`,
  `stableDuringBuild: true`, `mode: in-place`;
- `hooksSource`: re-stage de `release\resources\hooks`, manifesto de 2026-10-29T01:29:58Z, com os hashes;
- `redactVersion`.

## Delegações

| Sub | Frente | Modelo | Resultado |
|---|---|---|---|
| — | build e checagens (CORRECAO/BUILD de entrega da própria área) | — | feito pelo lead, sem delegar |

## Passos e evidências

| # | Passo | Resultado | Tempo |
|---|---|---|---|
| 1 | `build-stamp begin` → `turbo run build --concurrency=2` → `build-stamp end` (raiz, com `node_modules/.bin` no PATH e `pipefail`) | 4 tarefas: `web` e `desktop` com cache miss (executadas), `design-tokens` e `office-engine` com cache hit. Carimbo HEAD `e09c29a79e`, fontes `e38500721713` | 22 s |
| 1b | `pnpm verify:build` | **OK** (HEAD `e09c29a79e`, fontes `e38500721713`) | — |
| 1c | Código novo no bundle | `dist/session-host/index.mjs` tem as opções novas da allowlist (`--mime-type`, `-CaseSensitive`) e o `.gitattributes` protegido. Confirmado depois **dentro dos dois `app.asar`** | — |
| 2 | `stage-hooks.ts --bin-dir release/resources/hooks --dest release/build/hooks` | saída 0: produção nos 2 exes, manifesto conferido, REDACT `1.1.7+76dea6f1e66a` | <1 s |
| 3 | `package.ts --flavor release` | saída 0; gate de fuses 7/7 PASS; inputs iguais antes e depois | 276 s |
| 4 | Build do desktop com `ESCRITORIO_TEST_BUILD=1` em `release/build/test-dist`, depois `package.ts --flavor test` | build 7 s (`flavor: test`, sem source maps nem dev); package com saída 0; gate de fuses 7/7 PASS (NodeCliInspect ON) | 335 s |
| 5 | Proveniência (passo 5 do `dist.ts`, por script na scratchpad) | gravada nos dois `build-info.json` | — |
| 6a | `check-fuses.ts --counter-proof` (release e teste) | saída 0 nos dois; 8 de 8 trocas detectadas em cada um | 5 s |
| 6b | `electron-lock run -- asar-tamper.ts` | **7/7**: o controle abre; o asar adulterado no conteúdo e no header **não abre** nos dois sabores; nenhuma janela na área de trabalho do usuário | 60 s |
| 6c | `electron-lock run -- smoke-installed.ts --flavor test` | **61/61, 0 FAIL** (detalhe abaixo) | 97 s |
| 6d | `verify-supply-chain.mjs` e `--effective` | 35/35 e 36/36 PASS (pnpm 12.11.2) | — |
| 6e | `pnpm verify:build` (fim) | **OK**, igual ao passo 1b; o build de teste não tocou o `dist/` | — |

O smoke do teste:
- instalação silenciosa na área oculta, **sem atalho**;
- chaves HKCU do GUID `c3a77d8c-…` apontando para o `%TEMP%`;
- arquivos, `claude.exe` e `.node` presentes;
- 3 aberturas: 1908, 460 e 451 ms (média 940 ms; meta 3000 ms);
- desinstalação no lugar com saída 0, que preservou os dados e o `.abajur` isolado;
- `--escritorio-test-delete-data` apagou os dados e o `.abajur` isolado;
- a guarda sem isolamento saiu com 3;
- sem `abajur-teste-updater` e sem `%APPDATA%\Abajur Teste`;
- **lugares reais intactos**: `%APPDATA%\Escritorio*`, `%LOCALAPPDATA%\Escritorio`, `%USERPROFILE%\.abajur` e `~/.claude`
  com `+0 -0 ~0`; `Abajur*.lnk` com 2 antes e 2 depois (os do usuário); nenhum processo sobrou.

Evidências atualizadas:
- `docs/infra/evidencias/O4-IN-02-smoke-installed.txt`;
- `docs/infra/evidencias/O4-IN-02-asar-tamper.txt`.

## Correções e ajustes feitos pelo lead

- Nenhum script foi alterado.
- `docs/infra/runbook.md`:
  - §14.1: receita "Reempacotar sem recompilar os hooks", com o porquê (24 bytes de metadado) e o cuidado do carimbo;
  - §14.8: bloco "Release atual" com os SHA-256 e tamanhos dos dois `.exe`, dos exes e dos asars, e o resultado do
    checklist.

## Dois tropeços meus, já resolvidos

1. **Carimbo falso por ~20 s.** Na primeira tentativa do passo 1, o `turbo` não estava no PATH (fora do `pnpm run`), e o
   `| tail` escondeu a falha. O `build-stamp end` rodou e carimbou as saídas **velhas** (`f112703`) com as fontes novas.
   Por ~20 s, um `verify:build` teria dado OK falso. Refiz na hora com o PATH certo e `pipefail`, e o carimbo foi
   sobrescrito pelo build real. A trava de Electron estava livre e ninguém mediu nesse intervalo. O cuidado está no
   runbook §14.1.
2. **Saída do `check-fuses` fora do lugar.** Redirecionei a saída para `../../../fuses-*.json`, o que caiu na raiz
   `Desktop\AGENTES`. Movi os dois arquivos para a scratchpad logo depois, e o `git status` ficou limpo.

## Pendências, riscos e dependências

1. **Hardening do carimbo (BAIXA, fora do escopo desta tarefa).** O `end` do `scripts/build-stamp.mjs` não confere se
   as saídas-chave são mais novas que o `begin`. Sugestão: gravar a hora no `begin` e recusar o `end` (ou marcar STALE)
   quando alguma saída-chave tiver mtime anterior a ela. O `pnpm build` encadeia com `&&`, então só quem compõe os
   comandos à mão cai nisso.
2. **O Abajur de produção está instalado de verdade neste PC:** `%LOCALAPPDATA%\Programs\Abajur`, desde 2026-10-28
   19:16, do instalador `9080e9d` de 200 881 701 B, com `Abajur.lnk` na área de trabalho e no menu Iniciar.
   - Não toquei nele.
   - Por isso o smoke do sabor release recusa aqui (regra 3 do §14.9). Rodei só o do teste, como pedido.
   - Para o usuário receber as correções, ele (ou a janela de testes) precisa rodar o
     `Abajur-Setup-0.1.0.exe` novo. Isso atualiza por cima, roda o desinstalador antigo com `/KEEP_APP_DATA --updated` e
     não mexe em hooks nem em dados. Fica para a decisão do techlead e do usuário.
3. Os instaladores antigos (`f112703` e o instalado `9080e9d`) não têm as correções da allowlist.
4. Commit: o techlead faz. Arquivos alterados:
   - `escritorio/docs/infra/runbook.md`;
   - `escritorio/docs/infra/evidencias/O4-IN-02-smoke-installed.txt`;
   - `escritorio/docs/infra/evidencias/O4-IN-02-asar-tamper.txt`;
   - este relatório.

   A pasta `release/` é ignorada pelo git.
5. Electron 45.1.0 fica elegível em 2026-10-30 (regra das 72 h). O bump fica fora desta tarefa.

## Checklist da área (aplicável a instalador de desktop)

- [x] Build reprodutível pelo pipeline, com proveniência no `build-info.json`; `verify:build` OK antes e depois.
- [x] Fuses do SR-134 conferidos com contraprova; integridade do asar provada (7/7).
- [x] Hooks com REDACT igual ao core; manifesto conferido; mesmo exe dos staged.
- [x] Supply chain verde (`--effective` incluído).
- [x] Nada instalado no PC real: só no `%TEMP%`, pelo smoke, na área oculta, sem atalhos e matando só por caminho.
  `~/.claude`, `%USERPROFILE%\.abajur` e `%LOCALAPPDATA%\Escritorio` reais ficaram intactos, e o Abajur do usuário não foi
  tocado.
- [x] Sem commit.
- [x] Escopo: só `docs/infra/**` e este relatório (mais `apps/desktop/release/**`, que é ignorado).
