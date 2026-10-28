'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { cn } from 'cn';

import { tpc } from '@/components/confirm/pending-texts';
import { usePageMeta } from '@/components/shell/page-meta';
import { useBand } from '@/components/shell/use-band';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { t } from '@/lib/i18n';

import { AccessSection } from './access-section';
import { AppearanceSection } from './appearance-section';
import { HooksSection } from './hooks-section';
import { SoundsSection } from './sounds-section';

// Configurações (`/configuracoes/?secao=hooks|acesso|sons|aparencia`, docs/design/ux/configuracoes.md): hooks, API key,
// sounds and appearance. Standard and wide widths list the sections on the left (a `nav`); the compact width turns them into
// tabs at the top. The default section is Hooks; an unknown value falls back to it.
export type SettingsSection = 'hooks' | 'acesso' | 'sons' | 'aparencia';
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  'hooks',
  'acesso',
  'sons',
  'aparencia',
];

export function parseSection(value: string | null): SettingsSection {
  return SETTINGS_SECTIONS.find((section) => section === value) ?? 'hooks';
}

export function settingsHref(section: SettingsSection): string {
  return `/configuracoes/?secao=${section}`;
}

function sectionTitle(section: SettingsSection): string {
  switch (section) {
    case 'hooks':
      return t('config.section.hooks');
    case 'acesso':
      return t('config.section.access');
    case 'sons':
      return t('config.section.sound');
    case 'aparencia':
      return t('config.section.appearance');
  }
}

function sectionBody(section: SettingsSection): ReactNode {
  switch (section) {
    case 'hooks':
      return <HooksSection />;
    case 'acesso':
      return <AccessSection />;
    case 'sons':
      return <SoundsSection />;
    case 'aparencia':
      return <AppearanceSection />;
  }
}

export function SettingsScreen() {
  const router = useRouter();
  const band = useBand();
  const section = parseSection(useSearchParams().get('secao'));
  usePageMeta({ crumbs: [{ label: t('config.title') }], titleName: t('config.title') });

  return (
    <div className="flex flex-col gap-stack-md p-inset-panel">
      <h1 tabIndex={-1} className="text-title-1 text-fg-strong">
        {t('config.title')}
      </h1>
      {band === 'compact' ? (
        <Tabs
          value={section}
          onValueChange={(next) => {
            router.replace(settingsHref(parseSection(next)));
          }}
        >
          <TabsList aria-label={tpc('config.nav.label')}>
            {SETTINGS_SECTIONS.map((id) => (
              <TabsTrigger key={id} value={id}>
                {sectionTitle(id)}
              </TabsTrigger>
            ))}
          </TabsList>
          {SETTINGS_SECTIONS.map((id) => (
            <TabsContent key={id} value={id} className="pt-stack-md">
              {sectionBody(id)}
            </TabsContent>
          ))}
        </Tabs>
      ) : (
        <div className="flex items-start gap-stack-lg">
          <nav aria-label={tpc('config.nav.label')} className="w-44 shrink-0">
            <ul className="flex flex-col gap-1">
              {SETTINGS_SECTIONS.map((id) => (
                <li key={id}>
                  <Link
                    href={settingsHref(id)}
                    replace
                    aria-current={id === section ? 'page' : undefined}
                    className={cn(
                      'flex min-h-target-default items-center rounded-control px-3 text-small hover:bg-surface-hover',
                      id === section
                        ? 'bg-surface-selected font-medium text-fg-strong'
                        : 'text-fg-secondary',
                    )}
                  >
                    {sectionTitle(id)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="min-w-0 flex-1">{sectionBody(section)}</div>
        </div>
      )}
    </div>
  );
}
