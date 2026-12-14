import test from 'node:test';
import { defaultLiquidGlass } from '../src/domain/liquid-glass';
import assert from 'node:assert/strict';
import {
  createPreferenceQueue,
  initialPreferences,
  readPreferences,
  savePreferences,
} from '../src/client/preferences.ts';
import { defaultStatistics, statisticsRange } from '../src/domain/statistics.ts';

test('legacy running backend responses retain statistics defaults on initial load and preference saves', async (t) => {
  const legacy = {
    theme: 'glass-light',
    days: 3,
    orientation: 'vertical',
    panelWidth: 300,
    hiddenTags: [],
    hiddenTasks: [],
    hiddenStatuses: [],
    showArchived: false,
    dayStart: 0,
    dayEnd: 1440,
    inheritParentTags: true,
  };
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    requests.push(`${init?.method ?? 'GET'} ${input}`);
    return new Response(
      JSON.stringify(
        String(input) === '/api/session'
          ? { token: 'test-session' }
          : { ...legacy, ...(init?.body ? JSON.parse(String(init.body)) : {}) },
      ),
    );
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const loaded = await readPreferences();
  assert.deepEqual(loaded.statistics, defaultStatistics);
  assert.deepEqual(loaded.liquidGlass, defaultLiquidGlass);
  assert.equal(loaded.showUntimed, false);
  assert.equal((await savePreferences({ showUntimed: true })).showUntimed, true);
  assert.doesNotThrow(() =>
    statisticsRange(loaded.statistics, Date.parse('2026-11-03T12:00:00+08:00')),
  );
  const saved = await savePreferences({ theme: 'glass-dark' });
  assert.equal(saved.theme, 'glass-dark');
  assert.deepEqual(saved.statistics, defaultStatistics);
  const configured = { ...defaultStatistics, range: 'week' as const, tagId: 'personal' };
  assert.deepEqual((await savePreferences({ statistics: configured })).statistics, configured);
  assert.ok(requests.includes('GET /api/preferences'));
  assert.ok(requests.includes('PATCH /api/preferences'));
});

const serverPreferences = {
  ...initialPreferences,
  theme: 'glass-light' as const,
  days: 7 as const,
  activeProjects: [{ id: 'original', name: 'Existing project' }],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test('early preference writes wait for hydration, merge pending changes and roll back to the real snapshot', async () => {
  const read = deferred<typeof initialPreferences>();
  const first = deferred<typeof initialPreferences>();
  const second = deferred<typeof initialPreferences>();
  const writes: Partial<typeof initialPreferences>[] = [];
  const errors: Error[] = [];
  let state = initialPreferences;
  let loaded = false;
  const queue = createPreferenceQueue(
    (value, ready) => {
      state = value;
      loaded = ready;
    },
    (error) => errors.push(error),
    () => read.promise,
    (patch) => {
      writes.push(patch);
      return writes.length === 1 ? first.promise : second.promise;
    },
  );
  const loading = queue.load();
  assert.equal(queue.load(), loading);
  assert.equal(await queue.update({ activeProjects: [] }), false);
  assert.equal(await queue.update({ activeProjectsCollapsed: true }), false);
  const days = queue.update({ days: 3 });
  const archived = queue.update({ showArchived: true });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(loaded, false);
  assert.equal(state.days, 3);
  assert.equal(writes.length, 0);

  read.resolve(serverPreferences);
  await loading;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(loaded, true);
  assert.deepEqual(state, { ...serverPreferences, days: 3, showArchived: true });
  assert.deepEqual(writes, [{ days: 3 }]);
  first.reject(new Error('first failure'));
  assert.equal(await days, false);
  assert.deepEqual(state, { ...serverPreferences, showArchived: true });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(writes, [{ days: 3 }, { showArchived: true }]);
  second.reject(new Error('second failure'));
  assert.equal(await archived, false);
  assert.deepEqual(state, serverPreferences);
  assert.equal(errors.length, 2);
});

test('failed initial read releases waiting writes and the next sync can hydrate and save', async () => {
  let reads = 0;
  let writes = 0;
  let state = initialPreferences;
  const errors: Error[] = [];
  const queue = createPreferenceQueue(
    (value) => {
      state = value;
    },
    (error) => errors.push(error),
    async () => {
      if (++reads === 1) throw new Error('offline');
      return serverPreferences;
    },
    async (patch) => {
      writes++;
      return { ...serverPreferences, ...patch };
    },
  );
  const loading = queue.load();
  const waiting = queue.update({ days: 3 });
  assert.equal(await loading, false);
  assert.equal(await waiting, false);
  assert.equal(writes, 0);
  assert.equal(errors.length, 1);
  assert.equal(await queue.load(), true);
  assert.deepEqual(state, serverPreferences);
  assert.equal(await queue.update({ days: 3 }), true);
  assert.deepEqual(state, { ...serverPreferences, days: 3 });
  assert.equal(reads, 2);
  assert.equal(writes, 1);
});
