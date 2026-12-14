'use client';

import type { ReactNode } from 'react';
import BrandLoader from './BrandLoader';
import { BrandErrorIcon } from './BrandError';

// Compatibility for remaining callers; the brand appearance is no longer configurable.
export interface LoadingStep { label: string; icon: ReactNode; }
interface Props {
  message: string;
  steps?: LoadingStep[];
  activeStepIdx?: number;
  legacy?: ReactNode;
  onDark?: boolean;
}
export default function LoadingStyle({ message, onDark }: Props) {
  return <BrandLoader message={message} onDark={onDark} />;
}
export function LoadingErrorStyle({ onDark }: Props) {
  return <BrandErrorIcon compact={onDark} />;
}
