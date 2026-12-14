'use client';

import BrandError, { ErrorHome, ErrorRetry } from '@/components/BrandError';
import './globals.css';

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <html lang='zh-CN' className='dark'><body style={{margin:0,background:'#080b10'}}>
    <main className='fouru-error-page'>
      <BrandError title='4UTV 暂时无法启动' message='请重新尝试，或返回首页。'>
        <ErrorRetry onClick={reset} />
        <ErrorHome />
      </BrandError>
    </main>
  </body></html>;
}
