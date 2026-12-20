/** @jest-environment jsdom */
import { resolveTVEpisodePlayback } from './utils';

const originalFetch = global.fetch;
const route = '/api/netdisk/quark/personal?fid=example';
const original = 'https://media.example/original.mkv';
const normal = 'https://media.example/normal.m3u8';
const low = 'https://media.example/low.m3u8';

beforeEach(() => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      url: normal, label: 'TV normal', mediaType: 'hls',
      alternatives: [
        { url: low, label: 'TV low', mediaType: 'hls' },
        { url: original, label: 'TV 原画', mediaType: 'file' },
      ],
    }),
  });
});
afterEach(() => { global.fetch = originalFetch; });

test('Quark personal player keeps original quality first and transcode fallback', async () => {
  const playback = await resolveTVEpisodePlayback(route, 'quark-personal');
  expect(playback).toMatchObject({ url: original, label: 'TV 原画', sourceType: 'native' });
  expect(playback.alternatives?.map(item => item.label)).toEqual(['TV normal', 'TV low']);
  expect(global.fetch).toHaveBeenCalledWith(route + '&format=json', { cache: 'no-store' });
});

test('Quark explicitly selected quality overrides original', async () => {
  const playback = await resolveTVEpisodePlayback(route, 'quark-personal', false, 'TV low');
  expect(playback).toMatchObject({ url: low, label: 'TV low', sourceType: 'm3u8' });
  expect(playback.alternatives?.map(item => item.label)).toEqual(['TV 原画', 'TV normal']);
});

test('ordinary CMS direct HLS and full proxy mode are preserved', async () => {
  expect((await resolveTVEpisodePlayback(normal, 'ordinary')).url).toBe(normal);
  expect((await resolveTVEpisodePlayback(normal, 'ordinary', true)).url)
    .toBe('/api/proxy/vod/m3u8?url=' + encodeURIComponent(normal) + '&source=ordinary');
  expect(global.fetch).not.toHaveBeenCalled();
});
