STATUS: BLOQUEADO (parado a pedido do techlead, à espera do novo HEAD)
Tarefa: O4-IN-02-R3 (CORRECAO/BUILD: instaladores release e test do HEAD) | Lead: lead-infra (Opus) | Data: 2026-10-28, 23:25

## Relatório parcial

O techlead mandou parar: o lead-backend vai voltar a mexer em `apps/desktop/src/session-host/command-rules.ts`.
Quando a mensagem chegou, **nenhum build e nenhum empacotamento tinham começado**. Até ali só tinham rodado
reconhecimento e checagens de leitura.

- Nada foi gravado em `apps/web/out`, `apps/desktop/dist`, `apps/desktop/release/**` ou `.build-stamp.json`.
- Nenhum script foi alterado, e nada foi instalado.
- A árvore estava limpa no `4aa9f85` (`git status` vazio).
- Os instaladores em `apps/desktop/release/{release,test}` ainda são os do `f112703`, que estão STALE.

## O que já está validado (não precisa refazer se não mudar)

| Item | Evidência | Depende do `command-rules.ts`? |
|---|---|---|
| Estado atual do carimbo | `node scripts/build-stamp.mjs check --json` deu **STALE**: carimbo do `f112703` (fontes `7713e52f…`), árvore no `4aa9f85` (fontes `2ced759e…`, 938 arquivos). Precisa de um `pnpm build` novo | sim (refazer) |
| Hooks staged em `apps/desktop/release/resources/hooks` | `node scripts/stage-hooks.ts --bin-dir release/resources/hooks --dest <scratchpad>` saiu com 0. O manifesto confere byte a byte, os 2 exes são de produção (não são `test-args`) e o `escritorio-hook.exe version` dá REDACT_VERSION **`1.1.7+76dea6f1e66a`**, igual ao `@escritorio/core/redact`. Hashes: `escritorio-hook.exe` `b12b550c30f50be315188590e6df939e2e1bd6cd2b971436df88f9188de28f4b` (1 933 824 B) e `escritorio-hook-ctl.exe` `c83af716cb47cb4af2f21f3a620177aa61b7b797f62fcdb140f91e7e8eef7d60` (297 984 B). Manifesto gerado em 2026-10-29T01:29:58Z | não, enquanto `packages/hooks/native` e `packages/core/redact/rules.json` não mudarem |
| Os hooks staged correspondem à fonte | Última edição em `packages/hooks/native` às 22:24 (`diag.rs`); exes compilados às 22:29. Nada mudou no native entre `f112703` e `4aa9f85` (`git diff --stat` vazio) | não |
| "Cargo não reprodutível": o que muda de fato | `cmp -l` entre o `b12b550c` (`packages/hooks/native/target`) e o `aefeffc5` (cargo do `pnpm dist` do `f112703`, `release/build/cargo-target`): **24 bytes** diferentes e o mesmo tamanho. São o TimeDateStamp do cabeçalho COFF (offset 241–242), os timestamps das 3 entradas do debug directory e os 16 bytes do GUID do registro RSDS. O PDB grava só o nome (`escritorio_hook.pdb`). O código é idêntico. O `ctl` também tem 24 bytes diferentes | — |
| Por que o reempacote "sem cargo" é possível | `scripts/package.ts --hooks <dir>` aceita qualquer pasta staged e roda de novo o `verifyStagedHooks`, que confere os 3 arquivos, o build de produção, o manifesto e a REDACT_VERSION. Basta pôr `stage:hooks --bin-dir release/resources/hooks --dest release/build/hooks` no lugar do passo 2 do `dist.ts` (cargo → make-manifest → stage) | — |
| `verify:supply-chain` | `node scripts/verify-supply-chain.mjs`: **35/35 PASS**. Com `--effective`: **36/36 PASS** (pnpm 12.11.2) | não (só lockfile e manifests) |
| Travas e processos | Sem `escritorio-electron.lock` e sem `escritorio-pnpm.lock`. Nenhum `Abajur*.exe`, `electron.exe`, `cargo` ou `makensis` rodando. Há 6 `node.exe` de outros agentes (um com 2,3 GB): não toquei | refazer na retomada |
| Lockfile e deps | `4aa9f85` e `f04afc8` não mudam `pnpm-lock.yaml` nem manifests, então não precisa de `pnpm install` | refazer se o novo HEAD mexer em deps |

Ajustes de script: **nenhum.** Não alterei o `dist.ts`. Uma flag nova mudaria `apps/desktop/scripts/**`, que entra no
carimbo, e o build deixaria de ser "do HEAD" (`headDirty: true`). Prefiro rodar os passos do pipeline à mão
(abaixo). Se o techlead quiser isso como comando do repositório, o caminho é uma flag
`--hooks-bin-dir <dir>` no `dist.ts`, que pula o cargo e o make-manifest. Seria uma tarefa à parte, commitada antes do
build.

## Plano da retomada (do novo HEAD; equivalente a `pnpm dist` sem o passo do cargo)

Pré-requisitos: árvore limpa no HEAD novo, sem trava de pnpm nem de Electron, e ninguém usando `dist/` ou `out/`.

1. `pnpm build` (raiz, carimbado) e depois `pnpm verify:build` para ver **OK**.
2. Em `apps/desktop`: `node scripts/stage-hooks.ts --bin-dir release/resources/hooks --dest release/build/hooks`.
   Ele recusa se a REDACT_VERSION divergir.
   - Se o HEAD novo mudar `packages/hooks/native` ou o `rules.json`, os hooks staged ficam velhos. Aí é preciso
     recompilar, e o exe novo é aceito (confere REDACT_VERSION e manifesto).
3. `node scripts/package.ts --flavor release --app-dist dist --renderer ../web/out --hooks release/build/hooks --out release/release`.
   O gate de fuses roda junto.
4. `ESCRITORIO_TEST_BUILD=1 ESCRITORIO_DESKTOP_DIST_DIR=release/build/test-dist pnpm run build` (desktop; não toca o
   `dist/`). Depois `package.ts --flavor test --app-dist release/build/test-dist ... --out release/test`.
5. Proveniência no `build-info.json` dos dois sabores, igual ao passo 5 do `dist.ts`: HEAD, `headDirty`, fontes,
   `stableDuringBuild`, `mode: in-place` e `redactVersion`. Acrescenta a origem dos hooks (staged `b12b550c`, sem cargo).
6. Checagens:
   - `check:fuses --counter-proof` nos dois exes;
   - `asar-tamper.ts`;
   - `pnpm electron:lock run --owner lead-infra -- node apps/desktop/scripts/smoke-installed.ts --flavor test`, na área
     oculta, no `%TEMP%`, sem atalhos e só matando por caminho;
   - `verify:supply-chain --effective`;
   - `verify:build` de novo.
7. SHA-256 e tamanho dos 2 `.exe` no runbook §14.8 e neste relatório.

## Pendências

- Retomar com o HEAD novo (passos acima). Estimativa: ~5 min de build, ~8 min de empacotamento e ~5 min de smoke.
- Os instaladores atuais (`f112703`) não têm a correção da allowlist do `4aa9f85` nem a nova. Não usar.
