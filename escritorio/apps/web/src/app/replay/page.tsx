import { Suspense } from 'react';

import { ReplayScreen } from '@/components/replay/replay-screen';

// The run travels in the query string (`?id=&t=`): a static export cannot use a dynamic segment, and `useSearchParams`
// needs a Suspense boundary.
export default function ReplayPage() {
  return (
    <Suspense fallback={null}>
      <ReplayScreen />
    </Suspense>
  );
}
