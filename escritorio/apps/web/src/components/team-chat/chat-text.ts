// The sentence of each message of the "Conversa do time" (texts in texts.chat.ts). Kept apart from the model so the model
// stays free of `t()`. The values quoted from events are agent content: the caller renders the result as text only.
import { t, type MessageKey } from '@/lib/i18n';

import { sentence, type ChatMessage, type ChatParty, type PlanItem } from './chat-model';

/** "Você" for the user, the catalog name for everyone else. */
export function partyLabel(party: ChatParty): string {
  return party.role === 'user' ? t('chat.you') : party.label;
}

/** "TechLead → Lead de Frontend", "Lead de Frontend → equipe", or just the speaker when the listener is unknown. */
export function headerText(message: ChatMessage): string {
  const de = partyLabel(message.from);
  if (message.line.kind === 'plan') return t('chat.header', { de, para: t('chat.team') });
  if (message.to === null) return de;
  return t('chat.header', { de, para: partyLabel(message.to) });
}

function pick(prefix: string, count: number, variant: number): MessageKey {
  return `${prefix}.${String(variant % count)}` as MessageKey;
}

function planList(items: readonly PlanItem[]): string {
  const parts = items.map((item) =>
    item.task === null
      ? t('chat.plan.item.notask', { nome: item.party.callName })
      : t('chat.plan.item', { nome: item.party.callName, tarefa: item.task }),
  );
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')}${t('chat.list.and')}${parts[parts.length - 1] ?? ''}`;
}

export function messageText(message: ChatMessage): string {
  const { line, variant } = message;
  switch (line.kind) {
    case 'user':
    case 'reply':
      return line.text;
    case 'question':
      return t('chat.question', { pergunta: line.text });
    case 'call': {
      const nome = message.to?.callName ?? '';
      return line.task === null
        ? t('chat.call.notask', { nome })
        : t(pick('chat.call', 3, variant), { nome, tarefa: sentence(line.task) });
    }
    case 'ack':
      return t(pick('chat.ack', 3, variant));
    case 'plan':
      return t('chat.plan', { lista: planList(line.items) });
    case 'done': {
      const resumo = line.summary;
      switch (line.tone) {
        case 'ok':
          if (resumo !== null) return t(pick('chat.done.ok', 3, variant), { resumo });
          return line.task === null
            ? t('chat.done.ok.bare')
            : t('chat.done.ok.task', { tarefa: sentence(line.task) });
        case 'caveat':
          return resumo === null ? t('chat.done.caveat.bare') : t('chat.done.caveat', { resumo });
        case 'blocked':
          return resumo === null ? t('chat.done.blocked.bare') : t('chat.done.blocked', { resumo });
        case 'failed':
          return resumo === null ? t('chat.done.failed.bare') : t('chat.done.failed', { resumo });
        case 'stopped':
          return t('chat.done.stopped');
      }
    }
  }
}
