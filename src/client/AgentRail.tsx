import { useEffect, useState } from 'react';
import type { Segment } from '../agent-flow/shared/activity';
import { midnight } from '../agent-flow/shared/contracts';
import { color } from '../agent-flow/shared/color';
import { api } from './api';
import { minuteLabel } from './time';

type Day = { names: Record<string, string>; segments: Segment[] };
type Days = Record<string, Day>;
export function useAgentTimeline(enabled: boolean, dates: string[]) {
  const query = enabled ? new URLSearchParams(dates.map((date) => ['date', date])).toString() : '';
  const [result, set] = useState<{ query: string; days?: Days; error?: string }>();
  useEffect(() => {
    if (!query) {
      set(undefined);
      return;
    }
    let current = true;
    api<Days>('/agent-flow/timeline?' + query).then(
      (days) => current && set({ query, days }),
      (err) => current && set({ query, error: String(err) }),
    );
    return () => {
      current = false;
    };
  }, [query]);
  return query && result?.query === query ? result : undefined;
}

export function visibleSegments(day: Day, date: string, start: number, end: number) {
  const base = midnight(date);
  return day.segments.flatMap(({ startMs, endMs, ids }) => {
    const from = Math.max(start, (startMs - base) / 60000);
    const to = Math.min(end, (endMs - base) / 60000);
    const point = startMs === endMs;
    if (point ? from !== to || from >= end : to <= from) return [];
    const label =
      minuteLabel(Math.floor(from)) +
      (point ? '' : '–' + minuteLabel(Math.ceil(to))) +
      ' · ' +
      ids.map((id) => day.names[id]).join(' / ');
    return [{ from, to, ids, label }];
  });
}

export function AgentRail({
  day,
  date,
  start,
  end,
  horizontal,
  open,
}: {
  day: Day;
  date: string;
  start: number;
  end: number;
  horizontal: boolean;
  open: (date: string) => void;
}) {
  const rows = visibleSegments(day, date, start, end);
  if (!rows.length) return null;
  const label = date + ' AI 活动，查看当日回顾';
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        open(date);
      }}
      style={{
        position: 'absolute',
        padding: 0,
        border: 0,
        borderRadius: 4,
        overflow: 'hidden',
        boxShadow: 'none',
        transform: 'none',
        background: 'color-mix(in srgb, var(--text) 7%, transparent)',
        ...(horizontal
          ? { bottom: 2, left: 0, width: '100%', height: 13 }
          : { right: 2, top: 0, height: '100%', width: 13 }),
      }}
    >
      {rows.map(({ from, to, ids, label }, index) => {
        const offset = ((from - start) / (end - start)) * 100 + '%';
        const length = ((to - from) / (end - start)) * 100 + '%';
        return (
          <span
            key={index}
            title={label}
            style={{
              display: 'flex',
              position: 'absolute',
              flexDirection: horizontal ? 'column' : 'row',
              ...(horizontal
                ? { left: offset, width: length, minWidth: 1, top: 0, bottom: 0 }
                : { top: offset, height: length, minHeight: 1, left: 0, right: 0 }),
            }}
          >
            {ids.map((id) => (
              <span key={id} style={{ flex: 1, background: color(id) }} />
            ))}
          </span>
        );
      })}
    </button>
  );
}
