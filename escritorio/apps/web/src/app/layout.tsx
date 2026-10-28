import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { AppShell } from '@/components/shell/app-shell';
import { Providers } from '@/components/shell/providers';
import { APP_NAME } from '@/lib/i18n';
import { DefaultPolicyScript } from '@/lib/trusted-types/default-policy-script';

import './globals.css';

export const metadata: Metadata = {
  title: APP_NAME,
  description: 'O time de agentes do Claude Code trabalhando num escritório em pixel art.',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="pt-BR">
      <head>
        {/* Trusted Types `default` policy (SR-120): first in <head>, before any chunk is loaded. */}
        <DefaultPolicyScript />
      </head>
      <body className="antialiased">
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
