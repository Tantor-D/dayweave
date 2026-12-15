import { useState } from 'react';
import { suggestions } from '../shared/bots.js';
import { grouped } from '../shared/activity.js';
import { MIXED, type SessionHeader } from '../shared/contracts.js';
import { useApp, useLoad, State, Sessions, duration, total } from './ui.js';

export function Bots() {
  const { b, scope, save, busy, project } = useApp();
  const { data, error } = useLoad<SessionHeader[]>('bots' + scope);
  const [from, left] = useState(''),
    [to, right] = useState(''),
    [pending, confirm] = useState<{ from: string; to: string }>();
  if (!data) return <State error={error} />;
  const groups = [...grouped(data, (h) => h.bot!)].sort((a, b) => b[1].length - a[1].length);
  const names = groups.map(([name]) => name);
  const options = names.map((n) => <option key={n}>{n}</option>);
  const proposals = suggestions(names);
  return (
    <>
      <section>
        <div className="row">
          <h3>Bot 身份归并</h3>
          <small>按名称相似度建议，确认后对所有设备生效。保留原始身份与项目。</small>
        </div>
        <fieldset disabled={busy}>
          {!!proposals.length && (
            <div className="row">
              {proposals.map((pair) => (
                <button key={pair.from} onClick={() => confirm(pair)}>
                  建议合并　{pair.from} → {pair.to}
                </button>
              ))}
            </div>
          )}
          <div className="row">
            <select aria-label="待合并 Bot" value={from} onChange={(e) => left(e.target.value)}>
              <option value="">选择 Bot</option>
              {options}
            </select>
            →{' '}
            <select aria-label="保留的 Bot" value={to} onChange={(e) => right(e.target.value)}>
              <option value="">归入哪个 Bot</option>
              {options}
            </select>
            <button disabled={!from || !to || from === to} onClick={() => confirm({ from, to })}>
              预览合并
            </button>
          </div>
          {pending && (
            <div className="row banner" role="group" aria-label="确认身份归并">
              <b>
                将 {pending.from} 及其已归并的会话统一显示为 {pending.to}
              </b>
              <button
                className="primary"
                onClick={() => save('assignments', { kind: 'merge', ...pending, confirmed: true })}
              >
                确认合并
              </button>
              <button onClick={() => confirm(undefined)}>取消</button>
            </div>
          )}
          {Object.entries(b.assignments.bots).map(([name, target]) => (
            <div className="row" key={name}>
              {name} → {target}
              <button
                aria-label={'撤销合并 ' + name}
                onClick={() => save('assignments', { kind: 'undo', from: name })}
              >
                撤销合并
              </button>
            </div>
          ))}
        </fieldset>
      </section>
      {!groups.length && <p>当前设备没有 Bot 会话。</p>}
      {groups.map(([name, rows]) => {
        const projects = new Map(
          rows.flatMap((h) =>
            (h.projects ?? [h]).map((p) => [p.projectId, p.projectName] as const),
          ),
        );
        return (
          <details key={name}>
            <summary>
              <b>{name}</b>　{rows.length} 个会话 · {projects.size - Number(projects.has(MIXED))}{' '}
              个项目 · {duration(total(rows, (h) => h.activeDurationMs))}
            </summary>
            <div className="row">
              {[...projects].map(([id, label]) => (
                <button key={id} onClick={() => project(id)}>
                  {label}
                </button>
              ))}
            </div>
            <Sessions rows={rows} />
          </details>
        );
      })}
    </>
  );
}

export function Assignment({ header: h }: { header: SessionHeader }) {
  const { b, busy, save } = useApp();
  const assigned = b.assignments.sessions[h.sessionId] ?? '';
  const [draft, set] = useState(assigned);
  const choices = b.projectsIndex
    .filter((p) => p.category === 'repo')
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
  return (
    <details>
      <summary>调整会话归属 · {assigned ? '已手动指定' : '按活动自动判断'}</summary>
      <div className="row">
        <select
          aria-label="本会话所属项目"
          value={draft}
          onChange={(e) => set(e.target.value)}
          disabled={busy}
        >
          <option value="">自动判断（可跨项目）</option>
          <option value={MIXED}>混杂</option>
          {choices.map((p) => (
            <option key={p.projectId} value={p.canonicalRepoKey}>
              {p.displayName} · {p.deviceIds.join(' / ')}
            </option>
          ))}
        </select>
        <button
          className="primary"
          disabled={busy || draft === assigned}
          onClick={() =>
            save('assignments', { kind: 'assign', sessionId: h.sessionId, project: draft || null })
          }
        >
          保存归属
        </button>
        <small>手动指定将覆盖整段会话。选回自动判断可恢复时间分段，Bot 身份不变。</small>
      </div>
    </details>
  );
}
