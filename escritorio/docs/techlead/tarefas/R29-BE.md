# R29-BE: lead-backend. Bugs da sessão hospedada "galetos", "Parar" de sessão externa e contratos novos

Leia antes o `R29-_comum.md`.

**Seus caminhos:** `apps/desktop/**` (exceto `dist/` e `release/`), `packages/contracts/**`, `packages/core/**`, `packages/db/**` e `packages/hooks/**`.
- Se mexer no Rust dos hooks, rode `cargo test -j 4`. O binário staged do instalador é regerado pelo techlead no fim.
- **Não mexa** em `apps/web/**`, `packages/office-engine/**`, `packages/brand-assets/**` nem em `packages/design-tokens/**`.

## Contexto do que o usuário viu
O usuário abriu pelo Abajur a sessão hospedada "galetos": `/techlead`, um site institucional, pasta `X:\projects\galetos`, session_id `6992c77c-8bee-4fec-982c-d0024841558f`. O TechLead lançou os leads em **segundo plano** (`requestShape: "background"` no `subagents/*.meta.json`), e os leads chamaram os subs em primeiro plano.

**Fato já medido pelo techlead:** a sessão hospedada gravou também no spool dos hooks (`~/.abajur/spool/2026-10-29/6992c77c….jsonl`, 22 MB). O `createHostedSession` usa por padrão `settingSources ["user"]`, então os hooks reais do usuário em `~/.claude/settings.json` rodam dentro do CLI do SDK. **A mesma sessão chega por duas fontes:** `source: sdk` (stream do host) e `source: hook` (spool).

## Itens (todos com teste)

### B1. Timeline com eventos repetidos 2 ou 3 vezes (sessão hospedada)
- Diagnostique com a cópia do banco: conte os eventos da sessão `6992c77c…` por `source` e por `kind`, e ache os pares duplicados.
- Ache também a terceira cópia, se houver. Suspeitas: o `usage` repetido por bloco ou o reprocesso do ingest.
- Esperado: cada acontecimento aparece **uma vez** na timeline e nas métricas.
- Decida a fonte canônica por tipo de evento numa sessão hospedada, **sem perder subagentes** (veja o B3). Duas direções aceitas:
  1. o ingest descarta ou funde os eventos de hook de um `session_id` que o main sabe ser hospedado;
  2. o host marca o ambiente do CLI e o hook sai em silêncio.

  A direção 1 não exige binário novo. Documente a escolha.
- Corrija também o que já está gravado: uma sessão hospedada antiga não pode continuar duplicada ao abrir. Pode ser na leitura, na migração ou no reprocesso; a escolha é sua, com teste.

### B2. Contador inflado: "22 trabalhando / 11 pensando / 11 ocioso"
- O time da sessão tinha o TechLead, 3 leads e alguns subs, mas o contador somou 44.
- Ache onde a contagem nasce: o reducer em `packages/core/src/office-state`, o snapshot ou a fonte duplicada do B1.
- Esperado: cada agente real conta uma vez, num estado só.
- Se a causa estiver na contagem do `apps/web`, escreva no relatório o arquivo e a linha para o R29-FE-B. Não corrija o web.

### B3. Subagentes da sessão hospedada não aparecem
- Sintomas: "1 agente ativo", e o TechLead fica "ocioso" com 3 subagentes trabalhando.
- Hipótese forte: leads em segundo plano (`run_in_background`) não aparecem no stream do SDK como um `agent_start` comum, ou aparecem sem `parent_tool_use_id`. Confira no transcript (`subagents/*.meta.json`, com `toolUseId`, `parentAgentId` e `spawnDepth`) e nos hooks (SubagentStart e SubagentStop).
- Esperado:
  - todo lead e todo sub da sessão hospedada aparece, com o pai certo e o estado certo;
  - enquanto houver subagente em segundo plano trabalhando, o TechLead **não** fica "ocioso": fica "trabalhando" ou "esperando a equipe", o estado mais próximo que o contrato já tiver;
  - o fim de cada subagente fecha o estado dele.

### B4. "Erro numa ferramenta" sem a mensagem
- Esperado: `tool_error` carrega um resumo curto e redigido do erro, no máximo uns 300 caracteres e passando pelo redact, para a timeline mostrar "Erro em Bash: <resumo>".
- Vale para as duas fontes: o `tool_result` com `is_error` no SDK e o `PostToolUseFailure` ou equivalente nos hooks.
- Siga o contrato de eventos. Se precisar de campo novo, acrescente-o opcional, com teste de contrato.

### B5. Motivo do cartão de permissão em inglês
- O cartão mostra o `decisionReason` ou o texto do SDK em inglês.
- Esperado: o motivo sai em PT-BR do main ou host.
  - Mapeie os motivos conhecidos do SDK, por exemplo regra de pasta, modo, fora do diretório de trabalho e comando composto.
  - O resto cai num texto genérico em PT-BR que cita a ferramenta.
- O original não pode aparecer como fala principal.

### B6. "Parar" de sessão externa bloqueia para sempre
- O que aconteceu: o usuário clicou em "Parar". A sessão do TechLead dele no Claude Desktop ficou negando toda ferramenta para sempre, sem "Retomar", e sem deixar claro qual sessão ia parar.
- Esperado:
  1. **Confirmação nativa** do `stopSession`: o texto nomeia a sessão, com o nome da pasta, a origem (Claude Code externo ou hospedada pelo Abajur), o início (hora local) e o prompt inicial resumido, se houver. E diz como desfazer: "Para continuar, clique em Retomar no Abajur ou mande uma nova mensagem nessa sessão."
  2. **`resumeSession`** (contrato combinado) tira a parada da sessão inteira. O `getControlState` devolve `sessionStoppedAt`.
  3. **Retomada automática:** quando chega um prompt novo do usuário nessa sessão (UserPromptSubmit pelo hook), a parada da sessão cai sozinha. É o humano no comando. Registre em log, sem conteúdo.
  4. A mensagem de negação ao agente fica em PT-BR e clara: o usuário parou a sessão pelo Abajur, então o agente não deve tentar de novo, deve encerrar o turno e esperar.
  5. A parada persistida antiga também tem como ser retomada. Hoje existe uma parada viva no `control/` real do usuário: **não mexa nela**. Ele vai usar o Retomar no build novo.
- Testes de domínio e de serviço. Nada que abra o pipe real.

### B7. Tipo de projeto no "Novo projeto"
Implemente o item 1 dos "Contratos combinados" (contracts e o `handlers-hosted.ts`, que monta o prompt), com testes de contrato e de handler.

### B8. Contratos `resumeSession` e `sessionStoppedAt`
São os itens 2 e 3 dos "Contratos combinados", com o handler, o preload e a allowlist de canais. Siga o padrão do `resumeAgent`.

## Achados da QA-REV-USO
Uma frente de QA está consolidando a reverificação. Se o techlead mandar achados no meio do caminho, eles entram como B9 em diante.
