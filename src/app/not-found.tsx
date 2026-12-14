'use client';

import { useEffect, useState } from 'react';
import BrandError, { ErrorHome } from '@/components/BrandError';

export default function NotFound() {
  const [home, setHome] = useState('/');
  useEffect(() => {
    // Replace instead of push, so Back cannot return to a broken URL.
    // If TV mode is disabled, /tv itself falls back to the web home.
    const target = window.location.pathname.startsWith('/tv/') ? '/tv' : '/';
    setHome(target);
    if (window.location.pathname === target) return;
    const timer = window.setTimeout(() => window.location.replace(target), 3000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <main className='fouru-error-page'>
      <BrandError title='页面不存在' message='链接可能已失效，即将返回首页。'>
        <ErrorHome href={home} />
      </BrandError>
    </main>
  );
}
