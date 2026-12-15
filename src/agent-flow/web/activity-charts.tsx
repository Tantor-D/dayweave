import { useRef, useState } from 'react';
import {
  buckets,
  grouped,
  segments,
  summarize,
  type Activity,
  type Group,
  type WindowMs,
} from '../shared/activity.js';
import { duration, time, pct } from './ui.js';
import { color } from '../shared/color.js';
export function Distribution({
  rows,
  names,
  focus,
}: {
  rows: Activity[];
  names: Map<string, string>;
  focus: (id: string) => void;
}) {
  const { projects, total, coverage, parallel } = summarize(rows);
  let offset = 0;
  return (
    <section className="af-distribution">
      <div>
        <h3>项目时间分布</h3>
        <div className="af-ring">
          <svg viewBox="0 0 100 100" aria-label="各项目活跃时长占比">
            <circle cx="50" cy="50" r="42" fill="none" stroke="#edf1f6" strokeWidth="12" />
            {projects.map(([id, ms]) => {
              const size = (100 * ms) / (total || 1),
                start = offset;
              offset += size;
              return (
                ms > 0 && (
                  <circle
                    key={id}
                    cx="50"
                    cy="50"
                    r="42"
                    pathLength="100"
                    transform="rotate(-90 50 50)"
                    fill="none"
                    stroke={color(id)}
                    strokeWidth="12"
                    strokeDasharray={size + ' ' + (100 - size)}
                    strokeDashoffset={-start}
                    onClick={() => focus(id)}
                  >
                    <title>
                      {names.get(id)} · {duration(ms)} · {pct(size / 100)}
                    </title>
                  </circle>
                )
              );
            })}
          </svg>
          <div>
            <b>{duration(total)}</b>
            <small>项目合计</small>
          </div>
        </div>
      </div>
      <div className="af-ranks">
        {projects.map(([id, ms]) => (
          <button key={id} onClick={() => focus(id)} title="聚焦项目">
            <i style={{ background: color(id) }} />
            <span>{names.get(id)}</span>
            <b>{duration(ms)}</b>
            <small>{pct(ms / (total || 1))}</small>
          </button>
        ))}
      </div>
      <div className="af-totals">
        <small>当前窗口 · {projects.length} 个项目</small>
        <b>{duration(coverage)}</b>活跃覆盖<b>{duration(parallel)}</b>项目并行
        <small>项目内去重，跨项目重叠时间分别计入各项目。</small>
      </div>
    </section>
  );
}
export type Selection = {
  lo: number;
  hi: number;
  rows: Activity[];
  label: string;
};
type Props = {
  rows: Activity[];
  group: Group;
  step: number;
  detail: boolean;
  names: Map<string, string>;
  range: WindowMs;
  setRange: (r: WindowMs) => void;
  select: (s: Selection) => void;
  open: (s: string) => void;
};
export function Timeline({
  rows,
  group,
  step,
  detail,
  names,
  range: [lo, hi],
  setRange,
  select,
  open,
}: Props) {
  const span = hi - lo,
    drag = useRef<number>(undefined),
    [hint, describe] = useState('');
  const pos = (t: number) => (100 * (t - lo)) / span + '%';
  const stamp = (n: number) => time(n).slice(0, span < 600000 ? 8 : 5);
  const ticks: number[] = [];
  if (step && span / step >= 3 && span / step <= 16) {
    const tickStep = step * Math.ceil(span / step / 8);
    for (let at = Math.ceil(lo / tickStep) * tickStep; at < hi; at += tickStep)
      if (at - lo > span * 0.09 && hi - at > span * 0.09) ticks.push(at);
  } else {
    const count = span < 600000 ? 6 : 8;
    for (let i = 1; i < count; i++) ticks.push(lo + (span * i) / count);
  }
  const lines = grouped(rows, (r) => (group === 'all' ? '全部项目' : r[group]));
  return (
    <div className="af-chart">
      <div className="af-scroll">
        <div className="af-axis">
          <small>时间 · UTC+8</small>
          <div
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = e.clientX;
            }}
            onPointerUp={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              const toTime = (x: number) =>
                Math.round(lo + span * Math.min(1, Math.max(0, (x - box.left) / box.width)));
              if (drag.current !== undefined && Math.abs(e.clientX - drag.current) > 5) {
                const a = toTime(drag.current),
                  b = toTime(e.clientX);
                if (Math.abs(a - b) >= 1000) setRange([Math.min(a, b), Math.max(a, b)]);
              }
              drag.current = undefined;
            }}
          >
            {[lo, ...ticks, hi].map((at, i) => (
              <small key={i} style={{ left: pos(at) }}>
                {at === hi && time(hi) === '00:00:00' ? '24:00' : stamp(at)}
              </small>
            ))}
          </div>
        </div>
        {[...lines].map(([key, list]) => {
          const label =
            group === 'projectId'
              ? names.get(key)
              : group === 'deviceId'
                ? list[0].deviceName
                : key;
          const bins = detail ? grouped(list, (r) => r.sessionId) : new Map([[key, list]]);
          return [...bins].map(([id, items]) => {
            const first = items[0];
            const blocks = detail
              ? items.map((r) => ({ ...r, ids: [r.projectId], item: r }))
              : step
                ? buckets(items, [lo, hi], step).map((s) => ({
                    ...s,
                    item: undefined,
                  }))
                : [
                    ...segments(items),
                    ...items
                      .filter((r) => r.durationMs === 0)
                      .map((r) => ({
                        startMs: r.startMs,
                        endMs: r.endMs,
                        ids: [r.projectId],
                      })),
                  ].map((s) => ({ ...s, item: undefined }));
            return (
              <div className="af-line" key={JSON.stringify([key, id])}>
                <div title={detail ? first.title : label}>
                  <b>{detail ? first.title || first.family : label}</b>
                  {detail && (
                    <small>
                      {group === 'all' ? first.deviceName : label} · {first.family}
                    </small>
                  )}
                </div>
                <div className="af-rail" style={{ height: detail ? 44 : 68 }}>
                  {blocks.map((block, i) => {
                    const { startMs: a, endMs: b, ids, item } = block;
                    const coverage = 'coverage' in block ? block.coverage : undefined;
                    const title =
                      time(a) +
                      ' – ' +
                      time(b) +
                      ' · ' +
                      (item
                        ? [
                            item.title,
                            item.host,
                            item.role,
                            item.model,
                            '整段 ' + numTokens(item.tokensTotal),
                          ].join(' · ')
                        : ids.map((x) => names.get(x)).join(' + ')) +
                      (typeof coverage === 'number' ? ' · 活跃覆盖 ' + duration(coverage) : '');
                    const parts = ids.length > 3 ? [...ids.slice(0, 2), ''] : ids;
                    return (
                      <button
                        key={i}
                        className={step ? 'af-bucket' : ''}
                        title={title}
                        aria-label={title}
                        style={{
                          left: pos(a),
                          width: (100 * (b - a)) / span + '%',
                        }}
                        onFocus={() => describe(title)}
                        onBlur={() => describe('')}
                        onMouseEnter={() => describe(title)}
                        onMouseLeave={() => describe('')}
                        onDoubleClick={() => {
                          if (item) open(item.sessionId);
                          else if (b - a >= 1000) setRange([a, b]);
                        }}
                        onClick={() => {
                          const active = item
                            ? [item]
                            : items.filter(
                                (r) =>
                                  ids.includes(r.projectId) &&
                                  (a === b
                                    ? r.startMs === a
                                    : r.startMs < b && (r.endMs > a || r.startMs >= a)),
                              );
                          select({
                            lo: a,
                            hi: b,
                            rows: active,
                            label: label || key,
                          });
                        }}
                      >
                        {step ? (
                          <>
                            <span style={{ background: color(ids[0]) }}>
                              {(b - a) / span > 0.04 ? names.get(ids[0]) : ''}
                              {ids.length > 1 && <small>+{ids.length - 1}</small>}
                            </span>
                            <i
                              style={{
                                width: (100 * Number(coverage)) / (b - a) + '%',
                              }}
                            />
                          </>
                        ) : (
                          parts.map((x) => (
                            <span key={x} style={{ background: x ? color(x) : '#46556a' }}>
                              {(b - a) / span > 0.055
                                ? x
                                  ? names.get(x)
                                  : '另 ' + (ids.length - 2) + ' 项'
                                : ''}
                            </span>
                          ))
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          });
        })}
      </div>
      <small className="af-hint">
        {hint ||
          (step
            ? '每格显示活跃最久的项目，+N 为其他项目数，底线表示活跃覆盖。点击查看全部，拖选刻度放大。'
            : detail
              ? '点击查看会话，双击打开回放'
              : '拖选时间刻度放大 · 点击色块查看活动 · 上下分色表示项目并行')}
      </small>
    </div>
  );
}
function numTokens(n: number) {
  return n.toLocaleString() + ' Token';
}
