# O2-BE-03e: comum aos três briefings
Raiz do monorepo: `C:\Users\igord\Desktop\AGENTES\escritorio`. Idioma: PT-BR nos textos de usuário e nos docs; código e comentários em inglês, como o resto do repo.

Contexto: o frontend validou o app no Electron real (`docs/techlead/pedidos/O2-FE-02.md` §6) e abriu três achados de backend: P-6 (instalar hooks sem o executável), P-7 (sessão hospedada parada continua `active` no banco) e P-8 (duração de agente aberto vem `null`). Cada sub cuida de um. Os escopos são disjuntos: **não toque arquivos de outro briefing**.

Regras (leia `docs/techlead/tarefas/_regras-paralelo.md`):
- Nada de `~/.claude/**`; nada de commit/push; nada de hooks reais instalados (testes só com `settings.json` temporário).
- Sem `pnpm install`/`add` (se precisar, avise: há trava). Typecheck/lint/testes **filtrados** pelo pacote; Vitest sempre com `--maxWorkers=4`. Outros dois subs rodam ao mesmo tempo: erro de tipo em arquivo de outro briefing não é seu; se ele atrapalhar, rode de novo em alguns minutos.
- `windowsHide: true` em todo processo filho. Nada de janela do Electron, nada de `perf:fps`.
- Prettier roda no lint da raiz: formate o que escrever (`pnpm exec prettier --write <arquivos>`).
- Mudou código, escreveu teste que falhava antes (mostre que falhou sem a correção quando for um bug).
- Não mexa em `apps/web` (o frontend ajusta a tela depois). Se a mudança exigir ajuste lá, registre no relatório.
- Entrega: relatório curto em `docs/techlead/relatorios/<ID>-<agente>.md` (arquivos alterados, decisões, comandos rodados com o resultado, riscos) e resumo ≤ 20 linhas.
