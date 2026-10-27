# ADR-008: Semântica de controle dos agentes

- Status: Proposto (validar no spike O0-BE-01, itens c, d, e, i) · Data: 2026-10-27

## Decisão

| Ação | Sessão externa (hooks) | Sessão hospedada (SDK) |
|---|---|---|
| Mensagem | Fica na mailbox até o próximo `PreToolUse`/`PostToolUse` do `agent_id` alvo. É entregue em `additionalContext`, rotulada como "Mensagem do usuário via Escritório". Status: na fila → entregue | Agente principal: `streamInput`. Subagente: mailbox via hook do SDK, com a mesma semântica |
| Pausar | `PreToolUse` do alvo segura a resposta até "retomar" ou até o timeout configurado. Se o timeout estourar, o agente segue e o app avisa | Mesmo mecanismo, pelo hook do SDK |
| Parar | Confirmação no app, depois `permissionDecision: deny` com o motivo "Parado pelo usuário" nos próximos passos do alvo, até ele encerrar | `interrupt()` da sessão, ou deny por agente via hook |
| Permissões | `PermissionRequest` é mostrado no app. Responder pelo app só se o spike provar que é seguro | Cartões no app via `canUseTool`: aprovar, negar, aprovar para a sessão |
| AskUserQuestion | Só mostra e notifica (premissa P5) | Formulário no app via `canUseTool`, com a resposta devolvida ao TechLead |

- Toda ação do usuário entra na trilha (RF-21).
- O texto do usuário nunca altera permissões nem é tratado como instrução de sistema.

## Consequências
- Funciona em qualquer sessão, sem plugin.
- A latência de uma mensagem depende do próximo passo do agente (premissa P6).
