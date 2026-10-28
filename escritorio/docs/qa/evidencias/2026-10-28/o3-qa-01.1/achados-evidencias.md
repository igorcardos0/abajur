# Evidências curtas dos achados QA-101, QA-102 e QA-106 (O3-QA-01.1, 2026-10-28)

## QA-101: produtores de `unconfirmed` (status de mensagem)
```
$ rg -n "unconfirmed" apps/desktop/src --glob "!*.test.ts" --glob "!**/test-support*"
apps/desktop/src\main\notifications\notifier.ts:55:export type SessionTrust = 'hosted' | 'confirmed' | 'unconfirmed';
apps/desktop/src\main\notifications\notifier.ts:92:  /** Who vouches for a session (SR-103). Default: everything unconfirmed. */
apps/desktop/src\main\notifications\notifier.ts:168:  const trust = options.sessionTrust ?? (() => 'unconfirmed' as const);
apps/desktop/src\main\notifications\notifier.ts:482:      t = 'unconfirmed';
apps/desktop/src\main\control\domain\control-state.ts:30: * Statuses the control server itself sets (contract v1.2 `MessageStatusSchema`); `sent`, `unconfirmed` and `canc
apps/desktop/src\main\ipc\runtime.ts:278:      return targets.some((t) => t.target.sessionId === sessionId) ? 'confirmed' : 'unconfirmed';

$ grep -c unconfirmed apps/desktop/dist/main/index.mjs apps/desktop/dist/main/control-server.mjs apps/desktop/dist/main/chunks/src.mjs
apps/desktop/dist/main/index.mjs:3
apps/desktop/dist/main/control-server.mjs:0
apps/desktop/dist/main/chunks/src.mjs:2

$ grep -n unconfirmed apps/desktop/dist/main/index.mjs
5320:	const trust = options.sessionTrust ?? (() => "unconfirmed");
5595:			t = "unconfirmed";
9563:?? []).some((t) => t.target.sessionId === sessionId) ? "confirmed" : "unconfirmed";
```

## QA-102: onde nasce `user_action` e quais ações existem
```
$ import USER_ACTIONS de packages/contracts/src/events.ts
16 message,pause,resume,stop_agent,stop_session,approve_once,approve_session,deny,answer_question,create_session,set_permission_mode,install_hooks,uninstall_hooks,set_api_key,remove_api_key,delete_project

$ rg -n "kind: .user_action." apps/desktop/src --glob "!*.test.ts"
apps/desktop/src\main\control\api\control-api.ts:386:      kind: 'user_action',

$ rg -n "action: .(message|pause|resume|stop_agent|stop_session)." apps/desktop/src/main/control/api/control-api.ts (primeiras)
366:    readonly action: 'message' | 'pause' | 'resume' | 'stop_agent' | 'stop_session';

$ grep -c approve_once apps/desktop/dist/main/index.mjs
0

$ rg -n "approve_once|approve_session|answer_question|install_hooks|set_api_key|delete_project|create_session|set_permission_mode" apps/desktop/src --glob "!*.test.ts" --glob "!**/*.md" (arquivos)
```

## QA-106: ctl-key e PSModulePath
```
PowerShell 7 + pnpm: 1 falha em 37 (Get-Acl failed) nas 3 execuções; Git Bash: 37/37 (2 execuções, uma com cobertura).
Com PSModulePath do PowerShell 7 injetado no Git Bash: falha igual (reproduzido).
```
