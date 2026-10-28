# `src/balloon`: a frase do balão (RF-10)

Transforma **fase + ferramenta + alvo** na saída do balão: frase curta em PT-BR, tipo de balão, animação do kit,
categoria (ícone) e gatilho de som. A mesma função serve a cena (orçamento de 28 pontos de código) e a lista acessível e
o painel do agente (60).

```ts
import { balloonFor } from '@escritorio/core';

balloonFor({
  phase: 'tool',
  tool: 'Edit',
  target: 'C:\\p\\loja\\apps\\web\\src\\app\\page.tsx',
  projectDir: 'C:\\p\\loja',
});
// { rule: 'edit', text: 'Editando apps/…/page.tsx', balloon: 'speech', animation: 'type', category: 'edit', sound: 'agent.typing' }

balloonFor(input, 60); // lista acessível e painel
```

- **Fonte única das frases:** `docs/design/ux/baloes.json` (contrato do design, v`BALLOONS_VERSION`). O código **não escreve
  nenhuma frase**: regras, templates, `fallbackTemplate`, classes de comando, rótulos de crachá e padrões de extração
  vêm todos do JSON. Mudou um texto? Edite o JSON (o design é o dono), atualize os exemplos e rode os testes.
- **A fase vem do reducer** (`src/office-state`). Aqui só se escolhe a regra e se monta o texto.
- **Entrada:** `BalloonInput` (`src/ports.ts`). `target` é o `NormalizedEvent.target` **já mascarado** pelo redact.
- Pura e determinística: sem relógio, sem aleatoriedade, sem `localeCompare`, sem `node:*` (roda no renderer). Cerca de
  10 µs por chamada; o dicionário é validado e compilado uma vez, quando o módulo carrega.

## Arquivos

| Arquivo         | Papel                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dictionary.ts` | Importa o JSON (`with { type: 'json' }`), valida a forma com zod (estrita, espelha `baloes.schema.json`) e as invariantes que o JSON Schema não cobre (toda fase tem regra, categorias existem, última regra é o coringa, regex compilam). **Falha ao carregar** se o formato mudar. Exporta `balloonDictionary`, `BALLOONS_VERSION`, `parseBalloonDictionary`, `balloonExampleSchema`. |
| `text.ts`       | Limpeza do texto não confiável (§6: ANSI, controles, bidi, largura zero, espaços) e truncamento em pontos de código.                                                                                                                                                                                                                                                                    |
| `command.ts`    | Classificação de `Bash`/`PowerShell` (§7): divide, descarta atribuições/embrulhos/executores/shells, pula triviais, resolve o executor de scripts e escolhe a classe. Nunca devolve argumentos.                                                                                                                                                                                         |
| `mapper.ts`     | `createBalloonMapper(dict)`: o algoritmo do §5 (regra, placeholders `{file}` `{domain}` `{agent}` `{parent}` `{server}` `{skill}` `{tool}`, fallback, garantia final de tamanho).                                                                                                                                                                                                       |
| `index.ts`      | `balloonFor(input, budget = 28)` e `BALLOONS_VERSION`.                                                                                                                                                                                                                                                                                                                                  |

## Garantias (testadas)

1. **Os 104 exemplos de `baloes.json` passam exatamente** (mesma entrada, mesma saída), com orçamento 28.
2. **Nunca no balão** (`baloes.md` §2): argumentos de comando, texto de `Grep`/`Glob`/`WebSearch`, pergunta do
   `AskUserQuestion`, conteúdo de mensagem, caminho/consulta/porta/credenciais de URL (só o domínio), caminho fora do projeto
   (só o nome do arquivo), nomes fora do catálogo do time (viram "visitante" ou o texto alternativo), nada com
   `[REDACTED:`, em **qualquer caixa**, mesmo que um caractere invisível o parta ao meio.
3. **Propriedades** (fast-check, milhares de entradas arbitrárias, incluindo Unicode binário): nunca lança, nunca passa do
   orçamento (28 ou 60 pontos de código), nunca contém o marcador, é determinística, e nenhum segredo posto como argumento
   de comando ou nas partes de uma URL aparece na saída.
4. **Mesma saída da referência executável** (`packages/design-tokens/scripts/lib/balloon-reference.ts`) em 30 mil entradas
   aleatórias (comparação feita fora do repositório; a referência **não é importada** em produção).

## Onde esta implementação difere do `.md`/da referência (e por quê)

| Ponto                                       | Spec / referência                                                                                                                                                                                                        | Aqui                                                                                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Quebra de linha e tabulação                 | §6 remove os controles C0 (inclui `\n` e `\t`) **antes** de juntar espaços, o que cola as palavras (`cd a⏎pnpm test` vira `cd apnpm test`); e §7 manda dividir o comando por quebra de linha, o que então nunca acontece | `\t`, `\v`, `\f` viram espaço antes da remoção; em comandos, `\r\n`/`\n`/`\r` viram o separador `\n` do dicionário. Os 104 exemplos não mudam |
| Marcador `[REDACTED:`                       | comparação exata                                                                                                                                                                                                         | sem diferenciar maiúsculas (defesa extra; o redact emite em maiúsculas)                                                                       |
| Nomes do catálogo, embrulhos e executores   | `objeto[chave]` (um alvo `constructor` ou `__proto__` passa por agente do catálogo / embrulho de shell)                                                                                                                  | `Map`: só chaves próprias                                                                                                                     |
| Substituição do placeholder                 | `String.replace(texto)` (um valor com `$&` ou `$1` é interpretado)                                                                                                                                                       | substituição por função: o valor entra literal                                                                                                |
| Truncamento do meio com orçamento minúsculo | pode fatiar com índice negativo                                                                                                                                                                                          | cota limitada a ≥ 0 (a garantia final continua valendo)                                                                                       |
| Fase desconhecida em tempo de execução      | lança                                                                                                                                                                                                                    | cai na regra `idle` (sem texto); só lança se o dicionário não tiver `idle`                                                                    |

## Pendências conhecidas

- O JSON inteiro (≈ 68 KB, com os 104 exemplos) entra no bundle do renderer porque é importado como módulo. Se pesar, o
  design pode gerar uma versão sem `examples` para produção; o código já ignora o campo.
- `{parent}` não usa o `badgeLabel` quando o nome não cabe (só `{agent}` usa); nomes como `seguranca-infra-supplychain`
  são cortados com "…". O `.md` não pede, então não foi inventado.
- `npx -y vitest`: a flag logo depois do executor não é pulada, e o resultado é "Rodando um comando". Também fora do `.md`.
