/** Historical sources are hidden from active playback and cannot be re-enabled by old settings. */
const retiredNetdiskKeys = new Set([
  'netdisk-mobile', 'netdisk-baidu', 'netdisk-tianyi',
  'netdisk-123', 'netdisk-uc', 'netdisk-115',
]);
export function isRetiredSourceKey(source: string): boolean {
  return source === 'openlist' || source === 'xiaoya' || source === 'local-alist' ||
    source.startsWith('emby') || source.startsWith('tvbox:') ||
    source.startsWith('live_') || source.startsWith('tvbox-live:') ||
    retiredNetdiskKeys.has(source);
}
