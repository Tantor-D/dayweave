import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activeProjectsSchema,
  moveActiveProjectByOffset,
  pinActiveProjectToTop,
  reorderActiveProjects,
} from '../src/domain/active-projects.ts';
import { Store } from '../src/server/store.ts';
import {
  initialPreferences,
  readPreferences,
  savePreferences,
} from '../src/client/preferences.ts';

const items = ['HashPhoto', 'WhirlWin', '留白工作台'].map((name, i) => ({ id: String(i), name }));

test('active projects trim names and enforce a strict, bounded list with unique ids', () => {
  assert.deepEqual(activeProjectsSchema.parse([{ id: '0', name: '  HashPhoto  ' }]), [items[0]]);
  const limit = Array.from({ length: 50 }, (_, i) => ({ id: String(i), name: '名'.repeat(120) }));
  assert.equal(activeProjectsSchema.parse(limit).length, 50);
  for (const invalid of [
    [{ id: '!', name: 'test' }],
    [{ id: '0', name: '  ' }],
    [{ id: '0', name: '名'.repeat(121) }],
    [{ ...items[0], done: true }],
    [...items, { id: '0', name: 'other' }],
    [...limit, { id: '51', name: 'other' }],
  ])
    assert.equal(activeProjectsSchema.safeParse(invalid).success, false);
});

test('project moves are immutable, clamp to list bounds and ignore unknown ids', () => {
  const [a, b, c] = items;
  assert.deepEqual(reorderActiveProjects(items, a.id, 2), [b, c, a]);
  assert.deepEqual(reorderActiveProjects(items, c.id, -1), [c, a, b]);
  assert.deepEqual(reorderActiveProjects(items, b.id, 50), [a, c, b]);
  assert.deepEqual(moveActiveProjectByOffset(items, b.id, 1), [a, c, b]);
  assert.deepEqual(moveActiveProjectByOffset(items, b.id, -1), [b, a, c]);
  assert.deepEqual(pinActiveProjectToTop(items, c.id), [c, a, b]);
  assert.equal(moveActiveProjectByOffset(items, a.id, -1), items);
  assert.equal(moveActiveProjectByOffset(items, c.id, 1), items);
  assert.equal(pinActiveProjectToTop(items, 'missing'), items);
  assert.deepEqual(
    items.map((item) => item.id),
    ['0', '1', '2'],
  );
});

test('store upgrades legacy preferences and preserves projects across unrelated patches and restart', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'active-projects-'));
  const options = { dataDir: join(root, 'data'), localDir: join(root, 'local') };
  let store = await Store.open(options);
  t.after(async () => {
    await store.close();
    await rm(root, { recursive: true, force: true });
  });
  const file = join(options.dataDir, 'preferences.json');
  const { activeProjects, activeProjectsCollapsed, ...legacy } = await store.getPreferences();
  assert.deepEqual(activeProjects, []);
  assert.equal(activeProjectsCollapsed, false);
  legacy.restPeriods = [
    {
      id: crypto.randomUUID(),
      name: '午休',
      hours: { start: '12:30', end: '14:00' },
      schedule: { kind: 'once', date: '2026-12-14' },
    },
  ];
  await writeFile(file, JSON.stringify(legacy));
  assert.deepEqual(await store.getPreferences(), {
    ...legacy,
    activeProjects: [],
    activeProjectsCollapsed: false,
  });
  const saved = await store.updatePreferences({
    activeProjects: items,
    activeProjectsCollapsed: true,
  });
  assert.deepEqual(saved.restPeriods, legacy.restPeriods);
  await store.updatePreferences({ days: 3 });
  await assert.rejects(store.updatePreferences({ activeProjects: [...items, items[0]] }));
  await store.close();
  store = await Store.open(options);
  assert.deepEqual(await store.getPreferences(), { ...saved, days: 3 });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).activeProjects, items);
});

test('client fills missing project preferences for old GET and PATCH responses', async (t) => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  globalThis.fetch = async (input) =>
    Response.json(String(input) === '/api/session' ? { token: 'test' } : { days: 3 });
  for (const prefs of [await readPreferences(), await savePreferences({ days: 3 })]) {
    assert.deepEqual(prefs.restPeriods, initialPreferences.restPeriods);
    assert.deepEqual(prefs.activeProjects, []);
    assert.equal(prefs.activeProjectsCollapsed, false);
  }
});
