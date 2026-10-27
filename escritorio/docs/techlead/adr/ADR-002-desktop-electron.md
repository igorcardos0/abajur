# ADR-002: App desktop com Electron e Next.js em export estático

- Status: Proposto · Data: 2026-10-27 · Decisor: usuário (Electron) + techlead (forma)

## Contexto
O usuário quer um app desktop instalável. O backend precisa de Node para o Agent SDK, o SQLite e o servidor de controle.

## Decisão
- **Processos do Electron:**
  - o processo principal roda o runtime;
  - o preload expõe uma API tipada por `contextBridge`;
  - as sessões hospedadas rodam em `utilityProcess`.
- **Renderer:** Next.js App Router com `output: 'export'`, servido por protocolo `app://` em produção e por `next dev` em desenvolvimento.
- **Endurecimento:** `contextIsolation`, `sandbox` e `nodeIntegration: false`; CSP estrita; navegação e `window.open` bloqueados; IPC com allowlist e validação zod.
- **Instalador:** electron-builder com NSIS.

## Alternativas
- **Tauri.** Rejeitado pelo usuário: é mais leve, mas exigiria Node separado.
- **Servidor Next em runtime.** Seria uma superfície a mais sem necessidade, já que a UI é toda client-side.

## Consequências
- Instalador de cerca de 100 MB.
- Sem SSR, o que é irrelevante para um app local.
- SDK e banco rodam no Node nativo.
