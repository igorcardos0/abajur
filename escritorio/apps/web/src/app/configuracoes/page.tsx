import { Suspense } from 'react';

import { SettingsScreen } from '@/components/settings/settings-screen';

// Static shell (export): the section comes in the query string (`/configuracoes/?secao=`), so the client leaf sits in a
// Suspense boundary, as `useSearchParams` requires in a static export.
export default function ConfiguracoesPage() {
  return (
    <Suspense fallback={null}>
      <SettingsScreen />
    </Suspense>
  );
}
