import { Assignment } from './bots.js';
import { useState, useEffect, useRef, useMemo } from 'react';
import {
  cacheHitRate,
  type SelfContainedSessionDetail,
  type Span,
  type Block,
} from '../shared/contracts.js';
import {
  api,
  Bar,
  Change,
  Device,
  State,
  Tabs,
  useApp,
  useLoad,
  duration,
  num,
  pct,
  summary,
  time,
  encode,
} from './ui.js';
const roles = {
  system: '系统',
  user: '用户输入',
  handoff: '派发简报',
  thinking: '思考 Reasoning',
  assistant: '模型回复',
  tool_call: '工具调用',
  tool_result: '工具结果',
  diff: '代码变更',
};
const triggers = {
  dispatch_brief: '派发简报',
  user: '用户输入',
  subagent: '子代理调用',
  system: '系统触发',
};
function thinkingWidth(s: Span) {
  const ratio = s.thinkingRatio || 0;
  return ratio > 0 || (s.tokens?.reasoning || 0) > 0 || (s.thinkingMs || 0) > 0
    ? pct(Math.min(0.85, Math.max(0.22, ratio)))
    : '0%';
}
function pretty(b: Block) {
  if (b.toolArgsJson)
    try {
      return JSON.stringify(JSON.parse(b.toolArgsJson), null, 2);
    } catch {}
  return b.text;
}
function Transcript({
  block: b,
  path,
  active,
  q,
}: {
  block: Block;
  path: string;
  active: boolean;
  q: string;
}) {
  const [expanded, toggle] = useState(false),
    [full, set] = useState<string>(),
    [error, fail] = useState(''),
    [busy, load] = useState(false);
  const { inspect } = useApp();
  const value = full ?? pretty(b),
    at = q ? value.toLowerCase().indexOf(q) : -1;
  const compact =
    !expanded &&
    at < 0 &&
    ((b.kind === 'thinking' && !!value) ||
      value.length > 1400 ||
      value.split('\n', 10).length >= 10);
  return (
    <div id={b.blockId} className={'block ' + b.kind + (active ? ' highlight' : '')}>
      <div className="row">
        <em>{roles[b.kind]}</em>
        <b>{b.toolName}</b>
        <code>{time(b.timestampMs)}</code>
        {b.exitCode != null && (
          <code className={b.exitCode ? 'del' : 'add'}>exit {b.exitCode}</code>
        )}
        {b.diffStats?.map((d, i) => (
          <code key={i}>
            {d.path} <Change a={d.added} d={d.deleted} />
          </code>
        ))}
        {b.childSessionLink && (
          <button onClick={() => inspect(b.childSessionLink!.sessionId)}>
            穿透查看子 Agent 会话 →
          </button>
        )}
      </div>
      <pre className={compact ? 'compact' : ''}>
        {at >= 0 ? (
          <>
            {value.slice(0, at)}
            <mark>{value.slice(at, at + q.length)}</mark>
            {value.slice(at + q.length)}
          </>
        ) : compact ? (
          (b.kind === 'handoff'
            ? value
                .split(/^=== TASK ===\s*$/m)
                .at(-1)!
                .trimStart()
            : value
          ).slice(0, 1400)
        ) : (
          value
        )}
      </pre>
      {(compact || expanded) && (
        <button className="link" onClick={() => toggle(!expanded)}>
          {expanded ? '收起' : '展开全文'}
        </button>
      )}
      {b.truncated && b.blobKey && full === undefined && (
        <button
          disabled={busy}
          onClick={async () => {
            load(true);
            try {
              set((await api<{ text: string }>(path + '/blobs/' + encode(b.blobKey!))).text);
              toggle(true);
              fail('');
            } catch (e) {
              fail(String(e));
            } finally {
              load(false);
            }
          }}
        >
          加载完整自包含输出 (共 {((b.fullByteLength || 0) / 1024).toFixed(1)} KB)
        </button>
      )}
      {error}
    </div>
  );
}
function tooltip(s: Span) {
  return [
    s.kind,
    s.model || s.toolName || s.label,
    s.durationMs + ' ms',
    'TTFT ' + (s.ttftMs == null ? '—' : s.ttftMs + ' ms'),
    s.tokens ? summary(s.tokens) : '',
  ].join(' · ');
}
function color(s: Span) {
  if (s.track === 'model') return '#914aff';
  if (s.track === 'tool') return s.kind === 'subagent_spawn' ? '#00ace6' : '#ff821c';
  return ['context_fill', 'tool_return'].includes(s.kind) ? '#00c6a0' : '#3565ff';
}
export function Inspector({
  id,
  inline = false,
  close,
}: {
  id: string;
  inline?: boolean;
  close: () => void;
}) {
  const { project, inspect } = useApp(),
    { data, error } = useLoad<SelfContainedSessionDetail>('sessions/' + encode(id));
  const [full, maximize] = useState(false),
    [scale, set] = useState(0),
    [text, query] = useState(''),
    [page, move] = useState(0),
    [active, select] = useState<Span>();
  const scroll = useRef<HTMLDivElement>(null),
    drag = useRef<{ x: number; left: number } | undefined>(undefined),
    q = text.trim().toLowerCase();
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (inline && e.key === 'Escape' && !document.querySelector('dialog[open]')) close();
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [close, inline]);
  const turns = useMemo(
    () =>
      data?.turns
        .map((t) => {
          const blocks = t.blocks.filter(
            (b) =>
              !q ||
              [
                b.text,
                b.title,
                ...t.spans
                  .filter((s) => s.blockId === b.blockId)
                  .map((s) => s.model || s.toolName || s.kind),
              ]
                .join(' ')
                .toLowerCase()
                .includes(q),
          );
          let count = 0;
          while (blocks[count]?.kind === 'system') count++;
          return {
            ...t,
            setup: blocks.slice(0, count),
            blocks: blocks.slice(count),
            all: blocks,
          };
        })
        .filter((t) => t.all.length) || [],
    [data, q],
  );
  if (!data) return <State error={error} />;
  const { header: h } = data,
    path = 'daily/' + h.primaryDate + '/sessions/' + id;
  const width = Math.max(780, data.turns.reduce((n, t) => n + t.spans.length, 0) * 32),
    length = Math.max(1, h.endMs - h.startMs);
  const left = (s: Span) => (scale ? ((s.startMs - h.startMs) / length) * width : s.stepIndex * 32);
  function jump(i: number, s?: Span) {
    move(Math.floor(i / 20));
    select(s);
    const t = turns[i];
    if (!s && t.spans.length)
      scroll.current?.scrollTo({ left: left(t.spans[0]), behavior: 'smooth' });
    requestAnimationFrame(() =>
      scroll.current
        ?.closest('.inspector')
        ?.querySelector('#' + (s?.blockId || t.turnId))
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
    );
  }
  return (
    <div className={'inspector ' + (full ? 'full' : '')}>
      <div className="row">
        <h3>L3　会话回放</h3>
        <button onClick={() => maximize(!full)}>{full ? '收起' : '最大化全屏'}</button>
        {(inline || full) && <button onClick={close}>关闭</button>}
        {h.parentSessionId && <button onClick={() => inspect(h.parentSessionId!)}>↑ 父会话</button>}
        {h.childSessionIds.map((x, i) => (
          <button key={x} onClick={() => inspect(x)}>
            子调用会话 {i + 1}/{h.childSessionIds.length}
          </button>
        ))}
      </div>
      <h2>{h.title || id}</h2>
      <div className="row">
        <Device id={h.deviceId} />
        {h.bot && (
          <em>
            Bot · {h.bot}
            {h.originalBot !== h.bot && '（原 ' + h.originalBot + '）'}
          </em>
        )}
        {(h.projects ?? [h]).map((p) => (
          <button key={p.projectId} onClick={() => project(p.projectId)}>
            {p.projectName}
          </button>
        ))}
        <em>
          {h.harness} · {h.role}
        </em>
        <code>{h.models.join(' / ')}</code>
        <code>
          {h.cwd} {h.worktreeName} {h.gitBranch}
        </code>
      </div>
      <Assignment header={h} />
      <div className="banner">
        <div className="metrics">
          <span>
            ⏱ 活跃 {duration(h.activeDurationMs)} / 跨度 {duration(h.wallDurationMs)}
          </span>
          <span>轮次 {h.turnCount}</span>
          <span>模型调用 {h.modelCallCount}</span>
          <span>
            工具 / 子调用 {h.toolCallCount} / {h.subcallCount}
          </span>
          <span>
            {num(h.tokens.total)} Token · 缓存命中 {pct(cacheHitRate(h.tokens))}
          </span>
        </div>
        <Bar t={h.tokens} legend />
      </div>
      <div className="row">
        <Tabs items={['紧凑序列尺度', '真实耗时尺度']} selected={scale} on={set} />
        <input
          type="search"
          placeholder="搜索会话内容或工具"
          value={text}
          onChange={(e) => {
            query(e.target.value);
            move(0);
            select(undefined);
          }}
        />
        <small>{turns.length} 轮 · 浅紫为推理，深紫为可见输出</small>
      </div>
      <div className="jumps">
        {turns.map((t, i) => (
          <button key={t.turnId} onClick={() => jump(i)}>
            第 {t.turnIndex} 轮
          </button>
        ))}
      </div>
      <div className="waterfall">
        <div>
          {['输入', '模型', '工具'].map((k) => (
            <label key={k}>{k}</label>
          ))}
        </div>
        <div
          className="scroll"
          ref={scroll}
          onWheel={(e) => {
            if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY;
          }}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            drag.current = { x: e.clientX, left: e.currentTarget.scrollLeft };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (drag.current)
              e.currentTarget.scrollLeft = drag.current.left + drag.current.x - e.clientX;
          }}
          onPointerUp={() => (drag.current = undefined)}
        >
          <div className="tracks" style={{ width: width + 8 }}>
            {turns.map((t, i) => (
              <div key={t.turnId}>
                {t.spans[0] && <b style={{ left: left(t.spans[0]) }} />}
                {t.spans.map((s) => {
                  const match = !q || t.all.some((b) => b.blockId === s.blockId);
                  return (
                    <button
                      key={s.spanId}
                      aria-label={tooltip(s)}
                      title={tooltip(s)}
                      disabled={!match}
                      className={s === active ? 'selected' : ''}
                      style={{
                        background: color(s),
                        left: left(s),
                        top: 7 + 36 * ['input', 'model', 'tool'].indexOf(s.track),
                        width: scale ? Math.max(3, (s.durationMs / length) * width) : 28,
                      }}
                      onClick={() => jump(i, s)}
                    >
                      {s.track === 'model' && <span style={{ width: thinkingWidth(s) }} />}
                      {s.kind === 'subagent_spawn' ? '↗' : ''}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
      {active && (
        <div className="banner">
          {tooltip(active)}{' '}
          {active.childSessionId && (
            <button onClick={() => inspect(active.childSessionId!)}>穿透查看子 Agent 会话 →</button>
          )}
        </div>
      )}
      {turns.length > 20 && (
        <div className="row">
          <button disabled={!page} onClick={() => move(page - 1)}>
            上一页
          </button>
          {page + 1} / {Math.max(1, Math.ceil(turns.length / 20))}
          <button disabled={(page + 1) * 20 >= turns.length} onClick={() => move(page + 1)}>
            下一页
          </button>
        </div>
      )}
      {turns.slice(page * 20, page * 20 + 20).map((t) => (
        <div className="turn" id={t.turnId} key={t.turnId}>
          <h3>
            <span>第 {t.turnIndex} 轮</span>
            <em>{triggers[t.triggerKind]}</em>
            <code>
              {t.date} {time(t.startMs)}
            </code>
            <code>{duration(t.durationMs)}</code>
            <code>{num(t.tokens.total)} Token</code>
          </h3>
          {!!t.setup.length && (
            <details
              className="setup"
              open={!!q || t.setup.some((b) => b.blockId === active?.blockId)}
            >
              <summary>
                系统与环境初始化提示词 (共 {t.setup.length} 段) · <span>点击展开</span>
              </summary>
              {t.setup.map((b) => (
                <Transcript
                  key={b.blockId}
                  block={b}
                  active={b.blockId === active?.blockId}
                  q={q}
                  path={path}
                />
              ))}
            </details>
          )}
          {t.blocks.map((b) => (
            <Transcript
              key={b.blockId}
              block={b}
              active={b.blockId === active?.blockId}
              q={q}
              path={path}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
