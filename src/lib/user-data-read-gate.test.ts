import { UserDataReadGate } from './user-data-read-gate';

function fixture() {
  let now = 0;
  let cache: string[] | null = null;
  let current = true;
  const gate = new UserDataReadGate(10000, () => now);
  const scope = 'sam\u0000playRecords';
  const load = jest.fn(async () => ['server']);
  const apply = jest.fn((value: string[]) => { cache = value; });
  const options = { cached: () => cache, load, apply, isCurrent: () => current };
  return {
    gate, scope, load, apply, options,
    advance: (ms: number) => { now += ms; },
    setCache: (value: string[] | null) => { cache = value; },
    logout: () => { current = false; },
  };
}

test('cold and warm simultaneous reads share a single request; warm reads are throttled', async () => {
  const f = fixture();
  expect(await Promise.all([
    f.gate.request(f.scope, f.options),
    f.gate.request(f.scope, f.options),
    f.gate.request(f.scope, f.options),
  ])).toEqual([['server'], ['server'], ['server']]);
  expect(f.load).toHaveBeenCalledTimes(1);
  expect(f.apply).toHaveBeenCalledTimes(1);

  await f.gate.request(f.scope, f.options);
  expect(f.load).toHaveBeenCalledTimes(1);
  f.advance(10000);
  await Promise.all([f.gate.request(f.scope, f.options), f.gate.request(f.scope, f.options)]);
  expect(f.load).toHaveBeenCalledTimes(2);
});

test('manual refresh bypasses cooldown and missing cache is never blocked', async () => {
  const f = fixture();
  await f.gate.request(f.scope, f.options);
  await f.gate.request(f.scope, { ...f.options, force: true });
  expect(f.load).toHaveBeenCalledTimes(2);
  f.setCache(null);
  await f.gate.request(f.scope, f.options);
  expect(f.load).toHaveBeenCalledTimes(3);
});

test('an optimistic mutation invalidates older reads without suppressing a forced recovery', async () => {
  const f = fixture();
  let resolve!: (data: string[]) => void;
  const old = f.gate.request(f.scope, {
    ...f.options,
    load: () => new Promise<string[]>(done => { resolve = done; }),
  });
  await Promise.resolve();
  f.gate.markMutation(f.scope);
  f.setCache(['new local value']);
  expect(await f.gate.request(f.scope, f.options)).toEqual(['new local value']);
  expect(f.load).not.toHaveBeenCalled();

  resolve(['old server response']);
  expect(await old).toEqual(['new local value']);
  expect(f.apply).not.toHaveBeenCalled();
  await f.gate.request(f.scope, { ...f.options, force: true });
  expect(f.apply).toHaveBeenCalledWith(['server']);
});

test('failed reads can be retried', async () => {
  const f = fixture();
  await expect(f.gate.request(f.scope, { ...f.options, load: async () => { throw Error('offline'); } }))
    .rejects.toThrow('offline');
  await f.gate.request(f.scope, f.options);
  expect(f.load).toHaveBeenCalledTimes(1);
});

test('a session switch drops old results; different users do not share requests', async () => {
  const f = fixture();
  let resolve!: (data: string[]) => void;
  const old = f.gate.request(f.scope, {
    ...f.options,
    load: () => new Promise<string[]>(done => { resolve = done; }),
  });
  await Promise.resolve();
  f.logout();
  const otherApply = jest.fn();
  expect(await f.gate.request('other\u0000playRecords', {
    cached: () => null, load: async () => ['other'], apply: otherApply, isCurrent: () => true,
  })).toEqual(['other']);
  resolve(['old user']);
  expect(await old).toBeNull();
  expect(f.apply).not.toHaveBeenCalled();
  expect(otherApply).toHaveBeenCalledWith(['other']);
});

test('clearing an owner invalidates an in-flight response', async () => {
  const f = fixture();
  let resolve!: (data: string[]) => void;
  const read = f.gate.request(f.scope, {
    ...f.options, load: () => new Promise<string[]>(done => { resolve = done; }),
  });
  await Promise.resolve();
  f.gate.clearOwner('sam');
  resolve(['old']);
  expect(await read).toBeNull();
  expect(f.apply).not.toHaveBeenCalled();
});
