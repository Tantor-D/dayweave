import { MIXED } from '../shared/contracts.js';
import { useState, useRef, Fragment } from 'react';
import { midnight, type DailySnapshot, type InteractionEdge } from '../shared/contracts.js';
import { Bar, State, useApp, useLoad, duration, pct, num, time, short } from './ui.js';
import {
  activities,
  clip,
  grouped,
  matches,
  type Activity,
  type Group,
  type WindowMs,
} from '../shared/activity.js';
import { Controls, groups, WORK_SPANS, type View } from './activity-controls.js';
import { Distribution, Timeline, type Selection } from './activity-charts.js';
import './daily.css';
function Calendar() {
  const { b, day } = useApp(),
    dates = b.dailyIndex;
  const max = Math.max(...dates.map((d) => d.metrics.activeAgentMs));
  return (
    <section className="calendar">
      {[...new Set(dates.map((d) => d.date.slice(0, 7)))].map((month) => {
        const first = new Date(month + '-01T00:00:00Z'),
          n = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
        return (
          <div key={month}>
            <b>{month}</b>
            <div className="month">
              {Array.from('一二三四五六日').map((x) => (
                <small key={x}>{x}</small>
              ))}
              {Array.from({ length: n }, (_, i) => {
                const date = month + '-' + String(i + 1).padStart(2, '0'),
                  m = dates.find((d) => d.date === date)?.metrics,
                  v = Math.sqrt((m?.activeAgentMs || 0) / (max || 1));
                return (
                  <button
                    key={date}
                    disabled={!m}
                    title={
                      m
                        ? date + ' · ' + duration(m.activeAgentMs) + ' · ' + num(m.tokens.total)
                        : date
                    }
                    style={{
                      gridColumnStart: i ? undefined : 1 + ((first.getUTCDay() + 6) % 7),
                      background: m ? 'rgba(37,99,235,' + (0.15 + 0.85 * v) + ')' : '#f1f5f9',
                      color: v > 0.55 ? 'white' : '#334155',
                    }}
                    onClick={() => day(date)}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}
function Graph({
  data,
  pid,
  selected,
  open,
}: {
  data: DailySnapshot;
  pid: string;
  selected: string;
  open: (s: string) => void;
}) {
  const [edge, pick] = useState<InteractionEdge>();
  const [hovered, hover] = useState<InteractionEdge>();
  const [node, highlight] = useState('');
  const active = hovered || (node ? undefined : edge);
  const touches = (e: InteractionEdge, id: string) =>
    e.fromSessionId === id || e.toSessionId === id;
  const label = (e: InteractionEdge) => e.taskTitle || e.sharedFiles?.join(', ') || '协作交接';
  const lane = data.projectLanes.find((l) => l.projectId === pid);
  const members = new Set(lane?.bursts.map((b) => b.sessionId));
  const own = data.sessions.filter((h) => members.has(h.sessionId));
  const ids = new Set(own.map((h) => h.sessionId));
  const related = data.interactionEdges.filter(
    (e) => ids.has(e.fromSessionId) || ids.has(e.toSessionId),
  );
  const connected = new Set(related.flatMap((e) => [e.fromSessionId, e.toSessionId]));
  const rows = [
    ...own,
    ...data.sessions.filter((h) => !ids.has(h.sessionId) && connected.has(h.sessionId)),
  ];
  const groups = new Map<string, typeof rows>();
  const rank = { coordinator: 0, coder: 1, reviewer: 2, standalone: 3 };
  for (const h of rows.sort((a, b) => rank[a.role] - rank[b.role])) {
    const k = [
      members.has(h.sessionId) ? '' : h.projectName,
      short(h.deviceId),
      h.harness,
      h.role,
      h.worktreeName || h.gitBranch,
    ]
      .filter(Boolean)
      .join(' · ');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(h);
  }
  const nodes = Array.from(groups).flatMap(([key, list], i) =>
    list.map((h, j) => ({ h, key, x: 218 + j * 208, y: 18 + i * 84 })),
  );
  const positions = new Map(nodes.map((n) => [n.h.sessionId, n]));
  const edges = related.filter(
    (e) => positions.has(e.fromSessionId) && positions.has(e.toSessionId),
  );
  return (
    <section id="graph">
      <div className="row">
        <h3>L2　{lane?.projectName} · 会话协作</h3>
        <small>实线 派发　┄ 虚线 文件交接 · {edges.length}</small>
        {selected && (
          <button className="primary" onClick={() => open(selected)}>
            打开所选会话 →
          </button>
        )}
      </div>
      <div className="scroll">
        <div
          className="canvas"
          style={{
            width: Math.max(600, ...nodes.map((n) => n.x + 215)),
            height: groups.size * 84 + 20,
          }}
        >
          {nodes.map(({ h, x, y, key }) => (
            <Fragment key={h.sessionId}>
              {x === 218 && (
                <small style={{ top: y, left: 16, width: 186 }} title={key}>
                  {key}
                </small>
              )}
              <button
                className={
                  (active ? touches(active, h.sessionId) : (node || selected) === h.sessionId)
                    ? 'chosen'
                    : ''
                }
                onMouseEnter={() => highlight(h.sessionId)}
                onMouseLeave={() => highlight('')}
                title={h.title}
                style={{ top: y, left: x }}
                onClick={() => open(h.sessionId)}
              >
                <code>
                  {time(h.startMs)} · {num(h.tokens.total)}
                </code>
                <span>{h.title || h.sessionId}</span>
              </button>
            </Fragment>
          ))}
          <svg width="100%" height="100%">
            <defs>
              {['#64748B', '#2563EB'].map((fill, i) => (
                <marker
                  key={fill}
                  id={'arrow' + i}
                  markerWidth="6"
                  markerHeight="6"
                  refX="5"
                  refY="3"
                  orient="auto"
                >
                  <path d="M0 0L5 3L0 6Z" fill={fill} fillOpacity={i ? 1 : 0.45} />
                </marker>
              ))}
            </defs>
            {edges.map((e, i) => {
              const a = positions.get(e.fromSessionId)!,
                z = positions.get(e.toSessionId)!;
              const lit = active ? active === e : touches(e, node || selected);
              const x = a.x + 92,
                u = z.x + 92;
              const down = a.y < z.y,
                same = a.y === z.y;
              const y = a.y + (down ? 52 : 0),
                v = z.y + (down || same ? 0 : 52);
              const dir = down ? 1 : -1,
                offset = 10 + (i % 4) * 2;
              const gutter = a.x + 190 + (i % 5) * 3;
              const path = same
                ? `M${x} ${y} C${x} ${y - 20} ${u} ${v - 20} ${u} ${v}`
                : Math.abs(a.y - z.y) === 84
                  ? `M${x} ${y} V${y + dir * offset} H${u} V${v}`
                  : `M${x} ${y} V${y + dir * offset} H${gutter} V${v - dir * offset} H${u} V${v}`;
              return (
                <g
                  key={i}
                  onMouseEnter={() => hover(e)}
                  onMouseLeave={() => hover(undefined)}
                  onClick={() => pick(e)}
                  tabIndex={0}
                  onKeyDown={(ev) => ev.key === 'Enter' && pick(e)}
                >
                  <title>{e.taskTitle || e.sharedFiles?.join(', ') || e.kind}</title>
                  <path d={path} stroke="transparent" strokeWidth="10" />
                  <path
                    d={path}
                    stroke={lit ? '#2563EB' : '#64748B'}
                    strokeOpacity={lit ? 1 : 0.32}
                    strokeWidth={lit ? 2.2 : 1.5}
                    strokeLinejoin="round"
                    strokeDasharray={e.kind === 'implicit_handoff' ? '5 4' : undefined}
                    markerEnd={lit ? 'url(#arrow1)' : 'url(#arrow0)'}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      </div>
      {edges.length > 0 && (
        <div className="row edges">
          {edges.map((e, i) => (
            <button
              key={i}
              title={label(e)}
              aria-pressed={edge === e}
              onMouseEnter={() => hover(e)}
              onMouseLeave={() => hover(undefined)}
              onClick={() => pick(edge === e ? undefined : e)}
            >
              #{i + 1} {label(e)}
            </button>
          ))}
        </div>
      )}
      {edge && (
        <div className="banner edgeInfo">
          <strong>
            {edge.crossDevice && '跨设备派发 · '}
            {label(edge)}
          </strong>
          {edge.briefPreview && <div>{edge.briefPreview}</div>}
          {edge.verdictPreview && <div>{edge.verdictPreview}</div>}
          {edge.taskTitle && edge.sharedFiles?.join(' · ')}
        </div>
      )}
    </section>
  );
}
export function Daily({
  date,
  view,
  setView,
}: {
  date: string;
  view: View;
  setView: (v: View) => void;
}) {
  const { b, day, scope, split, setSplit } = useApp(),
    index = b.dailyIndex;
  const i = Math.max(
      0,
      index.findIndex((x) => x.date === date),
    ),
    d = index[i]?.date;
  const [calendar, toggle] = useState(false);
  const { data, error } = useLoad<DailySnapshot>(d ? 'daily/' + d + scope : '');
  const effective = {
    ...view,
    group: split
      ? ('deviceId' as const)
      : view.group === 'deviceId'
        ? ('projectId' as const)
        : view.group,
  };
  return (
    <>
      <div className="row heading">
        <h2>每日回顾</h2>
        <button disabled={!index[i + 1]} onClick={() => day(index[i + 1].date)}>
          ‹ 前一活跃日
        </button>
        <button onClick={() => toggle(!calendar)}>{d || '日期'} ▾</button>
        <button disabled={!i} onClick={() => day(index[i - 1].date)}>
          后一活跃日 ›
        </button>
        <button disabled={!i} onClick={() => day(index[0].date)}>
          跳至最新日
        </button>
      </div>
      {calendar && <Calendar />}
      {!d ? (
        <p>暂无活跃日</p>
      ) : !data ? (
        <State error={error} />
      ) : (
        <Review
          key={d}
          data={data}
          view={effective}
          update={(v) => {
            setView(v);
            setSplit(v.group === 'deviceId');
          }}
        />
      )}
    </>
  );
}

function Review({
  data,
  view,
  update,
}: {
  data: DailySnapshot;
  view: View;
  update: (v: View) => void;
}) {
  const { inspect, b } = useApp();
  const [range, set] = useState<WindowMs>(),
    [selection, select] = useState<Selection>(),
    [drill, expand] = useState<Selection>(),
    [graph, pick] = useState('');
  const [fit, setFit] = useState(() => localStorage.getItem('agent-flow.fit') !== 'false');
  const [hideMixed, setHideMixed] = useState(
    () =>
      localStorage.getItem('agent-flow.hideMixed') === 'true' &&
      !view.filters.projectId?.includes(MIXED),
  );
  const chart = useRef<HTMLElement>(null);
  const start = midnight(data.date),
    end = start + 86400000;
  const all = activities(data),
    names = new Map(data.projectLanes.map((l) => [l.projectId, l.projectName]));
  const filtered = all.filter(
    (r) => (!hideMixed || r.projectId !== MIXED) && matches(r, view.filters),
  );
  const auto: WindowMs = filtered.length
    ? [
        Math.max(start, filtered[0].startMs - 900000),
        Math.min(end, filtered.reduce((max, r) => Math.max(max, r.endMs), start) + 900000),
      ]
    : [start, end];
  const [lo, hi] = drill ? [drill.lo, Math.max(drill.hi, drill.lo + 1000)] : range || auto;
  const rows = clip(drill?.rows || filtered, [lo, hi]);
  function clear() {
    select(undefined);
    expand(undefined);
    pick('');
  }
  function change(v: View) {
    clear();
    if (v.filters.projectId?.includes(MIXED)) setHideMixed(false);
    update(v);
  }
  function zoom(r?: WindowMs) {
    if (drill) update({ ...view, detail: true });
    clear();
    set(r);
  }
  function scale(f: number) {
    const width = Math.min(end - start, Math.max(1000, Math.round((hi - lo) * f)));
    const a = Math.max(start, Math.min(end - width, Math.round((hi + lo - width) / 2)));
    zoom([a, a + width]);
  }
  const detail = !!drill || view.detail;
  const minutes = view.minutes === WORK_SPANS && view.group !== 'projectId' ? 0 : view.minutes;
  const work = !detail && minutes === WORK_SPANS;
  const step =
    detail || work
      ? 0
      : minutes === -1
        ? rows.length > 36 && hi - lo >= 120000
          ? [1, 5, 15, 30, 60, 120].find((n) => hi - lo <= n * 60000 * 18) || 120
          : 0
        : minutes;
  const active = selection?.rows || rows;
  const ids = new Set(active.map((r) => r.sessionId));
  const from = selection?.lo ?? lo,
    to = selection?.hi ?? hi;
  const related = data.interactionEdges.filter(
    (e) => ids.has(e.fromSessionId) || ids.has(e.toSessionId),
  );
  const neighbors = new Set(related.flatMap((e) => [e.fromSessionId, e.toSessionId]));
  const graphDay = {
    ...data,
    sessions: data.sessions.filter((h) => ids.has(h.sessionId) || neighbors.has(h.sessionId)),
    interactionEdges: related,
  };
  return (
    <div className="af-review">
      <section ref={chart}>
        <Controls rows={all} view={view} change={change} names={names} />
        <div className="row">
          <div className="tabs">
            {['项目概览', '会话明细'].map((label, i) => (
              <button
                key={label}
                aria-pressed={detail === !!i}
                onClick={() => {
                  if (drill && !i) {
                    select(drill);
                    expand(undefined);
                    pick('');
                  } else change({ ...view, detail: !!i });
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <select
            aria-label="泳道分组"
            value={view.group}
            onChange={(e) => change({ ...view, group: e.target.value as Group })}
          >
            {Object.entries(groups).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
          {!detail && (
            <select
              aria-label="时间粒度"
              value={minutes}
              onChange={(e) => change({ ...view, minutes: Number(e.target.value) })}
            >
              {view.group === 'projectId' && <option value={WORK_SPANS}>工作跨度</option>}
              <option value={-1}>自动 · {step ? step + ' 分钟' : '精确'}</option>
              <option value={0}>精确时段</option>
              {[5, 15, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {m} 分钟
                </option>
              ))}
            </select>
          )}
          <div className="spacer" />
          <div className="tabs" role="group" aria-label="时间轴宽度">
            {['默认宽度', '自适应'].map((name, i) => (
              <button
                key={name}
                title={i ? '将整个时间窗口铺满可用宽度' : '每小时 126 像素，较长时间段可横向滚动'}
                aria-pressed={fit === !!i}
                onClick={() => {
                  setFit(!!i);
                  localStorage.setItem('agent-flow.fit', String(!!i));
                }}
              >
                {name}
              </button>
            ))}
          </div>
          {names.has(MIXED) && (
            <button
              aria-pressed={hideMixed}
              onClick={() => {
                clear();
                setHideMixed(!hideMixed);
                localStorage.setItem('agent-flow.hideMixed', String(!hideMixed));
              }}
            >
              {hideMixed ? '显示混杂' : '隐藏混杂'}
            </button>
          )}
          <button onClick={() => zoom()}>聚焦活动</button>
          <button onClick={() => zoom([start, end])}>全天</button>
          <button aria-label="缩小" disabled={hi - lo >= 86400000} onClick={() => scale(2)}>
            −
          </button>
          <button aria-label="放大" disabled={hi - lo <= 1000} onClick={() => scale(0.5)}>
            ＋
          </button>
        </div>
        {drill && (
          <div className="row">
            <button
              onClick={() => {
                select(drill);
                expand(undefined);
                pick('');
              }}
            >
              ‹ 返回项目概览
            </button>
            {time(drill.lo)} – {time(drill.hi)} · {drill.label}
          </div>
        )}
        {rows.length ? (
          <Timeline
            fit={fit}
            work={work}
            dayRows={filtered}
            rows={rows}
            names={names}
            range={[lo, hi]}
            step={step * 60000}
            group={view.group}
            detail={detail}
            select={(s) => {
              select(s);
              pick('');
            }}
            setRange={zoom}
            open={inspect}
          />
        ) : (
          <p>
            {filtered.length
              ? '此时间窗口没有活动，请选择聚焦活动。'
              : '当前筛选没有匹配活动，试试移除部分条件。'}
          </p>
        )}
      </section>
      {selection && (
        <section>
          <div className="row">
            <h3>
              {selection.label}　{time(from)} – {time(to)}
            </h3>
            {!detail && (
              <button
                className="primary"
                onClick={() => {
                  expand(selection);
                  select(undefined);
                  pick('');
                  chart.current?.scrollIntoView();
                }}
              >
                展开会话
              </button>
            )}
            <button
              onClick={() => {
                select(undefined);
                pick('');
              }}
            >
              关闭选区
            </button>
          </div>
          <Evidence rows={active} from={from} to={to} detail={detail} graph={pick} open={inspect} />
        </section>
      )}
      {graph && (
        <>
          <div className="af-flex">
            <button onClick={() => pick('')}>收起协作图</button>
            <small>展示当日直接关联的会话作为上下文，不计入当前选区统计。</small>
          </div>
          <Graph
            key={graph}
            pid={graph}
            selected={ids.size === 1 ? active[0].sessionId : ''}
            data={graphDay}
            open={inspect}
          />
        </>
      )}
      {!!rows.length && (
        <Distribution
          rows={rows}
          names={names}
          focus={(id) =>
            change({
              ...view,
              filters: {
                ...view.filters,
                projectId:
                  view.filters.projectId?.length === 1 && view.filters.projectId[0] === id
                    ? []
                    : [id],
              },
            })
          }
        />
      )}
      {detail && !selection && rows.length > 0 && (
        <section>
          <div className="row">
            <h3>当前窗口的会话</h3>
          </div>
          <Evidence rows={rows} from={lo} to={hi} detail graph={pick} open={inspect} />
        </section>
      )}
      <details className="af-day">
        <summary>当日用量 · 所选设备全部活动　{num(data.metrics.tokens.total)} Token</summary>
        <div className="pad">
          <div className="spark">
            {data.metrics.hourlyActiveMs.map((n, i) => (
              <div key={i} title={i + ' 时 · ' + duration(n)}>
                {Object.entries(data.metrics.hourlyByDevice).map(([k, a]) => (
                  <span
                    key={k}
                    style={{
                      background: b.devices.find((x) => x.deviceId === k)?.color,
                      height: pct(a[i] / Math.max(1, ...data.metrics.hourlyActiveMs)),
                    }}
                  />
                ))}
              </div>
            ))}
          </div>
          <div className="af-flex">
            {Object.entries(data.metrics.byDevice).map(([k, v]) => (
              <small key={k}>
                {v.deviceName} · {duration(v.activeAgentMs)} · {num(v.tokens.total)} Token
              </small>
            ))}
          </div>
          <Bar t={data.metrics.tokens} devices={data.metrics.byDevice} />
          <small>
            累计 Agent 活跃 {duration(data.metrics.activeAgentMs)} · 并行度{' '}
            {data.metrics.parallelLeverage.toFixed(2)}× · {data.metrics.sessionCount} 个会话 ·{' '}
            {data.metrics.toolCallCount} 次工具调用 · 缓存命中 {pct(data.metrics.cacheHitRate)}
          </small>
        </div>
      </details>
    </div>
  );
}
function Evidence({
  rows,
  from,
  to,
  detail,
  graph,
  open,
}: {
  rows: Activity[];
  from: number;
  to: number;
  detail: boolean;
  graph: (id: string) => void;
  open: (id: string) => void;
}) {
  return (
    <>
      {[...grouped(rows, (r) => r.projectId)].map(([id, list]) => {
        const sessions = grouped(list, (r) => r.sessionId);
        const files = [...sessions.values()].flatMap((items) =>
          items[0].header.fileChanges.filter(
            (f) =>
              f.timestampMs >= from &&
              f.timestampMs <= to &&
              items.some((r) => r.startMs <= f.timestampMs && r.endMs >= f.timestampMs),
          ),
        );
        const main = [...sessions.values()].filter(([r]) => !r.header.parentSessionId);
        return (
          <div className="af-evidence" key={id}>
            <div className="af-flex">
              <h3>{list[0].header.projectName}</h3>
              <button
                onClick={() => {
                  graph(id);
                  requestAnimationFrame(() => document.getElementById('graph')?.scrollIntoView());
                }}
              >
                查看协作图
              </button>
            </div>
            {detail ? (
              [...sessions].map(([sid, items]) => {
                const r = items[0],
                  parent = r.header.parentSessionId;
                return (
                  <div className="af-session" key={sid}>
                    <div>
                      <b>{r.title || r.family}</b>
                      <small>
                        {r.header.bot && `Bot · ${r.header.bot} · `}
                        {r.deviceName} · {r.host} · {r.entry} · {r.family} · {r.role} ·{' '}
                        {[...new Set(items.map((x) => x.model))].join(' / ')}
                      </small>
                    </div>
                    {parent && <button onClick={() => open(parent)}>父会话 · 上下文</button>}
                    <button onClick={() => open(sid)}>打开回放 →</button>
                  </div>
                );
              })
            ) : (
              <p>
                {[...new Set(main.map(([r]) => r.title).filter(Boolean))].slice(0, 3).join(' · ') ||
                  '该时段有项目活动'}
              </p>
            )}
            {files.length > 0 ? (
              <details>
                <summary>
                  {new Set(files.map((f) => f.path)).size} 个文件有改动　+
                  {files.reduce((n, f) => n + f.added, 0)} / −
                  {files.reduce((n, f) => n + f.deleted, 0)}
                </summary>
                {files.map((f, i) => (
                  <p key={i}>
                    {time(f.timestampMs)} · {f.op} · {f.path}　+{f.added} / −{f.deleted}
                  </p>
                ))}
              </details>
            ) : (
              <small>此时段没有归档的文件改动</small>
            )}
          </div>
        );
      })}
    </>
  );
}
