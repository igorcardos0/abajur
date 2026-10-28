# Relatorio de qualidade do Abajur, gate O3-QA-01 (2026-10-28)

Veredito: **REPROVADO** (5 achados ALTA abertos) e desempenho **pendente da janela de testes**.
Relatorio completo do lead: `docs/techlead/relatorios/O3-QA-01-lead-qa.md`. Detalhe: `docs/qa/auditoria-o3/` (cobertura, fragilidade, contratos, matriz RF/RNF, checkboxes, achados), `docs/techlead/relatorios/O3-QA-01.{1,2,3}-*.md`, `docs/qa/relatorio-carga-2026-10-28.md`.

| Frente | Estado | Numero-chave |
|---|---|---|
| Unitarios e integracao | 9 pacotes rodados 2x | 5.000+ testes; 3 pacotes com falha intermitente (office-engine, core, desktop) |
| Cobertura (linhas/ramos) | medida sem instalar nada | core 99,2/91,2; desktop 88,3/80,0; contracts 95,9/83,0 |
| Mutacao de constantes de regra | 20 mutacoes | 9 sobreviveram: 8 regras sem teste que fixe o valor |
| E2E F1-F7 no app real | 141 testes, 19 arquivos | verdes 2x por fatia no build 06:41; suite completa 2x nao obtida; build trocado 5x |
| axe + teclado | 20 estados + 13 testes de teclado | 1 serious (QA-213) |
| Visual | nenhuma baseline aceita | cena nao congelavel (QA-220) |
| RNF-03 integridade | ATENDIDO | 0 perdidos, 0 duplicados em 5 condicoes |
| RNF-01/02/04/05/06/07 | NAO_VERIFICADO_AGUARDA_JANELA | comandos prontos em `tests/perf` |

Bloqueios (ALTA): QA-101, QA-102, QA-103 (backend); QA-213, QA-221 (frontend). Lista completa por area dona no relatorio do lead.
