# Tarefa O2-FE-02: Integração da UI com o runtime real
Para: lead-frontend | De: techlead | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: Opus, esforço alto

## Contexto
O Abajur (nome de código Escritório) é um app Electron 45 com Next 16 em export estático.

- As telas (O1-FE-01b) e o motor (O1-FE-01a) estão prontos e rodam hoje sobre um adaptador de fixtures.
- O lead-backend #6 (O2-BE-03c) está terminando agora o runtime do main: ingestor, handlers IPC, preload, notificações, chave da API e configuração dos hooks. Junto, ele está subindo o contrato IPC (v1.2 → v1.3), que já acrescentou `sent` e `cancelled` em `message_status`.

Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Leia:
- `docs/techlead/PLANO.md`, item O2-FE-02;
- `packages/contracts/src/ipc.ts` e `docs/contratos/ipc.md`, na versão atual;
- `apps/web/SEAMS.md` e `apps/web/README.md`;
- `docs/techlead/pedidos/O1-FE-01b.md`, com as lacunas L-01, L-04, L-09, L-10, L-17 e L-21 e os 66 textos pendentes;
- `docs/techlead/tarefas/_regras-paralelo.md`.

## Entregáveis em `apps/web/**`
1. **Corrigir o build atual.** O contrato novo quebrou o typecheck, o lint e o build: `message-status.tsx` não trata `sent` nem `cancelled`. Comece por aqui.
2. **Adaptador IPC real** sobre a API do preload (`window.escritorio` ou o nome que o preload expuser; confira `apps/desktop/src/preload`).
   - O adaptador é escolhido por `NEXT_PUBLIC_ESCRITORIO_ADAPTER=preload|fixtures`.
   - O de fixtures continua existindo para os testes.
   - O build de produção não leva `public/fixtures/`.
3. **Estados de conexão:** conectado, reconectando e indisponível, com o texto da UX.
4. **Fluxos completos com o runtime:**
   - mensagem (`queued` → `sent` → `delivered`/`failed`/`cancelled`);
   - pausa com contador e liberação automática;
   - parada com confirmação nativa;
   - novo projeto e console hospedado: perguntas, permissões com a trava de 700 ms e o cartão visível, botão "Interromper" (L-10) e falas do TechLead no chat (L-09);
   - notificações em toast quando a janela está em foco, e clique que abre a sessão.
5. **Configurações ligadas ao runtime:** hooks (status, instalar, verificar, remover, com confirmação nativa), acesso (chave da API definida ou removida, nunca exibida), sons e aparência.
6. **Dados reais nas telas:**
   - Métricas passam a usar `getMetricsV1`;
   - `eventCount` e `activeAgentTypes` (L-17 e L-01) saem do runtime;
   - os 66 textos de `confirm/pending-texts.ts` entram no microcopy oficial (`apps/web/src/lib/i18n`), mantendo a voz da UX.
7. **Gancho de fps:** a flag de perf chega ao renderer pelo preload, não só por `NEXT_PUBLIC`. Combine o nome da flag com o lead-backend #6 via pedido, se necessário.

## Critérios de aceite
- [ ] `pnpm --filter @escritorio/web lint typecheck test build` verdes, com o export estático gerado.
- [ ] Testes de integração do adaptador real contra um preload simulado que segue o contrato.
- [ ] Nenhum acesso a Node no renderer.
- [ ] CSP sem `unsafe-eval` no app empacotado. O motor usa `pixi.js/unsafe-eval` (sem eval): confirme.
- [ ] Quando o O2-BE-03c terminar, os fluxos críticos 1 a 6 funcionam no app real (`pnpm start:desktop`, com a janela visível liberada: o usuário não está usando o PC). Registre as evidências: screenshots em `docs/qa/evidencias/`.

## Escopo de arquivos
- **Pode:** `apps/web/**`.
- **Não pode:** `apps/desktop/**`, `packages/**`. Use pedidos em `docs/techlead/pedidos/O2-FE-02.md`.

## Orientação
- Chame os subagentes em primeiro plano, em paralelo, passando o parâmetro `model`.
- Não devolva a tarefa com subagente rodando.

## Entrega
Escreva o relatório em `docs/techlead/relatorios/O2-FE-02-lead-frontend.md`, com resumo de até 40 linhas.
