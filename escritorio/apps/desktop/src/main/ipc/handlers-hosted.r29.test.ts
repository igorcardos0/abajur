// R29 (2026-10-29): the type of project of "Novo projeto" goes to the TechLead as a prefix of the initial prompt.
import { describe, expect, it } from 'vitest';

import { initialPromptOf } from './handlers-hosted.ts';

const base = {
  folderToken: '01930000-0000-7000-8000-000000000001',
  access: 'claude-login' as const,
  permissionMode: 'default' as const,
  description: 'Uma landing da padaria com botão de WhatsApp.',
  loadProjectSettings: false,
};

describe('initialPromptOf', () => {
  it('keeps the prompt of before without a type', () => {
    expect(initialPromptOf(base)).toBe('/techlead Uma landing da padaria com botão de WhatsApp.');
  });

  it('prefixes the label of the type', () => {
    expect(initialPromptOf({ ...base, projectKind: 'site' })).toBe(
      '/techlead [Tipo: Site ou landing page] Uma landing da padaria com botão de WhatsApp.',
    );
    expect(initialPromptOf({ ...base, projectKind: 'social' })).toBe(
      '/techlead [Tipo: Mídia social (posts e cronograma)] Uma landing da padaria com botão de WhatsApp.',
    );
  });

  it('adds the format and the starting point of a video', () => {
    expect(
      initialPromptOf({
        ...base,
        description: 'Criativo do app de agenda.',
        projectKind: 'video',
        videoFormat: 'reels',
        videoSource: 'prompt',
      }),
    ).toBe(
      '/techlead [Tipo: Vídeo · Formato: Reels (Instagram, 9:16) · Ponto de partida: do zero, por prompt] Criativo do app de agenda.',
    );
  });
});
