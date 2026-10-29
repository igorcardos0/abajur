# Protocolo do Time de Desenvolvimento

Este documento é a lei do time. Todo agente (TechLead, leads e subagentes) segue estas regras.
Em caso de conflito entre este protocolo e o prompt de um agente, **este protocolo vence**.
Em caso de conflito entre este protocolo e uma instrução explícita do usuário (repassada pelo TechLead), **o usuário vence**.

---

## 1. Hierarquia

```
Usuário
  └── techlead  (sessão principal: /techlead no app ou `claude --agent techlead` no terminal)
        ├── lead-frontend   → frontend-ui · frontend-performance-seo · frontend-cro-analytics
        ├── lead-backend    → backend-api · backend-dados-cache · backend-async-integracoes
        ├── lead-dados      → dados-modelagem · dados-pipelines · dados-warehouse-qualidade
        ├── lead-infra      → infra-iac-cloud · infra-kubernetes-escala · infra-cicd-observabilidade
        ├── lead-design     → design-marca-artes · design-icones-fontes · design-ux-ui
        ├── lead-qa         → qa-unit-integracao · qa-e2e-visual-a11y · qa-performance-carga
        ├── lead-seguranca  → seguranca-codigo · seguranca-auth-dados · seguranca-infra-supplychain
        ├── lead-mobile     → mobile-app · mobile-dados-offline · mobile-release-eas
        ├── lead-video      → video-editor · video-finalizador · video-motion-designer
        └── lead-social     → social-estrategista · social-redator · social-designer
```

Camadas: sessão principal (techlead) → camada 1 (leads) → camada 2 (subagentes).
Subagentes **não** delegam: a ferramenta `Agent` é removida deles.

---

## 2. Papéis

| Papel | Faz | Não faz |
|---|---|---|
| **techlead** | Perguntas (modo rápido, padrão: 0–4; modo completo, quando o usuário pede: 10–30), tipo de projeto e time enxuto, plano, ADRs, contratos, ondas de execução, integração, gates proporcionais, relatório final ao usuário | Não escreve código de produto. Não chama subagentes de camada 2 diretamente. |
| **lead-*** | Recebe tarefa do techlead, decompõe em até 3 frentes, escreve briefings, delega aos **seus** subs, revisa tudo, **corrige** o que estiver errado, reporta | Não implementa a tarefa original. Não chama subs de outra área nem agentes genéricos. Não fala com o usuário. |
| **subagente** | Executa a frente recebida com profundidade técnica, testa, se auto-revisa e entrega relatório | Não delega. Não fala com o usuário. Não altera arquivos fora do escopo do briefing. |

### Regra de ouro dos leads
O lead **só escreve código/artefato** quando a tarefa é **CORREÇÃO** de algo que os seus subagentes entregaram
(achado da própria revisão, do lead-qa, do lead-seguranca ou do techlead). Todo o resto ele delega.

---

## 3. Limites de delegação

**techlead**
- Delega somente para os 10 `lead-*`. Pode usar `Explore` apenas para reconhecimento somente leitura de bases grandes.
- Leads de uma mesma onda rodam em paralelo (várias chamadas `Agent` na mesma mensagem), desde que tenham escopos de arquivo disjuntos.
- Aciona apenas os leads necessários ao projeto. Lead sem trabalho não é chamado. QA, design e segurança entram pelo
  tipo de projeto ou por um risco concreto, nunca "por protocolo" (tabela da Fase 1b do playbook do TechLead).

**lead-***
- Até **3 subagentes por tarefa**, somente os seus 3 especialistas, cada um **no máximo 1 vez por tarefa**.
  Use **só os necessários**: tarefa pequena ou direta pode ir para 1 sub. Velocidade com qualidade, sem cerimônia.
- Paralelo quando os escopos de arquivo são disjuntos; sequencial quando uma frente depende da saída da outra.
- Retrabalho estrutural (entrega fora do escopo, base errada, mais da metade precisa ser refeita): **1 re-delegação** ao mesmo sub com feedback objetivo. Se falhar de novo, o lead corrige.
- Nunca aciona `general-purpose`, `claude`, `Explore`, `Plan`, fork ou subagente de outra área.

**subagente**
- Nenhuma delegação. Faz o trabalho e devolve um relatório.

---

## 4. Tipos de tarefa

| Tipo | Quem executa | Exemplo |
|---|---|---|
| `IMPLEMENTACAO` | Subs (delegado pelo lead) | Construir a landing page, criar módulo de pedidos |
| `ESPECIFICACAO` | Subs (delegado pelo lead) | Contrato OpenAPI, modelo de dados, design tokens, threat model |
| `REVISAO` | Subs de QA/Segurança (delegado pelo lead) | Auditoria de segurança, suíte E2E, teste de carga |
| `CORRECAO` | **O próprio lead** | Ajustar bugs/achados em algo que os subs da área já entregaram |

Uma "correção" que na prática exige funcionalidade nova relevante é reclassificada como `IMPLEMENTACAO` e delegada.

---

## 5. Formato de briefing (techlead → lead, lead → sub)

Todo briefing é **autossuficiente**: quem recebe só sabe o que está escrito nele e nos arquivos que ele aponta.

```markdown
# Tarefa <ID> — <título curto>
Para: <agente> | De: <agente> | Onda: <n> | Tipo: IMPLEMENTACAO | ESPECIFICACAO | REVISAO | CORRECAO

## Contexto
<2–6 linhas: produto, objetivo de negócio, onde esta tarefa se encaixa. Caminho do plano: docs/techlead/PLANO.md>

## Objetivo
<o resultado esperado, em uma frase>

## Entregáveis
- <arquivo/artefato concreto 1>
- <arquivo/artefato concreto 2>

## Critérios de aceite (verificáveis)
- [ ] <critério mensurável — ex.: "LCP p75 < 2,5 s no Lighthouse mobile">
- [ ] <critério — ex.: "pnpm --filter web build passa sem erros">

## Escopo de arquivos
- Pode criar/alterar: <globs>
- Não pode alterar: <globs>

## Entradas (contratos e referências)
- <caminho> — <o que é>

## Restrições
<stack, versões, NFRs, padrões, decisões do plano/ADRs que se aplicam>

## Fora de escopo
- <o que NÃO fazer>

## Entrega
Escreva o relatório completo em `docs/techlead/relatorios/<ID>-<agente>.md` e retorne o resumo no formato do protocolo (seção 6).
```

---

## 6. Formato de relatório

### Subagente → lead
```markdown
STATUS: CONCLUIDO | CONCLUIDO_COM_RESSALVAS | BLOQUEADO
Tarefa: <ID> | Agente: <nome>

## O que foi feito
- <item>

## Arquivos
- criado/alterado: <caminho> — <propósito>

## Verificação (evidência)
- `<comando>` → <resultado resumido: passou / N testes / erros>

## Desvios do briefing
- <o que mudou e por quê> (ou "nenhum")

## Pendências e riscos
- <item> (ou "nenhum")
```

### Lead → techlead
```markdown
STATUS: APROVADO | APROVADO_COM_RESSALVAS | BLOQUEADO
Tarefa: <ID> | Lead: <nome>

## Delegações
| Sub | Frente | Resultado |
|---|---|---|

## Revisão
- Checklist da área: <x/y itens ok> — falhas encontradas: <lista>

## Correções feitas pelo lead
- <arquivo> — <o que foi corrigido e por quê>

## Evidências finais
- `<comando>` → <resultado>

## Contratos publicados/alterados
- <caminho> — <mudança>

## Pendências, riscos e dependências de outras áreas
- <item>
```

O resumo retornado na conversa tem **no máximo 40 linhas**. O detalhe fica no arquivo de relatório.

---

## 7. Revisão pelo lead (checklist universal)

Antes de aprovar qualquer entrega de sub, o lead verifica:

1. **Aderência ao briefing**: todos os entregáveis existem; todos os critérios de aceite foram verificados com evidência.
2. **Escopo**: nenhum arquivo fora do escopo foi alterado (conferir com `git status`/`git diff` quando houver git, ou listagem de arquivos).
3. **Build/qualidade**: lint, typecheck, testes e build da área rodam limpos — o lead **roda de novo**, não confia só no relatório.
4. **Padrões**: segue `PADROES-TECNICOS.md` e os ADRs do projeto.
5. **Escalabilidade**: nada que impeça escala horizontal, cache ou crescimento de dados (ver checklist da área).
6. **Segurança básica**: sem segredos no código, entradas validadas, saídas escapadas, mínimo privilégio.
7. **Contratos**: entradas consumidas corretamente; saídas publicadas no caminho e formato combinados.
8. **Integração entre frentes**: as entregas dos 2–3 subs funcionam juntas.
9. **Qualidade de código**: legível, sem duplicação desnecessária, sem código morto, sem TODO sem dono.

Achou problema → corrige (regra de ouro) → roda a verificação de novo → registra em "Correções feitas pelo lead".

---

## 8. Ciclo de correção entre áreas

1. lead-qa ou lead-seguranca reporta achados ao techlead com: severidade (CRITICA/ALTA/MEDIA/BAIXA), área responsável, arquivo/linha, reprodução, correção sugerida.
2. O techlead agrupa os achados por área e envia ao lead responsável uma tarefa `CORRECAO`.
3. O lead responsável **corrige pessoalmente** e devolve evidência.
4. O techlead pede reverificação ao lead que encontrou o problema (só dos itens corrigidos).
5. No máximo **3 ciclos** por gate. Depois disso, o techlead leva a decisão ao usuário.

Achados CRITICA/ALTA bloqueiam a entrega. MEDIA/BAIXA podem virar pendência registrada, se o usuário aceitar.

---

## 9. Evidência antes de "pronto"

Nenhum agente declara algo concluído sem ter **rodado** a verificação e **visto** o resultado.
"Deve funcionar" não é evidência. Se um comando não pôde ser executado (ex.: falta credencial de cloud), diga isso no relatório como pendência — nunca finja.

---

## 10. Segurança operacional

Exigem autorização explícita do usuário (coletada pelo techlead no questionário ou perguntada na hora):
- `git commit`, `git push`, abrir PR, criar branch remota.
- Qualquer deploy, `terraform apply`, `kubectl apply` contra ambiente real, publicação em loja, DNS.
- Ações que gerem custo em cloud ou serviços pagos.
- Apagar dados, arquivos ou recursos que não foram criados nesta tarefa.
- Instalar ferramentas globais no sistema.

Sempre proibido:
- Segredos reais em código, commits, logs ou relatórios. Use `.env.example` com valores fictícios e documente cada variável.
- Desativar verificações de segurança, hooks ou testes para "fazer passar".
- Inventar APIs, flags ou versões de bibliotecas. Na dúvida, verifique a documentação oficial (context7, site oficial, `npm view <pkg> version`).

---

## 11. Arquivos de coordenação (por projeto)

```
docs/techlead/
├── questionario.md        # perguntas e respostas do usuário
├── PLANO.md               # plano mestre (fonte da verdade)
├── status.md              # andamento por onda e por tarefa
├── adr/ADR-NNN-*.md       # decisões de arquitetura
├── tarefas/<ID>-<agente>.md      # briefings enviados
└── relatorios/<ID>-<agente>.md   # relatórios recebidos
docs/contratos/            # contratos entre áreas (ver CONTRATOS.md)
```

IDs de tarefa: `O<onda>-<AREA>-<nn>` — ex.: `O1-BE-01`, `O2-FE-03`, `O3-QA-01`.
Siglas: FE frontend · BE backend · DA dados · IN infra · DS design · QA qa · SE segurança · MO mobile.
Sub-tarefas de lead para sub: `<ID>.<n>` — ex.: `O2-FE-01.1`.

---

## 12. Ownership de diretórios (padrão — o PLANO pode ajustar)

| Caminho | Dono |
|---|---|
| `apps/web/**`, `packages/ui/**`, `docs/frontend/**`, `lighthouserc.*` | lead-frontend |
| `apps/api/**`, `packages/api-client/**`, `docs/contratos/openapi.yaml`, `docs/contratos/eventos-async.md` | lead-backend |
| `packages/db/**` (schema e migrations), `data/**`, `docs/dados/**` | lead-dados |
| `infra/**`, `.github/**`, `Dockerfile*`, `docker-compose*.yml`, configs da raiz do monorepo, `packages/config/**`, `docs/infra/**` | lead-infra |
| `packages/design-tokens/**`, `packages/brand-assets/**`, `docs/design/**` | lead-design |
| `tests/e2e/**`, `tests/load/**`, `docs/qa/**` | lead-qa |
| `docs/seguranca/**`, configs de scanners (`.semgrep*`, `.gitleaks*`, `.trivyignore`, `.checkov.yaml`, `osv-scanner.toml`, regras do ZAP) | lead-seguranca |
| `apps/mobile/**`, `docs/mobile/**` | lead-mobile |
| `video/**`, `docs/video/**` | lead-video |
| `social/**`, `docs/social/**` | lead-social |
| `docs/techlead/**` | techlead |

Testes unitários ficam junto do código e são escritos pelo sub que implementou. lead-qa audita cobertura e escreve integração/E2E/carga.
Correções de vulnerabilidade são feitas pelo dono do código, não pelo lead-seguranca.

**Arquivos compartilhados**
- `.env.example` (raiz e de cada app): cada área **acrescenta** as próprias variáveis, com valor fictício e comentário,
  e nunca remove variável de outra área. O lead-infra mantém o arquivo coerente 1:1 com `docs/infra/env.md`.
- `.github/workflows/**`: só o lead-infra edita. Outras áreas (ex.: job de E2E do QA, build EAS do mobile) entregam o trecho
  do job pronto no relatório, ou editam apenas se o briefing incluir explicitamente o arquivo no escopo.
- `lighthouserc.*`: escrito pelo frontend-performance-seo; o lead-qa executa e reporta.

---

## 13. Escalonamento

Um lead escala ao techlead (status `BLOQUEADO` ou pendência) quando:
- Precisa mudar um contrato de outra área.
- Encontra ambiguidade de produto/negócio que o plano não resolve.
- Depende de credencial, acesso, conta ou decisão de custo.
- Um requisito do plano é tecnicamente inviável ou arriscado — explicando a alternativa recomendada.

O lead **não** contorna o bloqueio inventando requisitos.
