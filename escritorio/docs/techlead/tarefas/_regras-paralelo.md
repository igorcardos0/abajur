# Regras de trabalho em paralelo (plano v1.2)

Valem para todas as tarefas disparadas a partir da v1.2 do plano. A partir dela, até 7 leads trabalham ao mesmo tempo no monorepo, alguns em mais de uma instância (lead-backend #2 e #3, lead-frontend #1 e #2).

## 1. Trava do `pnpm install`
Duas instalações simultâneas corrompem o lockfile e o `node_modules`. Antes de qualquer `pnpm install`, `pnpm add` ou `pnpm remove`:

```bash
LOCK="$LOCALAPPDATA/Temp/escritorio-pnpm.lock"
until mkdir "$LOCK" 2>/dev/null; do sleep 5; done   # espera a vez (mkdir é atômico)
trap 'rmdir "$LOCK"' EXIT
pnpm install                                         # ou pnpm add / remove
rmdir "$LOCK"; trap - EXIT
```

- Se a trava existir há mais de 15 minutos, alguém travou. Nesse caso, registre isso no relatório e só então remova a trava.
- **Nunca** rode `pnpm install` dentro de laços de teste.
- Não conte com o install implícito do `pnpm run` ou do `pnpm exec`. O workspace usa `verifyDepsBeforeRun: warn` (O1-IN-03). Se aparecer o aviso de dependências desatualizadas, rode o install pela trava acima.

## 2. Escopo de arquivos
- Mexa só nos caminhos do seu briefing.
- Os erros de tipo que aparecerem em pacotes de outros leads não são seus: não corrija.
- Para checar o seu trabalho, rode o typecheck, o lint e os testes **filtrados** para o seu pacote (`pnpm --filter <pacote> ...`). O `pnpm verify` da raiz pode falhar por causa de trabalho em andamento de outros leads; quem roda a verificação integrada é o techlead.

## 3. Contratos (`packages/contracts`)
- O lead-backend ainda está finalizando a O0-BE-01. Consuma `packages/contracts` como está.
- **Não altere** os contratos. Se faltar algo, escreva o pedido em `docs/techlead/pedidos/<ID-da-sua-tarefa>.md` (o quê, por quê, proposta de schema) e siga com um tipo local temporário marcado `// TODO(contrato)`.
- O techlead consolida os pedidos.

## 4. Modelos dos subagentes
Ao chamar seus subagentes pela ferramenta `Agent`, passe o parâmetro `model`:

| Tipo de trabalho | Modelo |
|---|---|
| Implementação comum: código, testes, telas | `sonnet` |
| Mecânico: docs, listas, fixtures, fichas, renomeações | `haiku` |
| Crítico: segurança, concorrência, algoritmo central, algo que já falhou uma vez no sonnet | `opus` |

- A revisão final é sua, no seu próprio modelo.
- Registre no relatório que modelo cada subagente usou.

## 4.1 Janelas e GPU
> **Atualização (2026-10-28):** o usuário deixou o PC só para o desenvolvimento.
> - **Liberado:** o teste visual e a medição de fps, uma de cada vez. Avise o techlead antes de rodar o `perf:fps`.
> - **Continua valendo:** nada de janela desnecessária, `windowsHide` em todos os processos filhos e folga de CPU.

Regra original, de quando o usuário estava jogando:
- **Nenhuma janela visível.**
  - Todo processo filho que você criar (Node `spawn`/`execFile`, Rust `Command`, scripts) usa `windowsHide: true`, ou `CREATE_NO_WINDOW` no Rust, para não piscar console.
  - Playwright e navegadores rodam só em modo headless.
  - O Electron dos testes abre com a janela oculta: `show: false` ou fora da tela, via variável de ambiente de teste. Se o app ainda não suporta isso, **não rode** os testes que abrem janela agora e marque-os como "pendente: janela de testes visuais".
- **Não rode agora** medições de fps/GPU (RNF-04) nem testes de regressão visual: elas disputariam a GPU com o jogo e dariam números falsos. O techlead roda essas medições numa janela própria, depois.
- **Não abra** dev servers no navegador do usuário nem `start <url>`.
- **Builds pesados com folga de CPU:**
  - `cargo build -j 4`;
  - Vitest com `--maxWorkers=4`;
  - Turbo com `--concurrency=2`.

## 4.2 Build, Electron e medição (desde o O3-CORR-2)
- **Antes de E2E ou medição:** rode `pnpm verify:build` (ou `check --json`) e registre o resultado. Não meça sobre um build STALE ou DIFFERENT_BUILD.
- **Abrir o Electron:** só via `pnpm electron:lock run -- <cmd>`, para que dois apps não disputem o pipe do controle.
- **Build de `out/` e `dist/`:** só pelo `pnpm build` da raiz, que grava o carimbo, e uma única vez, no fim da sua tarefa.

## 5. Proibições que continuam valendo
- Nada de `~/.claude/**`.
- Nada de commit, push ou exclusão de dados do usuário: o techlead faz os commits.
- Nada de hooks reais instalados. O instalador só roda contra arquivos temporários nos testes.
