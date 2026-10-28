# O3: correções do ciclo 2 (gate de qualidade O3-QA-01 reprovado)
De: techlead | Tipo: CORRECAO | Ciclo 2 de no máximo 3

O gate de qualidade reprovou com 5 achados de severidade ALTA. Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Leia antes:
- `docs/techlead/relatorios/O3-QA-01-lead-qa.md`
- `docs/qa/relatorio-2026-10-28.md`, com o detalhe de cada achado QA-NNN
- `docs/qa/auditoria-o3/`
- `docs/techlead/pedidos/O3-QA-01.md` (P-301..P-324)
- `docs/techlead/tarefas/_regras-paralelo.md`

O usuário está usando o PC:
- nada de fps;
- janela oculta;
- CPU com folga;
- **não rode build de out/ ou dist/ enquanto outra área estiver testando.** Faça o build uma vez, no fim, e avise no relatório.

## Regras
- Cada achado leva um teste que o reproduz.
- Atualize a linha de cada QA corrigido em `docs/qa/relatorio-2026-10-28.md`, na coluna "correção". O veredito é do lead-qa.
- Subagentes em primeiro plano. Não devolva a tarefa com subagente rodando.

## lead-backend
- **ALTA, QA-101:** o estado `unconfirmed` (60 s) de mensagem não tem quem o produza. Implemente a transição no controle e no runtime.
- **ALTA, QA-102:** a trilha RF-21/SR-040 registra só 5 das 16 ações do usuário. Registre as 16.
- **ALTA, QA-103:** ramos do instalador sem teste. Cubra-os.
- **MÉDIA:**
  - QA-104, 105, 106, 109, 112, 115, 118, 121, 122, 210, 212 e 214;
  - QA-211: um gancho de SDK simulado para o E2E do F4, passos 8 a 17, sem modelo real.
- **Contrato:** expor `lastErrorCode` em `ConnectionState`, para a UI mostrar os códigos de disco e de banco. Esse é o pedido do O3-CORR-1b-lead-frontend.

## lead-frontend
- **ALTA, QA-221:** nos builds a partir de 11:37, clicar num link de navegação não navega. A URL e o `<main>` ficam iguais, sem erro no console e sem violação de CSP. Ir direto pela URL funciona.
  - Investigue a causa no app real, com janela oculta.
  - Suspeitas: o Trusted Types imposto, o postbuild `flatten-segments` e o router do Next.
  - Corrija e escreva um E2E que clique em todos os links da navegação.
- **ALTA, QA-213:** o axe aponta `link-in-text-block` (serious) em `/metricas/`.
- **MÉDIA:**
  - QA-107, 108, 110, 111, 201, 202, 204, 216 e 219;
  - QA-220: a cena precisa congelar (modo determinístico no app) para existir baseline visual.
- **Quando o backend expuser `lastErrorCode`:** ligue o `computeBanners` ao `ingestCodeText`.

## lead-infra
- QA-302: o build não bate com a fonte. Faça o build reprodutível ou crie uma checagem de que o `out/`/`dist/` corresponde ao HEAD.
- QA-306.

## lead-qa
- Ajuste dos specs aos selects nativos:
  - `a11y/screens.spec.ts:172-173`
  - `flows/f6-metricas-fixture.spec.ts:224-226`
- Tire da lista de exceções do Select as violações de style-src. O select nativo mede 0 violações.

## Decisões do techlead
- **QA-303 (RNF-06):** RAM e CPU são medidas por `app.getAppMetrics()` no app real, somando todos os processos.
  - Meta: até 600 MB de memória (working set) com 1 sessão ao vivo.
  - Meta: até 5 % de CPU em média com a cena ociosa.
  - Registre o critério no PLANO.
- **QA-304 (RNF-01):** o critério é total − piso de processo ≤ 10 ms no p95, como decidido na v1.2 do PLANO.

## Entrega
Relatório em `docs/techlead/relatorios/O3-CORR-2-<lead>.md`, com resumo de até 40 linhas.
