# Tarefa O1-IN-03: Supply chain e workspace de testes
Para: lead-infra | De: techlead | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: Haiku, esforço médio

## Contexto
Esta tarefa resolve a pendência que você mesmo registrou na O0-IN-01: o relatório `docs/techlead/relatorios/O0-IN-01-lead-infra.md`, seção "Supply chain (lead-infra, onda 1)".

- Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.
- Leia `docs/infra/runbook.md` §8, o threat model `docs/seguranca/threat-model.md` (SR-145, SR-146, SR-147, REC-17) e `docs/techlead/tarefas/_regras-paralelo.md` (**obrigatório**).

## Entregáveis, nesta ordem
1. **Primeiro, para destravar o lead-qa:** inclua `tests/e2e` e `tests/perf` em `pnpm-workspace.yaml`.
   - Use as entradas exatas. **Não** use `tests/*`, porque `tests/fixtures` tem um `package.json` próprio do spike que não deve virar workspace.
   - Rode o `pnpm install`, respeitando a trava das regras §1.
   - Se as pastas ainda não existirem, a inclusão não pode quebrar o install. Confirme isso.
2. **`pnpm verify:supply-chain`** (script na raiz, implementado em `scripts/` ou em `packages/config`):
   - lê o `pnpm-workspace.yaml` e falha se a política do SR-145 for enfraquecida (`minimumReleaseAge`, `trustPolicy`, `minimumReleaseAgeIgnoreMissingTime` etc.);
   - confere `skills.dirs`;
   - falha se o lockfile tiver dependência por git ou tarball;
   - faz a checagem automática do SR-146.

   Inclua o script no `verify`.
3. **`docs/infra/dependencias.md`:** uma ficha por dependência direta, conforme o SR-147 (o que é, por que existe, versão, licença, scripts de instalação permitidos). Use subagente `haiku` para preencher as fichas.

## Critérios de aceite
- [ ] O `pnpm install` passa com os dois globs novos.
- [ ] `pnpm verify:supply-chain` passa no repo atual.
- [ ] O script **falha** em 3 casos de teste, cada um com sua saída:
  - política enfraquecida, numa cópia temporária do YAML;
  - dependência git no lockfile, numa cópia temporária;
  - violação do SR-146.
- [ ] Fichas de todas as dependências diretas.

## Escopo de arquivos
- **Pode:** `pnpm-workspace.yaml`, `package.json` da raiz (só scripts), `scripts/**`, `packages/config/**` e `docs/infra/**`.
- **Não pode:** os outros pacotes, `apps/**` e `tests/**`.

## Entrega
Relatório em `docs/techlead/relatorios/O1-IN-03-lead-infra.md`. Resumo até 40 linhas.
