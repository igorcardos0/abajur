import { Suspense } from 'react';

import { MetricasScreen } from './metricas-screen';

// Static shell (export): the project comes in the query string (`/metricas/?projeto=`), so the client leaf sits in a
// Suspense boundary, as `useSearchParams` requires in a static export.
export default function MetricasPage() {
  return (
    <Suspense fallback={null}>
      <MetricasScreen />
    </Suspense>
  );
}
