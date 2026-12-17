import { MIXED } from '../shared/contracts.js';
import { useRef, useState, useEffect } from 'react';
import {
  buckets,
  shortProjects,
  workSpans,
  grouped,
  segments,
  summarize,
  timelineScale,
  type Activity,
  type Segment,
  type Group,
  type WindowMs,
} from '../shared/activity.js';
import { duration, time, pct } from './ui.js';
import { dailyColors } from './daily-colors.js';
const SHORT = '@short-projects';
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
  const { color } = dailyColors(names.keys());
  let offset = 0;
  return (
    <section className="af-distribution">
      <div>
        <h3>项目时间分布</h3>
        <div className="af-ring">
          <svg viewBox="0 0 100 100" aria-label="各项目活跃时长占比">
            <circle cx="50" cy="50" r="42" fill="none" stroke="var(--soft)" strokeWidth="12" />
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
        <small>当前窗口 · {projects.filter(([id]) => id !== MIXED).length} 个项目</small>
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
  work: boolean;
  fit: boolean;
  dayRows: Activity[];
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
  work,
  fit,
  dayRows,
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
  const [expanded, toggle] = useState<string[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = 0;
  }, [lo, hi, fit]);
  const { fraction, timeAt, ticks, compressed } = timelineScale([lo, hi], fit, dayRows);
  const pos = (t: number) => 100 * fraction(t) + '%';
  const width = (a: number, b: number) => 100 * (fraction(b) - fraction(a)) + '%';
  const endLabel = time(hi) === '00:00:00' ? '24:00:00' : time(hi);
  const grid = ticks.length
    ? 'linear-gradient(90deg, ' +
      ticks
        .map(
          (t) =>
            `transparent ${pos(t)},var(--line) ${pos(t)} calc(${pos(t)} + 1px),transparent calc(${pos(t)} + 1px)`,
        )
        .join(',') +
      ')'
    : 'none';
  const { color, projectColors } = dailyColors(names.keys());
  const short = work ? shortProjects(dayRows) : new Set<string>();
  const order = (id: string) => (id === MIXED ? 2 : id === SHORT ? 1 : 0);
  const lines = [
    ...grouped(rows, (r) =>
      short.has(r.projectId) ? SHORT : group === 'all' ? '全部项目' : r[group],
    ),
  ].sort(([a], [b]) => order(a) - order(b));
  const overview = group === 'projectId' && !detail;
  const counts = segments(rows.filter((r) => r.projectId !== MIXED));
  const peak = counts.reduce((n, s) => Math.max(n, s.ids.length), 0);
  const summary = summarize(rows);
  const x = (t: number) => 1000 * fraction(t);
  const line = counts
    .map(
      (s, i) =>
        `H${x(s.startMs)}V${100 - (92 * s.ids.length) / peak}H${x(s.endMs)}${counts[i + 1]?.startMs === s.endMs ? '' : 'V100'}`,
    )
    .join('');
  const groups = lines.flatMap(([key, list]) => {
    const sessions = [...grouped(list, (r) => r.sessionId)].map(([id, items]) => ({
      id,
      key,
      items,
      child: true,
    }));
    if (detail) return sessions;
    return [
      { key, id: key, items: list, child: false },
      ...(overview && expanded.includes(key) ? sessions : []),
    ];
  });
  return (
    <div className="af-chart">
      {!detail && (
        <div className="af-summary">
          <strong>项目时间图</strong>
          <span>
            活跃项目 <b>{summary.projects.filter(([id]) => id !== MIXED).length}</b>
          </span>
          <span>
            活跃覆盖 <b>{duration(summary.coverage)}</b>
          </span>
          <span>
            并行时长 <b>{duration(summary.parallel)}</b>
          </span>
          <span>
            峰值 <b>{peak} 个项目</b>
          </span>
        </div>
      )}
      <div className="af-scroll" ref={scroller} data-width={fit ? 'fit' : 'default'}>
        <div
          className="af-canvas"
          style={
            fit
              ? undefined
              : {
                  width: `calc(var(--af-label) + 14px + ${Math.max(640, (span / 3600000) * 126)}px)`,
                }
          }
        >
          <div className="af-axis">
            <small>时间 · UTC+8{compressed && ' · 早段压缩'}</small>
            <div
              title={time(lo) + ' – ' + endLabel + (compressed ? '（09:00 前已压缩）' : '')}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = e.clientX;
              }}
              onPointerUp={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                const toTime = (x: number) =>
                  timeAt(Math.min(1, Math.max(0, (x - box.left) / box.width)));
                if (drag.current !== undefined && Math.abs(e.clientX - drag.current) > 5) {
                  const a = toTime(drag.current),
                    b = toTime(e.clientX);
                  if (Math.abs(a - b) >= 1000) setRange([Math.min(a, b), Math.max(a, b)]);
                }
                drag.current = undefined;
              }}
            >
              {!ticks.length && <span>窗口时长 {duration(span)}</span>}
              {ticks.map((at) => (
                <small key={at} style={{ left: `clamp(2.5ch, ${pos(at)}, 100% - 2.5ch)` }}>
                  {(at === hi ? endLabel : time(at)).slice(0, 5)}
                </small>
              ))}
            </div>
          </div>
          {!detail && (
            <div className="af-line af-concurrency">
              <div title="同一项目的并发会话只计一次，混杂不计入并行">
                <b>并行项目数</b>
                <small>峰值 {peak}</small>
              </div>
              <div className="af-spark" style={{ backgroundImage: grid }}>
                <svg aria-label="并行项目数曲线" viewBox="0 0 1000 100" preserveAspectRatio="none">
                  <path
                    d={'M0 100' + line + 'H1000Z'}
                    fill="currentColor"
                    fillOpacity=".15"
                    stroke="none"
                  />
                  <path
                    d={'M0 100' + line + 'H1000'}
                    stroke="currentColor"
                    fill="none"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                {counts.map((c) => (
                  <span
                    key={c.startMs}
                    style={{
                      left: pos(c.startMs),
                      width: width(c.startMs, c.endMs),
                    }}
                    title={
                      time(c.startMs) +
                      ' – ' +
                      time(c.endMs) +
                      ' · ' +
                      c.ids.length +
                      ' 个项目 · ' +
                      c.ids.map((id) => names.get(id)).join(' / ')
                    }
                  />
                ))}
              </div>
            </div>
          )}
          {groups.map(({ key, id, items, child }) => {
            const compact = work && key === SHORT && !child;
            const shortIds = compact ? [...new Set(items.map((r) => r.projectId))] : [];
            const label = compact
              ? '短项目'
              : child && key === SHORT
                ? names.get(items[0].projectId)
                : group === 'projectId'
                  ? names.get(key)
                  : group === 'deviceId'
                    ? items[0].deviceName
                    : key;
            const first = items[0];
            const spans = work && !child ? workSpans(items) : undefined;
            const tracks = spans?.reduce((n, s) => Math.max(n, s.track + 1), 1) ?? 1;
            const blocks: (Segment & {
              item?: Activity;
              sources?: Activity[];
              track?: number;
              coverage?: number;
            })[] = child
              ? items.map((r) => ({ ...r, ids: [r.projectId], item: r }))
              : spans
                ? spans.map((s) => ({
                    ...s,
                    item: undefined,
                    coverage: summarize(s.sources).coverage,
                  }))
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
              <div
                className={'af-line' + (child ? ' af-child' : '')}
                key={JSON.stringify([key, id, child])}
              >
                <div title={child ? first.title : label}>
                  {overview && !child ? (
                    <button
                      className="af-project"
                      aria-expanded={expanded.includes(key)}
                      onClick={() =>
                        toggle((old) =>
                          old.includes(key) ? old.filter((k) => k !== key) : [...old, key],
                        )
                      }
                    >
                      {!compact && <i style={{ background: color(key) }} />}
                      <b>
                        {label}
                        {compact && ' · ' + shortIds.length + ' 项'}
                      </b>
                      <span>{expanded.includes(key) ? '−' : '+'}</span>
                    </button>
                  ) : (
                    <b>{child ? first.title || first.family : label}</b>
                  )}
                  {compact ? (
                    <small
                      className="af-short-names"
                      title={shortIds.map((id) => names.get(id)).join(' / ')}
                    >
                      {shortIds.map((id) => (
                        <span key={id}>
                          <i style={{ background: color(id) }} />
                          {names.get(id)}
                        </span>
                      ))}
                    </small>
                  ) : child ? (
                    <small>
                      {first.header.bot
                        ? 'Bot · ' + first.header.bot
                        : group === 'all'
                          ? first.deviceName
                          : label}{' '}
                      · {first.family}
                    </small>
                  ) : (
                    overview && (
                      <small>
                        {duration(summarize(items).coverage)} ·{' '}
                        {new Set(items.map((r) => r.sessionId)).size} 会话
                      </small>
                    )
                  )}
                </div>
                <div
                  className="af-rail"
                  style={{
                    backgroundImage: grid,
                    height: child ? 30 : overview ? Math.max(34, tracks * 12) : 58,
                  }}
                >
                  {blocks.map((block, i) => {
                    const { startMs: a, endMs: b, ids, item } = block;
                    const coverage = block.coverage;
                    const active = item
                      ? [item]
                      : block.sources
                        ? block.sources
                        : items.filter(
                            (r) =>
                              ids.includes(r.projectId) &&
                              (a === b
                                ? r.startMs === a
                                : r.startMs < b && (r.endMs > a || r.startMs >= a)),
                          );
                    const bots = [
                      ...new Set(active.flatMap((r) => (r.header.bot ? [r.header.bot] : []))),
                    ];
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
                      ' · ' +
                      new Set(active.map((r) => r.sessionId)).size +
                      ' 会话' +
                      (bots.length ? ' · Bot ' + bots.join(' / ') : '') +
                      ' · ' +
                      [...new Set(active.map((r) => r.model))].join(' / ') +
                      (typeof coverage === 'number' ? ' · 活跃覆盖 ' + duration(coverage) : '');
                    const parts = ids.length > 3 ? [...ids.slice(0, 2), ''] : ids;
                    return (
                      <button
                        key={i}
                        className={step && !child ? 'af-bucket' : ''}
                        title={title}
                        aria-label={title}
                        style={{
                          ...(block.track !== undefined && tracks > 1
                            ? {
                                top: (100 * block.track) / tracks + '%',
                                height: 100 / tracks + '%',
                              }
                            : {}),
                          left: pos(a),
                          width: width(a, b),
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
                          if (item && overview) {
                            open(item.sessionId);
                            return;
                          }
                          select({
                            lo: a,
                            hi: b,
                            rows: active,
                            label: (compact ? names.get(ids[0]) : label) || key,
                          });
                        }}
                      >
                        {step && !child ? (
                          <>
                            <span style={projectColors(ids[0])}>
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
                            <span key={x} style={x ? projectColors(x) : { background: '#46556a' }}>
                              {!overview && (b - a) / span > 0.055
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
          })}
        </div>
      </div>
      <small className="af-hint">
        {hint ||
          (work
            ? '同一项目间隔 ≤ 5 分钟连成一段，空隙不计入活跃时长 · 全天活跃不足 10 分钟的项目合并分色 · 点击名称展开会话'
            : step
              ? '每格显示活跃最久的项目，+N 为其他项目数，底线表示活跃覆盖。点击查看全部，拖选刻度放大。'
              : detail
                ? '点击查看会话，双击打开回放'
                : overview
                  ? '点击项目名展开会话 · 拖选刻度放大 · 混杂不计入并行项目数'
                  : '拖选时间刻度放大 · 点击色块查看活动 · 上下分色表示项目并行')}
      </small>
    </div>
  );
}
function numTokens(n: number) {
  return n.toLocaleString() + ' Token';
}
