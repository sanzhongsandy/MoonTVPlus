'use client';

import { usePathname } from 'next/navigation';
import BrandError, { ErrorHome, ErrorRetry } from '@/components/BrandError';

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const pathname = usePathname();
  return <main className='fouru-error-page'>
    <BrandError title='暂时无法打开页面' message='可以重试当前页面，或返回首页继续浏览。'>
      <ErrorRetry onClick={reset} />
      <ErrorHome href={pathname?.startsWith('/tv') ? '/tv' : '/'} />
    </BrandError>
  </main>;
}
