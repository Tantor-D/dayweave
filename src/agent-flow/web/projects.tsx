import { Bots } from './bots.js';
import { MIXED } from '../shared/contracts.js';
import { useState, useEffect } from 'react';
import { FolderGit2, GitMerge, Clock3, Database, Monitor, GitBranch, ArrowLeft } from './icons.js';
import { cacheHitRate, sum, type ProjectDetail, type AgentDetail } from '../shared/contracts.js';
import {
  Bar,
  Card,
  Change,
  Device,
  State,
  Tabs,
  Sessions,
  useApp,
  useLoad,
  total,
  encode,
  duration,
  num,
  pct,
  entries,
  harnessColor,
} from './ui.js';
const columns = (s: string) => (
  <thead>
    <tr>
      {s.split('|').map((x) => (
        <th key={x}>{x}</th>
      ))}
    </tr>
  </thead>
);
export function Projects({ category, change }: { category: number; change: (n: number) => void }) {
  const { b } = useApp();
  const general = b.projectsIndex.find((p) => p.projectId === MIXED);
  return (
    <>
      <div className="row heading">
        <h2>项目总览</h2>
        <Tabs items={['项目', 'Bots', '混杂']} selected={category} on={change} />
        <div className="spacer" />
        <small>
          {category === 0
            ? '已识别的项目及关联会话'
            : category === 1
              ? '包含 Bot 直接会话与明确派发的子会话'
              : '未能可靠定位项目的活动，可在回放中调整归属'}
        </small>
      </div>
      {category === 1 ? (
        <Bots />
      ) : category === 2 ? (
        general ? (
          <Detail id={MIXED} embedded />
        ) : (
          <p>当前没有混杂会话。</p>
        )
      ) : (
        <ProjectList />
      )}
    </>
  );
}
function ProjectList() {
  const { b, split, project, merge } = useApp(),
    [q, set] = useState(''),
    [sort, order] = useState(0);
  const list = b.projectsIndex
    .filter((p) => p.category === 'repo')
    .filter((p) =>
      [p.displayName, ...p.deviceLocations.flatMap((l) => l.paths)]
        .join(' ')
        .toLowerCase()
        .includes(q.toLowerCase()),
    )
    .sort(
      (a, b) =>
        [
          b.totalTokens.total - a.totalTokens.total,
          b.activeAgentMs - a.activeAgentMs,
          b.lastActiveDate.localeCompare(a.lastActiveDate),
          b.sessionCount - a.sessionCount,
        ][sort],
    );
  const t = sum(list.map((x) => x.totalTokens)),
    active = total(list, (x) => x.activeAgentMs),
    max = Math.max(...list.map((x) => x.totalTokens.total));
  const devices = b.devices
    .map((d) => ({
      ...d,
      n: total(list, (p) => p.byDevice[d.deviceId]?.tokens.total || 0),
    }))
    .filter((d) => d.n);
  return (
    <>
      <div className="row heading">
        <small>{list.length} 个项目</small>
        <div className="spacer" />
        <code>
          {b.dailyIndex.at(-1)?.date} — {b.dailyIndex[0]?.date}
        </code>
      </div>
      <div className="cards">
        <Card
          title={
            <>
              <Database />总 Token 消耗
            </>
          }
          value={num(t.total)}
        >
          <Bar t={t} />
          <small>KV 缓存命中率　{pct(cacheHitRate(t))}</small>
        </Card>
        <Card
          title={
            <>
              <Clock3 />
              累计活跃工时
            </>
          }
          value={duration(active)}
        >
          <small>{total(list, (p) => p.sessionCount).toLocaleString()} 个会话</small>
          <small>每小时 {num((t.total * 3600000) / (active || 1))} Token</small>
        </Card>
        <Card
          title={
            <>
              <Monitor />
              多设备分布
            </>
          }
          value={devices.length + ' 台'}
        >
          <div className="bar">
            {devices.map((d) => (
              <span key={d.deviceId} style={{ width: pct(d.n / t.total), background: d.color }} />
            ))}
          </div>
          <div className="legend">
            {devices.map((d) => (
              <span key={d.deviceId}>
                <Device id={d.deviceId} /> {pct(d.n / t.total)}
              </span>
            ))}
          </div>
        </Card>
        <Card
          title={
            <>
              <GitBranch />
              活跃代码项目与变更
            </>
          }
          value={list.filter((x) => x.category === 'repo').length}
        >
          <small>代码行变更</small>
          <Change a={total(list, (x) => x.linesAdded)} d={total(list, (x) => x.linesDeleted)} />
        </Card>
      </div>
      <section>
        <div className="row">
          <div className="spacer" />
          <input
            type="search"
            placeholder="搜索项目或路径"
            value={q}
            onChange={(e) => set(e.target.value)}
          />
          <select value={sort} onChange={(e) => order(+e.target.value)}>
            {['按总 Token', '按活跃工时', '按最近活跃', '按会话数'].map((s, i) => (
              <option value={i} key={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div className="scroll">
          <table className="projects">
            {columns(
              '项目名称|设备|Token 消耗 · ' +
                (split ? '设备' : '五分桶') +
                '|缓存命中|活跃工时|会话 / 天数|最近活跃|操作',
            )}
            <tbody>
              {list.map((p) => (
                <tr key={p.projectId} onClick={() => project(p.projectId)}>
                  <td>
                    <button className="link name" title={p.displayName}>
                      <FolderGit2 />
                      {p.displayName}
                    </button>
                    {p.isCrossDevice && <em>跨设备</em>}
                  </td>
                  <td>
                    {p.deviceLocations.map((d) => (
                      <Device key={d.deviceId} id={d.deviceId} title={d.paths.join('\n')} />
                    ))}
                  </td>
                  <td title={p.totalTokens.total.toLocaleString()}>
                    {num(p.totalTokens.total)}
                    <Bar t={p.totalTokens} devices={p.byDevice} max={max} />
                  </td>
                  <td>{pct(p.cacheHitRate)}</td>
                  <td>{duration(p.activeAgentMs)}</td>
                  <td>
                    {p.sessionCount} / {p.activeDays}
                  </td>
                  <td>{p.lastActiveDate}</td>
                  <td>
                    <button
                      className="link"
                      onClick={(e) => {
                        e.stopPropagation();
                        merge(p.canonicalRepoKey);
                      }}
                    >
                      <GitMerge />
                      归并
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!list.length && <p>没有匹配项目</p>}
      </section>
    </>
  );
}
export function Detail({ id, embedded = false }: { id: string; embedded?: boolean }) {
  const { b, scope, project, day, split } = useApp(),
    { data: p, error } = useLoad<ProjectDetail>('projects/' + encode(id) + scope);
  const [date, set] = useState(''),
    [metric, choose] = useState(0),
    [stack, change] = useState<boolean>();
  useEffect(() => change(undefined), [split]);
  if (!p)
    return (
      <>
        <button onClick={() => project('')}>返回项目总览</button>
        <State error={error} />
      </>
    );
  const device = stack ?? split;
  const max = Math.max(1, ...p.dailySeries.map((d) => (metric ? d.activeAgentMs : d.tokens.total)));
  const color = (k: string) =>
    device ? b.devices.find((d) => d.deviceId === k)?.color : harnessColor(k);
  return (
    <>
      <div className="row heading">
        {!embedded && (
          <button onClick={() => project('')}>
            <ArrowLeft />
            返回项目总览
          </button>
        )}
        <h2>{p.displayName}</h2>
        {[...new Set(p.sessions.flatMap((h) => (h.bot ? [h.bot] : [])))].map((name) => (
          <em key={name}>Bot · {name}</em>
        ))}
      </div>
      {p.deviceLocations.map((l) => (
        <details key={l.deviceId}>
          <summary>
            <Device id={l.deviceId} />{' '}
            <code>
              {l.paths[0]}　{num(p.byDevice[l.deviceId].tokens.total)} ·{' '}
              {duration(p.byDevice[l.deviceId].activeAgentMs)}
            </code>
          </summary>
          <pre>{[...l.paths, ...l.branches, ...l.worktrees].join('\n')}</pre>
        </details>
      ))}
      <div className="cards">
        <Card title="Token 消耗" value={num(p.totalTokens.total)}>
          <Bar t={p.totalTokens} legend />
        </Card>
        <Card title="活跃工时" value={duration(p.activeAgentMs)}>
          <small>
            挂钟 {duration(p.wallClockUnionMs)} · 并行度 {p.parallelLeverage.toFixed(2)}×
          </small>
        </Card>
        <Card title="代码变更" value={<Change a={p.linesAdded} d={p.linesDeleted} />}>
          高频文件 {p.topFiles.length}
        </Card>
        <Card title="会话 / 轮次" value={p.sessionCount + ' / ' + p.turnCount}>
          {p.toolCallCount} 次工具调用
        </Card>
      </div>
      {split && (
        <div className="cards">
          {entries(p.byDevice).map(([id, d]) => (
            <Card key={id} title={<Device id={id} />} value={num(d.tokens.total)}>
              {duration(d.activeAgentMs)} · {d.sessionCount} 个会话
            </Card>
          ))}
        </div>
      )}
      <section>
        <div className="row">
          <h3>每日活动</h3>
          <Tabs items={['Token 消耗', '活跃工时']} selected={metric} on={choose} />
          <Tabs items={['按宿主', '按设备']} selected={+device} on={(i) => change(!!i)} />
        </div>
        <div className="scroll">
          <div className="chart">
            {p.dailySeries.map((d, i) => {
              const parts = entries(device ? d.byDevice : d.byHarness);
              return (
                <button
                  key={d.date}
                  aria-pressed={date === d.date}
                  title={[
                    d.date,
                    ...parts.map(
                      ([k, x]) =>
                        k + ' ' + x.tokens.toLocaleString() + ' Token · ' + x.activeAgentMs + ' ms',
                    ),
                  ].join('\n')}
                  onClick={() => set(date === d.date ? '' : d.date)}
                >
                  {parts.map(([k, x]) => (
                    <span
                      key={k}
                      style={{
                        height: pct((metric ? x.activeAgentMs : x.tokens) / max),
                        background: color(k),
                      }}
                    />
                  ))}
                  {i % Math.ceil(p.dailySeries.length / 10) === 0 && (
                    <small>{d.date.slice(5)}</small>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className="row">
          {Object.keys(device ? p.byDevice : p.byHarness).map((k) => (
            <span key={k}>
              <i style={{ background: color(k) }} />
              {k}
            </span>
          ))}
        </div>
      </section>
      <div className="grid">
        <section>
          <h3>设备 × 宿主 × 模型</h3>
          <div className="scroll">
            <table>
              {columns('设备 / 宿主|模型|Token|缓存命中|活跃|会话')}
              <tbody>
                {p.breakdown.map((r, i) => (
                  <tr key={i}>
                    <td>
                      <Device id={r.deviceId} />
                      <small>{r.harness}</small>
                    </td>
                    <td>{r.model}</td>
                    <td>{num(r.tokens.total)}</td>
                    <td>{pct(r.cacheHitRate)}</td>
                    <td>{duration(r.activeAgentMs)}</td>
                    <td>{r.sessionCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section>
          <h3>高频修改文件</h3>
          <div className="scroll">
            <table>
              {columns('文件|写入|变更')}
              <tbody>
                {p.topFiles.map((f) => (
                  <tr key={f.path}>
                    <td>
                      {f.deviceIds.map((k) => (
                        <i
                          key={k}
                          title={k}
                          style={{
                            background: b.devices.find((d) => d.deviceId === k)?.color,
                          }}
                        />
                      ))}
                      {f.path}
                    </td>
                    <td>{f.writeCount}</td>
                    <td>
                      <Change a={f.linesAdded} d={f.linesDeleted} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!p.topFiles.length && <p>没有记录到文件写入</p>}
          </div>
        </section>
      </div>
      <div className="row">
        <select value={date} onChange={(e) => set(e.target.value)}>
          <option value="">全部日期</option>
          {p.dailySeries.map((d) => (
            <option key={d.date}>{d.date}</option>
          ))}
        </select>
        {date && <button onClick={() => day(date, id)}>查看当日回顾 →</button>}
      </div>
      <Sessions
        key={date}
        rows={p.sessions.filter((h) => !date || p.sessionDates[h.sessionId].includes(date))}
      />
    </>
  );
}
export function Agents() {
  const { b, scope } = useApp(),
    [tab, set] = useState(0),
    [key, pick] = useState('');
  const rows = tab ? b.agentsIndex.models : b.agentsIndex.harnesses,
    id = key || rows[0]?.agentId;
  const { data: a, error } = useLoad<AgentDetail>(id ? 'agents/' + encode(id) + scope : '');
  return (
    <>
      <div className="row heading">
        <h2>Agent 与模型</h2>
        <Tabs
          items={['宿主工具', '底层模型']}
          selected={tab}
          on={(i) => {
            set(i);
            pick('');
          }}
        />
      </div>
      <div className="cards">
        {rows.slice(0, 4).map((r) => (
          <Card
            title={
              <button className="link" onClick={() => pick(r.agentId)}>
                {r.agentId}
              </button>
            }
            key={r.agentId}
            value={num(r.tokens.total)}
          >
            <Bar t={r.tokens} devices={r.byDevice} />
            <small>
              {duration(r.activeAgentMs)} · {r.sessionCount} 个会话
            </small>
          </Card>
        ))}
      </div>
      <section className="scroll">
        <table>
          {columns('名称|Token 消耗|缓存命中|推理占比|平均 TTFT|活跃时间|角色 · 会话数')}
          <tbody>
            {rows.map((r) => (
              <tr
                className={r.agentId === id ? 'chosen' : ''}
                key={r.agentId}
                onClick={() => pick(r.agentId)}
              >
                <td>
                  <button className="link">{r.agentId}</button>
                </td>
                <td>
                  {num(r.tokens.total)}
                  <Bar t={r.tokens} devices={r.byDevice} />
                </td>
                <td>{pct(r.cacheHitRate)}</td>
                <td>{pct(r.thinkingTokenShare)}</td>
                <td>{r.avgTtftMs == null ? '—' : duration(r.avgTtftMs)}</td>
                <td>{duration(r.activeAgentMs)}</td>
                <td>
                  {entries(r.byRole)
                    .map(([k, v]) => k + ' ' + v.sessionCount)
                    .join(' · ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {a ? (
        <>
          <div className="grid">
            <section>
              <h3>{id} · Token 构成</h3>
              <div className="pad">
                <Bar t={a.tokens} legend />
                {entries(a.byDevice).map(([k, d]) => (
                  <div className="result" key={k}>
                    <Device id={k} />
                    {num(d.tokens.total)} · {duration(d.activeAgentMs)}
                  </div>
                ))}
              </div>
            </section>
            <section>
              <h3>常用工具</h3>
              {a.topTools.slice(0, 8).map((t) => (
                <div className="tool" key={t.name}>
                  <code>{t.name}</code>
                  <div className="bar">
                    <span
                      style={{
                        background: '#2563EB',
                        width: pct(t.count / a.topTools[0].count),
                      }}
                    />
                  </div>
                  {t.count}
                </div>
              ))}
            </section>
          </div>
          <Sessions key={id} rows={a.sessions} />
        </>
      ) : id ? (
        <State error={error} />
      ) : (
        <p>暂无记录</p>
      )}
    </>
  );
}
