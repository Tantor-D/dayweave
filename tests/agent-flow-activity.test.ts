import test from 'node:test';
import assert from 'node:assert/strict';
import {
  segments,
  workSpans,
  shortProjects,
  summarize,
  timelineTicks,
  timelineScale,
  clip,
  matches,
  classify,
  values,
  type Activity,
} from '../src/agent-flow/shared/activity.js';
const row = (projectId: string, startMs: number, endMs: number) =>
  ({ projectId, startMs, endMs, durationMs: endMs - startMs }) as Activity;
test('timeline ticks stay on local quarter hours after dragging or changing width', () => {
  const day = Date.parse('2026-12-15T00:00:00+08:00');
  const at = (minute: number) => day + minute * 60000;
  for (const fit of [true, false]) {
    const ticks = (lo: number, hi: number) => timelineTicks([at(lo), at(hi)], fit);
    assert.deepEqual(ticks(751, 1036), [780, 810, 840, 870, 900, 930, 960, 990, 1020].map(at));
    assert.deepEqual(ticks(735, 795), [735, 750, 765, 780, 795].map(at));
    assert.deepEqual(ticks(751, 759), []);
    assert.deepEqual(ticks(752, 767), [at(765)]);
    assert.deepEqual(
      ticks(0, 1440),
      Array.from({ length: fit ? 9 : 25 }, (_, i) => at(i * (fit ? 180 : 60))),
    );
  }
});
test('overview collapses concurrent sessions, retains gaps and splits at project boundaries', () => {
  const rows = [
    row('A', 0, 9),
    row('A', 1, 3),
    row('A', 6, 10),
    row('B', 8, 11),
    row('A', 13, 14),
    row('A', 14, 15),
  ];
  assert.deepEqual(segments(rows), [
    { startMs: 0, endMs: 8, ids: ['A'] },
    { startMs: 8, endMs: 10, ids: ['A', 'B'] },
    { startMs: 10, endMs: 11, ids: ['B'] },
    { startMs: 13, endMs: 15, ids: ['A'] },
  ]);
  assert.deepEqual(summarize(rows), {
    coverage: 13,
    parallel: 2,
    total: 15,
    projects: [
      ['A', 12],
      ['B', 3],
    ],
  });
  assert.deepEqual(summarize(clip(rows, [9, 12])), {
    coverage: 2,
    parallel: 1,
    total: 3,
    projects: [
      ['B', 2],
      ['A', 1],
    ],
  });
});
test('point activity does not add time or cross a day boundary', () => {
  const rows = clip([row('A', 0, 2), row('A', 2, 2), row('B', 4, 4)], [2, 4]);
  assert.equal(rows.length, 1);
  assert.deepEqual(summarize(rows), {
    coverage: 0,
    parallel: 0,
    total: 0,
    projects: [['A', 0]],
  });
  assert.deepEqual(segments([]), []);
});
test('distribution matches per-tick unions for dense overlapping rows', () => {
  const rows = Array.from({ length: 300 }, (_, i) =>
    row(String(i % 11), (i * 17) % 100, ((i * 17) % 100) + (i % 13)),
  );
  const ticks = Array.from(
    { length: 112 },
    (_, i) => new Set(rows.filter((r) => r.startMs <= i && r.endMs > i).map((r) => r.projectId)),
  );
  const result = summarize(rows);
  assert.equal(result.parallel, ticks.filter((t) => t.size > 1).length);
  assert.equal(result.coverage, ticks.filter((t) => t.size > 0).length);
  for (const [id, ms] of result.projects) assert.equal(ms, ticks.filter((t) => t.has(id)).length);
});
test('Orca host, product and entry are independent; filters union within and intersect across facets', () => {
  const r = {
    ...row('A', 1, 2),
    ...classify('claude', 'claude', true),
    tools: ['Edit', 'Read'],
  };
  assert.equal(r.entry, '未知');
  assert.ok(
    matches(r, {
      family: ['Codex', 'Claude'],
      host: ['Orca'],
      tools: ['Read'],
    }),
  );
  assert.ok(!matches(r, { entry: ['CLI'], family: ['Claude'] }));
  assert.ok(!matches(r, { tools: ['Bash'] }));
  assert.deepEqual(values(row('B', 1, 2), 'tools'), ['未知']);
  assert.equal(classify('codex-desktop', 'desktop').entry, '聊天');
  assert.equal(classify('codex-cli', 'cli').entry, 'CLI');
});

import { buckets } from '../src/agent-flow/shared/activity.js';
test('buckets align to the clock, rank projects by union, and keep partial boundaries', () => {
  const rows = [row('A', 0, 7), row('A', 4, 7), row('B', 1, 10), row('C', 21, 24)];
  assert.deepEqual(buckets(rows, [3, 22], 10), [
    { startMs: 3, endMs: 10, ids: ['B', 'A'], coverage: 7 },
    { startMs: 20, endMs: 22, ids: ['C'], coverage: 1 },
  ]);
});

test('schedule clips activity to Shanghai hours and preserves point events', async () => {
  const { visibleSegments } = await import('../src/client/AgentRail.tsx');
  const date = '2026-12-15',
    base = Date.parse(date + 'T00:00:00+08:00');
  const day = {
    names: { a: '项目' },
    segments: [
      [510, 555],
      [560, 560],
      [600, 600],
      [601, 620],
    ].map(([a, b]) => ({ ids: ['a'], startMs: base + a * 60000, endMs: base + b * 60000 })),
  };
  assert.deepEqual(
    visibleSegments(day, date, 540, 600).map((x) => x.label),
    ['09:00–09:15 · 项目', '09:20 · 项目'],
  );
});

test('mixed activity cannot create project concurrency, even with overlapping sessions', () => {
  const result = summarize([
    row('mixed', 0, 50),
    row('A', 10, 35),
    row('A', 15, 32),
    row('B', 30, 40),
  ]);
  assert.equal(result.parallel, 5);
  assert.equal(result.coverage, 50);
});
test('suggestions are separate from confirmed Bot identities', async () => {
  const { suggestions, botName } = await import('../src/agent-flow/shared/bots.ts');
  assert.deepEqual(suggestions(['bot-2', 'bot', 'bot-3', 'unrelated']), [
    { from: 'bot-2', to: 'bot' },
    { from: 'bot-3', to: 'bot' },
  ]);
  assert.equal(botName('bot-2', {}), 'bot-2');
  assert.equal(botName('bot-2', { 'bot-2': 'bot', bot: 'new' }), 'new');
});

test('fit compresses only quiet mornings and drag selection inverts both slopes', () => {
  const day = Date.parse('2026-12-15T00:00:00+08:00');
  const at = (h: number) => day + h * 3600000;
  const rows = [row('A', at(8.25), at(10)), row('B', at(8.5), at(9))];
  const scale = timelineScale([day, at(24)], true, rows);
  assert.equal(scale.fraction(at(9)), 1 / 16);
  assert.equal(scale.ticks[0], at(9));
  for (const h of [0, 4.5, 8.99, 9, 10, 24])
    assert.equal(scale.timeAt(scale.fraction(at(h))), at(h));
  assert.equal(timelineScale([day, at(24)], false, rows).fraction(at(9)), 9 / 24);
  assert.equal(timelineScale([day, at(9)], true, rows).compressed, false);
  for (const h of [8, 7.5]) {
    const busy = timelineScale([at(8.5), at(24)], true, [row('A', at(h), at(10))]);
    assert.equal(busy.compressed, false);
  }
});

test('work spans bridge five minutes only and preserve original coverage and point events', () => {
  const m = 60000;
  const rows = [
    row('A', 6 * m, 7 * m),
    row('A', 0, m),
    row('B', 2 * m, 3 * m),
    row('A', 12 * m + 1, 12 * m + 1),
  ];
  const spans = workSpans(rows);
  assert.deepEqual(
    spans.map((s) => [s.startMs, s.endMs, s.track]),
    [
      [0, 7 * m, 0],
      [2 * m, 3 * m, 1],
      [12 * m + 1, 12 * m + 1, 0],
    ],
  );
  assert.equal(summarize(spans[0].sources).coverage, 2 * m);
  assert.deepEqual(summarize(spans.flatMap((s) => s.sources)), summarize(rows));
});

test('short projects use deduplicated day coverage, exclude mixed and keep a lone project named', () => {
  const m = 60000;
  const day = [row('A', 0, 10 * m), row('B', 0, 7 * m), row('B', m, 8 * m), row('mixed', 0, m)];
  assert.deepEqual([...shortProjects(day)], []);
  assert.deepEqual([...shortProjects([...day, row('C', 0, 10 * m - 1)])].sort(), ['B', 'C']);
});
