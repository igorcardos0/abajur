import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { AppShell } from '@/components/shell/app-shell';
import { Providers } from '@/components/shell/providers';
import { APP_NAME } from '@/lib/i18n';

import './globals.css';

export const metadata: Metadata = {
  title: APP_NAME,
  description: 'O time de agentes do Claude Code trabalhando num escritório em pixel art.',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="pt-BR">
      <body className="antialiased">
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
