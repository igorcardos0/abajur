# Gates O3: O3-QA-01 (lead-qa) e O3-SE-02 (lead-seguranca)
De: techlead | Onda: 3 | Tipo: REVISAO | Modelos: QA no Sonnet (esforço alto), Segurança no Opus (esforço alto)

## Contexto
O Abajur (nome de código Escritório) chegou ao fim da onda 2. O app real abre, o smoke passa 53/53 e os fluxos 1 a 6 rodaram no Electron.

Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Leia antes:
- `docs/techlead/PLANO.md`, nas seções O3 e de qualidade e segurança;
- `docs/techlead/status.md`;
- os relatórios em `docs/techlead/relatorios/` (O1-*, O2-*, O3-SE-00, O3-IN-CORR-01);
- `docs/qa/estrategia.md`;
- `docs/seguranca/gate-o3.md`;
- `docs/seguranca/revisao-o3-antecipada.md`;
- `docs/techlead/tarefas/_regras-paralelo.md`.

O usuário não está usando o PC. A janela visível e a GPU estão liberadas, mas rode uma medição de fps de cada vez.

## O3-QA-01 (lead-qa)
- Revisão completa da qualidade em todos os pacotes e apps: cobertura, testes frágeis, contratos, critérios de aceite do PLANO, RF-01 a RF-23 e RNF-01 a RNF-12.
- Automatize os fluxos F1 a F7 que hoje estão como `fixme` em `tests/e2e`: escritório com fixtures no app real, regressão visual com o motor determinístico e axe nas telas.
  - Use userData e `CLAUDE_CONFIG_DIR` isolados.
  - Não instale hooks no `~/.claude` real.
  - Diálogos nativos só com stub de teste.
- Meça o RNF-04 no app real com 33 agentes. O gancho `window.__escritorioPerf` existe, e a flag de perf está em `ESCRITORIO_PERF=1`.
- Rode o `pnpm verify` integrado na raiz e registre a saída.
- Entregue os achados com severidade, área dona, arquivo:linha, reprodução e correção sugerida.

## O3-SE-02 (lead-seguranca)
- O gate formal, conforme `docs/seguranca/gate-o3.md`.
- Reverifique os 33 achados SEC-001 a SEC-033 da O3-SE-00 e os achados das revisões automáticas: SEC-004b na versão 1.1.3, pré-voo e controle.
- Revise o que ficou fora do escopo na O3-SE-00:
  - `apps/desktop/src/main/{control,ingest,ipc,secrets,transcripts,notifications,hooks-config}`;
  - `apps/desktop/src/session-host`;
  - `packages/db`;
  - `apps/web` (store, adaptador IPC e uso de `trustRedacted`);
  - o preload.
- Rode as PoCs pendentes, SEC-007, SEC-008 e o servidor de pipe impostor, e o harness de contorno do gate de supply chain (B01 a B40).
- O redact Rust está sendo igualado à versão 1.1.3 pelo lead-backend #8. Revise isso por último e registre a versão e o hash que você revisou.
- Não instale ferramentas que exijam download ou Docker. Isso aguarda o usuário. Use o que estiver no repositório e no PATH.
- Atualize o threat model: SR-047 em 8 s, SR-081 com allowlist, SR-NEW-01 a SR-NEW-09 e o custo do SEC-004b.

## Regras para os dois
- Só leitura no código de produção. As correções viram CORRECAO que o techlead envia aos donos.
- Severidades CRITICA e ALTA bloqueiam a entrega.
- Chame os subagentes em primeiro plano, com o parâmetro `model`, e não devolva a tarefa com subagente rodando.

## Entrega
- `docs/techlead/relatorios/O3-QA-01-lead-qa.md`
- `docs/techlead/relatorios/O3-SE-02-lead-seguranca.md`

Resumo de até 40 linhas, com os achados agrupados por área dona.
