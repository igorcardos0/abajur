# R29 (2026-10-29): regras comuns às frentes do dia

O usuário pediu uma rodada de bugs de uso e de funções novas. Quer **rapidez**: o techlead passa as demandas direto aos leads de frontend e backend. Nada de ondas grandes de QA, design ou segurança. Prioridade: o app funcional e um instalador novo hoje.

## Leia antes
1. `C:/Users/igord/.claude/time-dev/PROTOCOLO.md`: o formato do relatório.
2. `docs/techlead/tarefas/_regras-paralelo.md`: §1 (trava do install), §2 (escopo), §4 (modelos dos subs), §4.1 e §4.2.
3. `docs/techlead/status.md`, na seção "Madrugada", e o seu briefing (R29-BE, R29-FE-A ou R29-FE-B).

## Regras
- **Escopo de arquivos.** Mexa só nos caminhos do seu briefing. Os erros de tipo em pacotes de outra frente não são seus.
- **Contratos:** a única exceção ao §3 do `_regras-paralelo.md`.
  - O techlead já mudou o catálogo em `packages/contracts/src/agents.ts`. Entraram a área `video`, o `lead-video` e os subs `video-editor`, `video-finalizador` e `video-motion-designer`, num total de 37 agentes. O visitante `main` agora se chama "Claude Códigos".
  - O R29-BE é dono dos contratos e faz as mudanças de IPC descritas em "Contratos combinados" abaixo. Os FE consomem esse formato. Se a mudança ainda não estiver no arquivo, usem um tipo local marcado `// TODO(contrato R29)`.
- **Não rode:**
  - `pnpm build`, `pnpm verify`, `pnpm dist` nem nada que regrave `apps/desktop/dist`, `apps/web/out` ou `apps/desktop/release`. Uma frente de QA roda E2E sobre o build atual, e o techlead faz o build integrado no fim;
  - `git add`, `commit` ou `push`. O techlead commita.
- **Verificação.** Valem o typecheck, o lint e os testes filtrados do seu pacote (`pnpm --filter <pacote> typecheck|lint|test`), com Vitest em `--maxWorkers=4`.
  - Testes de componente com jsdom são a prova de tela.
  - O teste visual do `office-engine` (headless) está liberado, se não depender do build do app.
- **O PC do usuário está em uso. O Abajur de produção dele está ABERTO**: os processos `Abajur` em `%LOCALAPPDATA%\Programs\Abajur` e uma sessão hospedada `claude.exe`.
  - Nunca feche, abra ou mexa nesse app.
  - O pipe de controle `\\.\pipe\escritorio-ctl-<SID>` é dele. Não rode nada que abra `escritorio-hook-ctl.exe` contra o pipe real.
- **Dados reais do usuário:** só leitura e só para diagnóstico.
  - Copie para o seu scratchpad antes de abrir:
    - `C:\Users\igord\.abajur\spool\2026-10-29\6992c77c-8bee-4fec-982c-d0024841558f.jsonl` (22 MB, hooks da sessão hospedada "galetos");
    - `%LOCALAPPDATA%\Escritorio\escritorio.db` (copie junto o `-wal` e o `-shm` e abra a cópia);
    - o transcript do Claude Code em `C:\Users\igord\.claude\projects\X--projects-galetos\` (`6992c77c-….jsonl`, `subagents/*.jsonl` e `*.meta.json`).
  - Nunca grave nessas pastas. Não copie conteúdo sensível para relatórios: use contagens, tipos e ids.
- **Processos filhos** com `windowsHide: true`. Um Electron por vez, só via `node scripts/electron-lock.mjs run --wait 3600 --owner <id> -- <cmd>`, com a janela oculta.
- **Textos** de interface em PT-BR, no tom do app.
- **Testes.** Toda correção leva teste que falha antes e passa depois. Não apague testes existentes: atualize o esperado quando o comportamento mudou de propósito e explique no relatório.
- **Entrega.**
  - Relatório em `docs/techlead/relatorios/R29-<frente>-<lead>.md` (PROTOCOLO §6), com a lista do que mudou, a evidência de cada item (teste ou saída), os comandos e o que ficou de fora.
  - Devolva um resumo de até 40 linhas.

## Contratos combinados (dono: R29-BE; consumidores: R29-FE-B)
1. **`createHostedSession.input`** ganha os campos opcionais abaixo. Sem `projectKind`, o comportamento é o de hoje.
   - `projectKind`: `'app' | 'site' | 'sistema-web' | 'sistema-windows' | 'design' | 'video' | 'social' | 'outro'`.
   - `videoFormat`: `'reels' | 'stories' | 'shorts' | 'youtube'`. Obrigatório quando `projectKind === 'video'` e proibido nos outros tipos.
   - `videoSource`: `'bruto' | 'prompt'`. Mesma regra do `videoFormat`.
   - O main monta o prompt inicial assim: `/techlead [Tipo: <rótulo>] <descrição>`. No vídeo: `/techlead [Tipo: Vídeo · Formato: <rótulo> · Ponto de partida: <rótulo>] <descrição>`.
   - Rótulos:

     | Campo | Valor | Rótulo |
     |---|---|---|
     | `projectKind` | `app` | Aplicativo (iOS/Android) |
     | | `site` | Site ou landing page |
     | | `sistema-web` | Sistema web |
     | | `sistema-windows` | Sistema para Windows |
     | | `design` | Design ou marca |
     | | `video` | Vídeo |
     | | `social` | Mídia social (posts e cronograma) |
     | | `outro` | Outro |
     | `videoFormat` | `reels` | Reels (Instagram, 9:16) |
     | | `stories` | Stories (9:16) |
     | | `shorts` | Shorts (YouTube, 9:16) |
     | | `youtube` | YouTube (16:9) |
     | `videoSource` | `bruto` | vídeo bruto na pasta do projeto |
     | | `prompt` | do zero, por prompt |

   - O limite de `MAX_MESSAGE_CHARS` vale para o prompt montado.
2. **`resumeSession`**: canal novo, par do `stopSession`, para sessões externas paradas como um todo.
   - Input: `{ sessionId }`.
   - Output: `{ outcome: 'resumed' } | { outcome: 'not_stopped' }`.
   - `nativeConfirmation: 'never'`, `rateLimit: CONTROL_LIMIT`.
3. **`getControlState.output`** ganha `sessionStoppedAt: Timestamp | null`: quando a sessão inteira foi parada.
4. **`answerQuestion`** fica como está. `answers` já aceita texto livre por pergunta, e é com ele que o FE manda "Deixar o agente decidir".
