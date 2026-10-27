# ADR-003: Captura híbrida por hooks globais

- Status: Proposto (validar no spike O0-BE-01) · Data: 2026-10-27

## Contexto
- É preciso ver qualquer sessão, do app Claude ou do terminal, inclusive com o Escritório fechado, porque o histórico deve ficar completo.
- É preciso controlar sessões externas: enviar mensagem, pausar e parar.
- Os hooks não podem atrasar nem quebrar as sessões.

## Decisão
1. **Observação.** Hook `type: command` com `async: true` em todos os eventos relevantes. Um script Node puro anexa o JSON recebido no stdin a um arquivo de spool em `%LOCALAPPDATA%/Escritorio/spool/`, um arquivo por dia e processo, com rotação. Ele não bloqueia a sessão e funciona com o app fechado.
2. **Controle.** Hook `type: http` síncrono em `PreToolUse`, `PostToolUse` e `PermissionRequest`, apontando para `http://127.0.0.1:<porta>/hooks/control` com token em header.
   - Sem o app aberto, a falha não é bloqueante e a sessão segue.
   - Com o app aberto, a resposta pode trazer `additionalContext` (mensagem), ficar retida (pausa) ou trazer `permissionDecision: deny` com motivo (parada).
3. **Ingestão.** O app lê o spool com checkpoint e deduplica por `event_id` (hash estável do payload + origem).

## Alternativas
- **Só http.** Perde eventos com o app fechado.
- **Só transcripts.** O formato é interno e não permite controle. Os transcripts ficam como fonte complementar de tokens.
- **Mod/plugin do Claude Code.** Só cobre sessões com o plugin e não tem interface fora do app Claude.

## Consequências
- Duas instalações de hook, mantidas pelo instalador com backup.
- O spool precisa de limpeza depois da ingestão.
- A pausa é limitada pelo timeout do hook (ADR-008).
