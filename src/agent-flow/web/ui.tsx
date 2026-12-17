import { api as request } from '../../client/api.js';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  cacheHitRate,
  type Bootstrap,
  type SessionHeader,
  type TokenBuckets,
  type ByDevice,
} from '../shared/contracts.js';
export const encode = encodeURIComponent;
export function api<T>(path: string, body?: unknown) {
  return request<T>('/agent-flow/' + path, body);
}
export function useLoad<T>(url: string): { data?: T; error?: string } {
  const [result, set] = useState<{ url: string; data?: T; error?: string }>();
  useEffect(() => {
    let live = true;
    if (url)
      api<T>(url).then(
        (data) => live && set({ url, data }),
        (e) => live && set({ url, error: String(e) }),
      );
    return () => {
      live = false;
    };
  }, [url]);
  return result?.url === url ? result : {};
}
export const Context = createContext<{
  b: Bootstrap;
  busy: boolean;
  save: (path: string, body: unknown) => Promise<void>;
  scope: string;
  split: boolean;
  setSplit: (v: boolean) => void;
  deviceIds: string[];
  setDevices: (ids: string[]) => void;
  project: (id: string) => void;
  day: (date: string, p?: string) => void;
  inspect: (id: string) => void;
  merge: (key: string) => void;
}>(null!);
export const useApp = () => useContext(Context);
export const num = (n: number) =>
  new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(n);
export const pct = (n: number) => (n * 100).toFixed(1) + '%';
export const duration = (ms: number) =>
  ms >= 3600000
    ? (ms / 3600000).toFixed(1) + ' h'
    : ms >= 60000
      ? Math.round(ms / 60000) + ' min'
      : ms >= 1000
        ? (ms / 1000).toFixed(1) + ' s'
        : Math.round(ms) + ' ms';
export const time = (n: number) => new Date(n + 28800000).toISOString().slice(11, 19);
export const short = (s: string) => (s === 'local' ? '本机 Mac' : s.replace(/^ssh:/, ''));
export const buckets = [
  'inputUncached',
  'cacheRead',
  'cacheWrite',
  'reasoning',
  'outputVisible',
] as const;
export const labels = ['输入', '缓存读取', '缓存写入', '推理', '可见输出'];
export const colors = ['#3565ff', '#00c6a0', '#ffac16', '#914aff', '#ff477e'];
export const summary = (t: TokenBuckets) =>
  buckets.map((k, i) => labels[i] + ' ' + t[k].toLocaleString()).join(' · ');
const harnessColors: Record<string, string> = {
  orca: '#00bd98',
  'codex-cli': '#3565ff',
  'codex-desktop': '#ff821c',
  claude: '#914aff',
  tclaude: '#ff3779',
  'deepseek-harness': '#00ace6',
  'antigravity-cli': '#5153ff',
  'antigravity-ide': '#ff5143',
  workbuddy: '#cf3cec',
  codebuddy: '#74c51a',
};
export const harnessColor = (s: string) => harnessColors[s] || '#475569';
export const entries = Object.entries;
export const total = <T,>(a: T[], fn: (x: T) => number) => a.reduce((n, x) => n + fn(x), 0);
export function Device({ id, title }: { id: string; title?: string }) {
  const d = useApp().b.devices.find((x) => x.deviceId === id);
  return (
    <span className="device" title={title || d?.displayName}>
      <i style={{ background: d?.color }} />
      {d?.displayName.split(' (')[0] || short(id)}
    </span>
  );
}
export function Bar({
  t,
  devices,
  max,
  legend = false,
}: {
  t: TokenBuckets;
  devices?: ByDevice;
  max?: number;
  legend?: boolean;
}) {
  const { b, split } = useApp();
  const parts =
    split && devices
      ? entries(devices).map(([id, d]) => ({
          color: b.devices.find((x) => x.deviceId === id)?.color,
          name: short(id),
          value: d.tokens.total,
        }))
      : buckets.map((k, i) => ({
          name: labels[i],
          color: colors[i],
          value: t[k],
        }));
  return (
    <>
      <div
        className="bar"
        title={parts.map((x) => x.name + ' ' + x.value.toLocaleString()).join(' · ')}
      >
        {parts.map((p) => (
          <span
            key={p.name}
            style={{
              background: p.color,
              width: (p.value / (max || t.total || 1)) * 100 + '%',
            }}
          />
        ))}
      </div>
      {legend && (
        <div className="legend">
          {parts.map((p) => (
            <span key={p.name}>
              <i style={{ background: p.color }} />
              {p.name} <code>{num(p.value)}</code>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
export function Card({
  title,
  value,
  children,
}: {
  title: ReactNode;
  value: ReactNode;
  children?: ReactNode;
}) {
  return (
    <article>
      <label>{title}</label>
      <strong>{value}</strong>
      {children}
    </article>
  );
}
export function State({ error }: { error?: string }) {
  return <p role="status">{error || '正在读取归档…'}</p>;
}
export function Tabs({
  items,
  selected,
  on,
}: {
  items: string[];
  selected: number;
  on: (i: number) => void;
}) {
  return (
    <div className="tabs">
      {items.map((s, i) => (
        <button key={s} aria-pressed={i === selected} onClick={() => on(i)}>
          {s}
        </button>
      ))}
    </div>
  );
}
export function Change({ a, d }: { a: number; d: number }) {
  return (
    <code>
      <b className="add">+{num(a)}</b> <b className="del">−{num(d)}</b>
    </code>
  );
}
export function Sessions({ rows }: { rows: SessionHeader[] }) {
  const { inspect } = useApp(),
    [limit, set] = useState(30),
    [filters, filter] = useState<Record<string, string>>({});
  const keys = ['deviceId', 'harness', 'role'] as const;
  const list = rows
    .filter((h) => keys.every((k) => !filters[k] || h[k] === filters[k]))
    .sort((a, b) => b.startMs - a.startMs);
  return (
    <section>
      <div className="row">
        <h3>会话记录 · {list.length}</h3>
        {keys.map((k, i) => (
          <select
            key={k}
            value={filters[k] || ''}
            onChange={(e) => filter({ ...filters, [k]: e.target.value })}
          >
            <option value="">全部{['设备', '宿主', '角色'][i]}</option>
            {[...new Set(rows.map((h) => h[k]))].map((v) => (
              <option value={v} key={v}>
                {short(v)}
              </option>
            ))}
          </select>
        ))}
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {[
                '开始时间',
                '设备',
                '宿主 / 角色',
                '会话',
                '分支 / 工作树',
                '轮次 / 工具',
                '活跃时长',
                'Token',
              ].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.slice(0, limit).map((h) => (
              <tr key={h.sessionId} onClick={() => inspect(h.sessionId)}>
                <td>
                  {h.primaryDate} {time(h.startMs)}
                </td>
                <td>
                  <Device id={h.deviceId} />
                </td>
                <td>
                  {h.harness}
                  <small>{h.role}</small>
                </td>
                <td>
                  <button className="link" title={h.title}>
                    {h.title || h.sessionId}
                  </button>
                  <small>
                    {h.bot && 'Bot · ' + h.bot + ' / '}
                    {(h.projects ?? [h]).map((p) => p.projectName).join(' · ')}
                  </small>
                </td>
                <td>{h.gitBranch || h.worktreeName || '—'}</td>
                <td>
                  {h.turnCount} / {h.toolCallCount}
                </td>
                <td>{duration(h.activeDurationMs)}</td>
                <td title={pct(cacheHitRate(h.tokens))}>{num(h.tokens.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {limit < list.length && <button onClick={() => set(limit + 30)}>加载更多</button>}
    </section>
  );
}
