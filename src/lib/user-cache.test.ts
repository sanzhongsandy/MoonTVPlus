import { userInfoCache } from './user-cache';

const info = { role: 'user' as const, banned: false, created_at: 1 };

beforeEach(() => userInfoCache.clear());
afterEach(() => {
  userInfoCache.clear();
  jest.useRealTimers();
});

test('coalesces concurrent cold reads and preserves the 30-second TTL', async () => {
  jest.useFakeTimers('modern');
  const load = jest.fn(async () => info);
  const values = await Promise.all([
    userInfoCache.getOrLoad('sam', load),
    userInfoCache.getOrLoad('sam', load),
    userInfoCache.getOrLoad('sam', load),
  ]);
  expect(values).toEqual([info, info, info]);
  expect(load).toHaveBeenCalledTimes(1);

  await userInfoCache.getOrLoad('sam', load);
  expect(load).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(31000);
  await userInfoCache.getOrLoad('sam', load);
  expect(load).toHaveBeenCalledTimes(2);
});

test('an invalidated in-flight read cannot re-populate the user cache', async () => {
  let resolve!: (value: typeof info) => void;
  const read = new Promise<typeof info>((done) => { resolve = done; });
  const pending = userInfoCache.getOrLoad('sam', () => read);
  userInfoCache.delete('sam');
  const banned = { ...info, banned: true };
  await userInfoCache.getOrLoad('sam', async () => banned);
  resolve(info);
  await pending;
  expect(userInfoCache.get('sam')?.banned).toBe(true);
});

test('a failed or missing lookup is not permanently cached', async () => {
  const fail = jest.fn(async () => { throw new Error('unavailable'); });
  await expect(userInfoCache.getOrLoad('sam', fail)).rejects.toThrow('unavailable');
  const missing = jest.fn(async () => null);
  await userInfoCache.getOrLoad('sam', missing);
  await userInfoCache.getOrLoad('sam', missing);
  expect(missing).toHaveBeenCalledTimes(2);
  await expect(userInfoCache.getOrLoad('sam', async () => info)).resolves.toEqual(info);
});

test('coalescing does not share data across user identities', async () => {
  const loadSam = jest.fn(async () => info);
  const other = { ...info, banned: true };
  const loadOther = jest.fn(async () => other);
  expect(await Promise.all([
    userInfoCache.getOrLoad('sam', loadSam),
    userInfoCache.getOrLoad('other', loadOther),
  ])).toEqual([info, other]);
  expect(loadSam).toHaveBeenCalledTimes(1);
  expect(loadOther).toHaveBeenCalledTimes(1);
});
