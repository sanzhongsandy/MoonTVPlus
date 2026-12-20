export const LEGACY_QUARK_TEMP_SOURCE = 'quark-temp';
export const NETDISK_QUARK_SOURCE = 'netdisk-quark';

export function normalizeNetdiskSource(source?: string | null): string {
  if (!source) return '';
  return source === LEGACY_QUARK_TEMP_SOURCE ? NETDISK_QUARK_SOURCE : source;
}

export function isNetdiskSource(source?: string | null): boolean {
  return normalizeNetdiskSource(source) === NETDISK_QUARK_SOURCE;
}
