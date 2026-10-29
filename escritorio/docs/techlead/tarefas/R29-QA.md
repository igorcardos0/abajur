# R29-QA: consolidar o relatório da QA-REV-USO, que parou sem entregar

Você faz o papel do lead-qa nesta tarefa, **sozinho e sem subagentes**. O usuário pediu menos QA e mais rapidez. Prazo-alvo: cerca de 90 minutos de trabalho.

## O que aconteceu
- A QA-REV-USO, que é a reverificação no build do `c4746af` das correções dos bugs de uso de 2026-10-28, foi interrompida antes do relatório.
- Os subagentes dela deixaram:
  - evidências em `docs/qa/evidencias/rev-uso-2026-10-29/`:
    - `unit/`: rodadas r1 e r2 dos testes unitários e reexecuções isoladas;
    - `uso01/`: frente B dos hooks no layout novo e capturas;
    - `hospedada/`: capturas do USO-02;
  - specs novas, ainda não commitadas:
    - `tests/e2e/specs/uso/` (avisos, histórico, hospedada e permissões);
    - `tests/e2e/specs/uso01/`;
    - os helpers `tests/e2e/helpers/uso-hosted.ts` e `uso01.ts` e o `tests/e2e/real/uso01-msix-hook.ts`;
  - alterações não commitadas em `tests/e2e/helpers/hosted-script.ts` e nas specs `flows/f2|f3|f4`.
- Não existe `docs/techlead/relatorios/QA-REV-USO-lead-qa.md` nem os relatórios `.1` e `.2`.

## Leia antes
- `docs/techlead/tarefas/QA-REV-USO._comum.md`: regras de isolamento, fatos do ambiente, formato de achado e tabela de vereditos. **Tudo continua valendo**, com uma ressalva: o app de produção do usuário continua ABERTO, então os casos de controle seguem `NAO_VERIFICAVEL_AQUI`.
- `QA-REV-USO.1-qa-unit-integracao.md` e `QA-REV-USO.2-qa-e2e-visual-a11y.md`: o que cada frente devia verificar.
- `docs/qa/bugs-uso-2026-10-28.md`: a lista USO-01 a USO-13 e C-11 a C-18.

## O que fazer
1. **Leia as evidências** que já existem e extraia os vereditos que elas sustentam.
   - Os testes unitários deram 2 falhas no desktop e 3 no web na rodada cheia. Todas são de tempo: RNF-02, RNF-05, seek e preload.
   - As reexecuções isoladas passaram, menos uma do RNF-02 isolado no desktop (p95 de 1.649 ms contra o limite de 1.000).
   - Classifique: sobrecarga do ambiente ou regressão. Se precisar, reexecute **só esses testes**, um de cada vez, com `--maxWorkers=1`.
2. **Rode as specs novas uma vez** (`tests/e2e/specs/uso/*` e `uso01/*`) pela trava do Electron, com a janela oculta e o sandbox.
   - O `dist` e o `out` são do `c4746af`, o mesmo código do instalador que o usuário tem.
   - O `verify:build` pode acusar STALE porque o techlead e outras frentes estão mexendo nas fontes agora (frentes R29). Isso é esperado: registre e siga, porque o build continua sendo o do instalador.
   - Não rode `pnpm build`.
   - Uma rodada basta. Se uma spec falhar, decida se é defeito do produto ou da spec. A spec é sua: corrija a spec e rode de novo. Defeito do produto vira achado.
3. **Escreva** `docs/techlead/relatorios/QA-REV-USO-lead-qa.md` com:
   - a tabela de vereditos de **todos** os itens (USO-01 a 13 e C-11 a 18), cada um com a evidência;
   - os achados novos (USO-14 em diante), no formato do comum;
   - a lista "**O QUE IMPEDE O USO**", em ordem de prioridade, com o dono de cada item (lead-backend ou lead-frontend);
   - a situação das specs novas: quais passam, quais têm `fixme` e por quê.
4. **Não mexa** em código de produto (`apps/**`, `packages/**`, `scripts/**`). Três frentes (R29-BE, R29-FE-A e R29-FE-B) estão alterando esse código agora. O seu escopo é `tests/e2e/**`, `docs/qa/**` e o seu relatório.
5. **Não faça** `git add`, `commit` ou `push`. Não instale nada e não toque no `~/.claude`, no `.abajur`, no `%LOCALAPPDATA%\Escritorio` nem no app de produção do usuário.
6. Devolva um resumo de até 40 linhas, com a lista "O QUE IMPEDE O USO" no topo.
