// R29 (2026-10-29): the reason of a permission card comes from the Claude Code CLI in English (`decisionReason`), and
// the user saw it as the main text of the card. The host turns it into a PT-BR sentence: the known reasons by pattern,
// anything else into a generic sentence that names the tool. The English text is never shown as the main sentence.

const PT_HINT = /[ãõçáéíóúâêô]|\b(você|não|para|pasta|sessão|permissão|arquivo|comando)\b/i;

const RULES: readonly (readonly [RegExp, (tool: string) => string])[] = [
  [
    /outside (of )?(the )?(allowed |permitted )?(working )?(director|folder)|not in (an )?allowed director|blocked path/i,
    () => 'O caminho fica fora das pastas liberadas para esta sessão.',
  ],
  [
    /sandbox/i,
    (tool) =>
      `O ${tool} quer sair do sandbox (rede ou arquivos fora dele) e pede a sua confirmação.`,
  ],
  [/hook/i, (tool) => `Um hook do Claude Code pediu a sua confirmação antes do ${tool}.`],
  [
    /permission rule|matches (an? )?(ask|deny) rule|rule .* requires/i,
    (tool) => `Uma regra de permissão pede a sua confirmação para o ${tool}.`,
  ],
  [
    /multiple (operations|commands)|compound command|command (chain|substitution)|subshell|pipe/i,
    () => 'O comando junta várias operações e cada uma precisa da sua confirmação.',
  ],
  [
    /dangerous|destructive|risky|could (delete|modify|harm)/i,
    (tool) => `O ${tool} parece arriscado e pede a sua confirmação.`,
  ],
  [
    /network|internet|domain|url|fetch|http/i,
    (tool) => `O ${tool} quer acessar a internet e pede a sua confirmação.`,
  ],
  [
    /permission mode|current mode|default mode|plan mode/i,
    (tool) => `O modo atual da sessão pede a sua confirmação para o ${tool}.`,
  ],
  [
    /haven'?t granted|not (yet )?(been )?granted|requires? (your )?(approval|permission|confirmation)|needs? (your )?(approval|permission|confirmation)|requested permission/i,
    (tool) => `O ${tool} precisa da sua aprovação para continuar.`,
  ],
];

/** The PT-BR reason of a card. `undefined` stays `undefined` (no reason line on the card). */
export function ptBrDecisionReason(
  reason: string | undefined,
  toolName: string,
): string | undefined {
  if (reason === undefined) return undefined;
  const text = reason.trim();
  if (text === '') return undefined;
  if (PT_HINT.test(text)) return text;
  const tool = toolName.trim() === '' ? 'agente' : toolName;
  for (const [pattern, sentence] of RULES) if (pattern.test(text)) return sentence(tool);
  return `O agente pediu permissão para usar o ${tool}.`;
}

/** The PT-BR title of a card (the CLI sends an English one, e.g. "Claude wants to run a command"). */
export function ptBrTitle(title: string | undefined, toolName: string): string | undefined {
  if (title === undefined) return undefined;
  const text = title.trim();
  if (text === '' || PT_HINT.test(text)) return text === '' ? undefined : text;
  return `Permitir o ${toolName.trim() === '' ? 'agente' : toolName}?`;
}
