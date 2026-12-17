import { z } from 'zod';
import { validStatisticsDate } from './statistics.ts';

const date = z.string().refine(validStatisticsDate, '请选择有效日期');
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
const hours = z
  .strictObject({
    start: z.string().regex(clock, '开始时间请填写 HH:MM'),
    end: z
      .string()
      .refine(
        (value) => clock.test(value) || value === '24:00',
        '结束时间请填写 HH:MM，最晚 24:00',
      ),
  })
  .refine((value) => value.start < value.end, '结束时间须晚于开始时间');

export const weekdayOf = (date: string) => new Date(date).getUTCDay();
const weekly = z
  .strictObject({
    kind: z.literal('weekly'),
    weekdays: z
      .array(z.number().int().min(0).max(6))
      .min(1, '请至少选择一个星期')
      .refine((days) => new Set(days).size === days.length),
    exceptions: z.array(z.strictObject({ date, hours: hours.nullable() })),
  })
  .refine(
    (rule) => new Set(rule.exceptions.map((item) => item.date)).size === rule.exceptions.length,
    '同一天只能设置一个例外',
  )
  .refine(
    (rule) => rule.exceptions.every((item) => rule.weekdays.includes(weekdayOf(item.date))),
    '例外日期须属于所选星期',
  );
export const restPeriodsSchema = z
  .array(
    z.strictObject({
      id: z.string().uuid(),
      name: z.string().trim().min(1, '请填写时段名称'),
      hours,
      schedule: z.discriminatedUnion('kind', [
        weekly,
        z.strictObject({ kind: z.literal('once'), date }),
      ]),
    }),
  )
  .refine((rules) => new Set(rules.map((rule) => rule.id)).size === rules.length, '时段 ID 重复');
export type RestPeriod = z.infer<typeof restPeriodsSchema>[number];
export function defaultRestPeriods(): RestPeriod[] {
  return [
    ['904eb8c1-d608-4e9e-8d42-e23abb448c3d', '午餐', '11:30', '12:00'],
    ['9d66a149-0b74-4f1a-8d23-986d54f2a16e', '午休', '12:30', '14:00'],
    ['6afbd3f8-6162-4764-82b4-a67e10289dd2', '晚间休息', '17:30', '19:00'],
  ].map(([id, name, start, end]) => ({
    id, name, hours: { start, end },
    schedule: { kind: 'weekly', weekdays: [1, 2, 3, 4, 5, 6, 0], exceptions: [] },
  }));
}

const minute = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

export function restBands(rules: RestPeriod[], date: string, dayStart: number, dayEnd: number) {
  const ranges: { start: number; end: number }[] = [];
  for (const rule of rules) {
    const schedule = rule.schedule;
    let hours = rule.hours;
    if (schedule.kind === 'once') {
      if (schedule.date !== date) continue;
    } else {
      if (!schedule.weekdays.includes(weekdayOf(date))) continue;
      const exception = schedule.exceptions.find((item) => item.date === date);
      if (exception) {
        if (!exception.hours) continue;
        hours = exception.hours;
      }
    }
    const start = Math.max(dayStart, minute(hours.start));
    const end = Math.min(dayEnd, minute(hours.end));
    if (start < end) ranges.push({ start, end });
  }
  const merged: typeof ranges = [];
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const previous = merged.at(-1);
    if (previous && previous.end >= range.start) previous.end = Math.max(previous.end, range.end);
    else merged.push(range);
  }
  return merged;
}
