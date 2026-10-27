# Tarefa O1-QA-00: Estratégia de testes e estrutura de E2E e desempenho
Para: lead-qa | De: techlead | Onda: 1 (adiantada) | Tipo: IMPLEMENTACAO | Modelo: Sonnet, esforço médio

## Contexto
O Escritório é um app desktop Windows em Electron 45 + Next 16 (export estático servido por `app://`). Ele mostra o time de agentes do Claude Code num escritório isométrico em PixiJS.

- Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.
- Os gates de qualidade são da onda 3 (O3-QA-01) e a validação real é da onda 4 (O4-QA-02).
- Esta tarefa adianta a estrutura para que essas ondas andem rápido.

Leia antes:
- `docs/techlead/PLANO.md`: §5, §6 (todos os RNF, em especial RNF-04), §13 qualidade, O3 e O4;
- o runbook `docs/infra/runbook.md` e o relatório `docs/techlead/relatorios/O0-IN-01-lead-infra.md` (o smoke do Electron já existe em `apps/desktop`);
- a UX em `docs/design/ux/` (o design ainda está terminando) e `docs/seguranca/gate-o3.md`;
- `docs/techlead/tarefas/_regras-paralelo.md` (**obrigatório**).

## Entregáveis
1. **`docs/qa/estrategia.md`:**
   - pirâmide de testes por pacote;
   - o que cada gate da onda 3 vai verificar;
   - matriz RF/RNF → teste;
   - fluxos críticos 1–6 do plano em casos de teste E2E escritos (passos e resultado esperado), mesmo que ainda não automatizados.
2. **`tests/e2e`:** Playwright com `_electron`.
   - Abre o app construído (`apps/desktop`) e faz um smoke real: a janela abre, a CSP está aplicada e o renderer não tem acesso a Node.
   - Helpers para alimentar o app com as fixtures, quando o adaptador de fixtures existir (O1-FE-01b).
   - axe pronto para os painéis.
   - Regressão visual com `toHaveScreenshot`, usando o modo determinístico do motor (vem na O1-FE-01a). Deixe o esqueleto e os testes marcados `fixme` até lá.
3. **`tests/perf`:** a estrutura de medição do RNF-04 (≥ 55 fps p50 e ≥ 45 fps p5, ≤ 16 ms por frame no p95, 33 agentes, 1080p).
   - Trace do Chromium pelo Playwright e cálculo dos percentis a partir dos frames.
   - Valide o medidor numa página de teste própria que anima canvas, para provar que funciona antes de o motor existir.
4. **Workspace:** `tests/*` não está no `pnpm-workspace.yaml`, que é da infra.
   - A O1-IN-03 (lead-infra, em paralelo) vai incluir `tests/e2e` e `tests/perf`.
   - Crie os `package.json` desses pacotes. Se a inclusão ainda não tiver acontecido quando você precisar instalar, espere e verifique de novo. Se passar de 30 min, registre no relatório.
   - Não edite arquivos da raiz.

## Critérios de aceite
- [ ] O smoke E2E roda contra o app construído e passa: comando + saída.
- [ ] O medidor de fps é validado na página de teste, com percentis calculados e saída registrada.
- [ ] A estratégia cobre todos os RF e RNF do plano com o teste correspondente.
- [ ] O lint e o typecheck dos novos pacotes estão verdes.

## Escopo de arquivos
- **Pode:** `tests/e2e/**`, `tests/perf/**` e `docs/qa/**`.
- **Não pode:** `apps/**`, `packages/**`, a raiz e `tests/fixtures/**`.
- Se o app precisar de um gancho de teste, como uma flag ou um `data-testid`, peça em `docs/techlead/pedidos/O1-QA-00.md`.

## Entrega
Relatório em `docs/techlead/relatorios/O1-QA-00-lead-qa.md`. Resumo até 40 linhas.
