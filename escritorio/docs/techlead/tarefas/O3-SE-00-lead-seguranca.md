# Tarefa O3-SE-00: Revisão de segurança antecipada (o que já está pronto)
Para: lead-seguranca | De: techlead | Onda: 3 (adiantada) | Tipo: REVISAO | Modelo: Opus, esforço alto

## Contexto
O Abajur (nome de código Escritório) é um app Electron que observa e controla o time de agentes do Claude Code. Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Para acelerar, o usuário pediu que o gate de segurança comece agora sobre o que já foi entregue, em vez de esperar o fim da onda 2. Você escreveu o threat model (O0-SE-01), e o ADR-009 incorporou as suas recomendações.

Leia `docs/techlead/PLANO.md`, `docs/techlead/adr/ADR-009-ajustes-de-seguranca-o0.md`, `docs/seguranca/threat-model.md`, `docs/seguranca/gate-o3.md` e `docs/techlead/tarefas/_regras-paralelo.md`.

## Escopo da revisão (só leitura do código)
1. `packages/contracts` e `docs/contratos/*`, incluindo o `controle-pipe.md` e o `redact-regras.md`.
2. `packages/hooks`:
   - os binários Rust `escritorio-hook observe` e `escritorio-hook-ctl ctl`, com a autenticação do pipe (SID, dono, imagem, HMAC), o spool e o watchdog;
   - o instalador TS: merge, escrita atômica, backup, manifesto e hashes.
3. `packages/core`: o reducer `office-state` (entradas não confiáveis, `RedactedEvent`) e o `redact` TS, com o `rules.json` 1.0.2 e o ReDoS.
   - Partes do `redact` (TS e Rust) ainda estão sendo finalizadas. Revise por último e registre a versão e o hash que você viu.
4. `scripts/verify-supply-chain.mjs` (gate de supply chain).
5. A casca do Electron em `apps/desktop/src/main`: CSP, protocolo `app://`, navegação e flags (O0-IN-01).

**Fora do escopo agora:** `apps/web` e `packages/office-engine` (em andamento), `packages/db` (em andamento) e `apps/desktop/src/main/control` e `session-host` (onda 2 começando).

## Entregáveis
- `docs/seguranca/revisao-o3-antecipada.md`. Cada achado traz:
  - ID;
  - severidade (CRÍTICA, ALTA, MÉDIA ou BAIXA);
  - área dona;
  - arquivo:linha;
  - reprodução (PoC local quando der);
  - correção sugerida;
  - o SR ou REC violado.
- A lista dos SR do threat model que cada pacote revisado **atende**, com evidência. Ela vira a base do gate O3-SE-02.
- Você pode rodar ferramentas de análise (semgrep, gitleaks, `cargo audit`, se disponíveis) sem instalar nada global. Use um venv ou `pnpm dlx` sob a trava das regras §1.

## Regras
- **Não altere** código de produção. As correções viram tarefas CORRECAO, que o techlead envia aos donos.
- Nada em `~/.claude`.
- Nada de hooks reais.
- Chame seus subagentes **em primeiro plano** e em paralelo, sem `run_in_background`. Não devolva com subagente rodando.

## Entrega
Relatório em `docs/techlead/relatorios/O3-SE-00-lead-seguranca.md`. Resumo em até 40 linhas, com os achados agrupados por área dona.
