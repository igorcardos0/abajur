import { Suspense } from 'react';

import { SessionScreen } from '@/components/office/session-screen';

// The session travels in the query string (`?id=&aba=`): a static export cannot use a dynamic segment, and
// `useSearchParams` needs a Suspense boundary.
export default function SessionPage() {
  return (
    <Suspense fallback={null}>
      <SessionScreen />
    </Suspense>
  );
}
