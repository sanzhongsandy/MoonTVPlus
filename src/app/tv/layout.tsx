import { ReactNode, Suspense } from 'react';
import TVAppLifecycle from '@/components/tv/TVAppLifecycle';
import { notFound } from 'next/navigation';

import TVRemoteReceiver from '@/components/tv/TVRemoteReceiver';
import { isTVModeEnabled } from '@/lib/tv-mode';

export const metadata = {
  title: '4UTV — TV',
};

export default function Layout({ children }: { children: ReactNode }) {
  if (!isTVModeEnabled()) {
    notFound();
  }

  return (
    <>
      {children}
      <TVRemoteReceiver enableSocket={process.env.BUILD_TARGET !== 'cloudflare' && process.env.CF_PAGES !== '1'} />
      <Suspense fallback={null}><TVAppLifecycle /></Suspense>
    </>
  );
}
