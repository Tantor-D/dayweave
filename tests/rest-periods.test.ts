import test from 'node:test';
import assert from 'node:assert/strict';
import { restBands, restPeriodsSchema, type RestPeriod } from '../src/domain/rest-periods.ts';

const weekly: RestPeriod = {
  id: crypto.randomUUID(),
  name: '午休',
  hours: { start: '12:30', end: '14:00' },
  schedule: {
    kind: 'weekly',
    weekdays: [1, 3],
    exceptions: [
      { date: '2026-11-25', hours: { start: '12:45', end: '13:15' } },
      { date: '2026-11-30', hours: null },
    ],
  },
};
const once: RestPeriod = {
  id: crypto.randomUUID(),
  name: '临时',
  hours: { start: '13:05', end: '14:25' },
  schedule: { kind: 'once', date: '2026-11-25' },
};
test('single-day changes, weekly selection, skips, clipping and overlaps', () => {
  const rules = restPeriodsSchema.parse([weekly, once]);
  const bands = (date: string) => restBands(rules, date, 760, 845);
  assert.deepEqual(bands('2026-11-25'), [{ start: 765, end: 845 }]);
  assert.deepEqual(bands('2026-11-30'), []);
  assert.deepEqual(bands('2026-12-02'), [{ start: 760, end: 840 }]);
  assert.deepEqual(bands('2026-11-26'), []);
  assert.deepEqual(restBands(rules, '2026-11-25', 0, 700), []);
});
test('reject invalid dates, hours, duplicate or inapplicable overrides', () => {
  const invalid = [
    { ...once, schedule: { kind: 'once', date: '2026-02-29' } },
    { ...once, hours: { start: '13:25', end: '13:24' } },
    { ...weekly, schedule: { kind: 'weekly', weekdays: [], exceptions: [] } },
    {
      ...weekly,
      schedule: {
        kind: 'weekly',
        weekdays: [2],
        exceptions: [{ date: '2026-11-25', hours: null }],
      },
    },
    {
      ...weekly,
      schedule: {
        kind: 'weekly',
        weekdays: [3],
        exceptions: Array(2).fill({ date: '2026-11-25', hours: null }),
      },
    },
  ];
  for (const rule of invalid) assert.equal(restPeriodsSchema.safeParse([rule]).success, false);
  assert.ok(
    restPeriodsSchema.safeParse([{ ...once, hours: { start: '23:59', end: '24:00' } }]).success,
  );
});
