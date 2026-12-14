'use client';

import { AlertCircle, Home, RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';

export function BrandErrorIcon({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`fouru-error-icon${compact ? ' fouru-error-icon-compact' : ''}`} aria-hidden='true'>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src='/icons/4utv-192.png' alt='' width={44} height={44} />
      <span><AlertCircle size={16} strokeWidth={2} /></span>
    </div>
  );
}

export default function BrandError({ title, message, children, compact = false }: {
  title: string; message?: ReactNode; children?: ReactNode; compact?: boolean;
}) {
  return (
    <section className={`fouru-error${compact ? ' fouru-error-compact' : ''}`} role='alert'>
      <BrandErrorIcon compact={compact} />
      <h2>{title}</h2>
      {message && <p className='fouru-error-message'>{message}</p>}
      {children && <div className='fouru-error-actions'>{children}</div>}
    </section>
  );
}

export function ErrorHome({ href = '/' }: { href?: string }) {
  return <a className='fouru-error-button fouru-error-primary tv-focusable' href={href}><Home size={17} aria-hidden='true' />返回首页</a>;
}

export function ErrorRetry({ onClick, autoFocus = false }: { onClick: () => void; autoFocus?: boolean }) {
  return <button type='button' className='fouru-error-button tv-focusable' autoFocus={autoFocus} onClick={onClick}><RotateCcw size={17} aria-hidden='true' />重试</button>;
}
