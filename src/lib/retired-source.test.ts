import { isRetiredSourceKey } from './retired-source';

test.each(['openlist', 'emby', 'emby_family', 'xiaoya', 'local-alist', 'tvbox:test', 'tvbox-live:test', 'live_old', 'netdisk-115', 'netdisk-123', 'netdisk-uc', 'netdisk-mobile', 'netdisk-baidu', 'netdisk-tianyi'])('hides retired historical source %s', (key) => {
  expect(isRetiredSourceKey(key)).toBe(true);
});

test.each(['quark-personal', 'netdisk-quark', 'quark-temp', 'iqiyi', 'quantum', 'script:example', 'directplay'])('preserves active playback source %s', (key) => {
  expect(isRetiredSourceKey(key)).toBe(false);
});
