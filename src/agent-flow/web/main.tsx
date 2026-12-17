import { useState, useEffect, useRef, type ReactNode } from 'react';

import { Activity, Search, RefreshCw, Settings2, X, Layers, Columns2 } from './icons.js';
import { Context, api, useApp, useLoad, encode, Tabs, Device, State, entries } from './ui.js';
import type { Bootstrap, SessionHeader } from '../shared/contracts.js';
import { Projects, Detail, Agents } from './projects.js';
import { initial } from './activity-controls.js';
import { Daily } from './daily.js';
import { Inspector } from './inspector.js';
import './style.css';
function Modal({
  close,
  children,
  wide = false,
}: {
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="inside">
        <button className="close" aria-label="关闭" onClick={close}>
          <X />
        </button>
        {children}
      </div>
    </dialog>
  );
}
function SearchBox() {
  const { b, scope, inspect, day, project } = useApp(),
    [text, set] = useState(''),
    [q, query] = useState(''),
    [deep, setDeep] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => query(text.trim()), 200);
    return () => clearTimeout(t);
  }, [text]);
  const { data, error } = useLoad<SessionHeader[]>(
    q ? 'search' + scope + (deep ? '&q=' : '&quick=1&q=') + encode(q) : '',
  );
  const matches = (s: string) => s.toLowerCase().includes(q.toLowerCase());
  return (
    <>
      <h2>搜索归档</h2>
      <input
        autoFocus
        className="fill"
        placeholder="会话标题、项目、修改文件或日期"
        value={text}
        onChange={(e) => set(e.target.value)}
      />
      <label className="row">
        <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
        同时搜索用户消息、交接记录与工具名（较慢）
      </label>
      <div className="row">
        {b.projectsIndex
          .filter((p) => matches(p.displayName))
          .slice(0, 6)
          .map((p) => (
            <button key={p.projectId} onClick={() => project(p.projectId)}>
              {p.displayName}
            </button>
          ))}
      </div>
      <div className="row">
        {b.dailyIndex
          .filter((d) => matches(d.date))
          .slice(0, 5)
          .map((d) => (
            <button key={d.date} onClick={() => day(d.date)}>
              {d.date}
            </button>
          ))}
      </div>
      {q && !data ? (
        <State error={error} />
      ) : data?.length === 0 ? (
        <p>未找到匹配的会话</p>
      ) : (
        data?.map((h) => (
          <div className="result" key={h.sessionId}>
            <button
              onClick={() => day(h.primaryDate, h.projects?.length ? undefined : h.projectId)}
            >
              {h.primaryDate}
            </button>
            <button className="link" onClick={() => inspect(h.sessionId)}>
              <Device id={h.deviceId} /> {h.bot && 'Bot · ' + h.bot + ' / '}
              {(h.projects ?? [h]).map((p) => p.projectName).join(' · ')} · {h.title || h.sessionId}
            </button>
          </div>
        ))
      )}
    </>
  );
}
function Manager({
  initial,
  save,
  busy,
}: {
  initial: string;
  save: (path: string, body: unknown) => Promise<void>;
  busy: boolean;
}) {
  const { b } = useApp(),
    [tab, set] = useState(+!!initial),
    [a, left] = useState(initial),
    [z, right] = useState(''),
    [name, rename] = useState('');
  const all = useLoad<Bootstrap>('bootstrap?rev=' + encode(JSON.stringify(b.projectAliases)));
  const aliases = b.projectAliases;
  const select = (v: string, change: (v: string) => void) => (
    <select value={v} onChange={(e) => change(e.target.value)}>
      <option value="">选择项目</option>
      {(all.data || b).projectsIndex
        .filter((p) => p.category === 'repo')
        .map((p) => (
          <option key={p.projectId} value={p.canonicalRepoKey}>
            {p.displayName} · {p.deviceIds.join(', ')}
          </option>
        ))}
    </select>
  );
  return (
    <>
      <h2>设备与项目归并</h2>
      <Tabs items={['多设备管理', '跨设备项目融合映射']} selected={tab} on={set} />
      <fieldset disabled={busy}>
        {tab === 0 ? (
          <>
            {b.devices.map((d) => (
              <div className="result" key={d.deviceId}>
                <Device id={d.deviceId} />
                <small title={d.lastError}>
                  {d.status} · {d.sessionCount}
                </small>
                {d.kind !== 'bundle' && (
                  <label>
                    <input
                      type="checkbox"
                      checked={d.enabled}
                      onChange={() =>
                        save('devices', {
                          deviceId: d.deviceId,
                          enabled: !d.enabled,
                        })
                      }
                    />
                    启用
                  </label>
                )}
                {d.kind === 'ssh' && (
                  <button onClick={() => save('devices/' + encode(d.deviceId) + '/probe', {})}>
                    测试连通性
                  </button>
                )}
                {!!d.sessionCount && (
                  <a href={'/api/agent-flow/devices/' + encode(d.deviceId) + '/export-bundle'}>
                    导出
                  </a>
                )}
              </div>
            ))}
            <p>增量同步只读取本机和已启用的 SSH 设备。离线包可能包含私人对话，请仅导入可信文件。</p>
            <h3>添加 SSH 设备</h3>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const hostAlias = String(f.get('host')).trim();
                save('devices', {
                  hostAlias,
                  displayName: f.get('name') || hostAlias,
                  enabled: true,
                  customRoots: String(f.get('roots'))
                    .split(',')
                    .map((x) => x.trim())
                    .filter(Boolean),
                });
              }}
            >
              <input name="host" placeholder="SSH 主机别名" required />
              <input name="name" placeholder="显示名称" />
              <input name="roots" placeholder="自定义根目录 (逗号分隔)" />
              <button>添加</button>
            </form>
            <h3>导入离线设备包</h3>
            <input
              type="file"
              accept=".zst"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) save('devices/import-bundle', f);
              }}
            />
          </>
        ) : (
          <>
            <div className="row">
              {select(a, left)}
              {select(z, right)}
              <input
                placeholder="归并后的项目名称"
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
              <button
                disabled={!a || !z || a === z || !name.trim()}
                onClick={async () => {
                  const id = 'alias/' + name.trim();
                  await save('projects/aliases', {
                    aliases: {
                      ...aliases,
                      ...Object.fromEntries([a, z].filter((x) => x !== id).map((x) => [x, id])),
                    },
                  });
                  left('');
                  right('');
                  rename('');
                }}
              >
                归并
              </button>
            </div>
            {entries(aliases).map(([key, v]) => (
              <div key={key} className="result">
                <code>
                  {key} → {v}
                </code>
                <button
                  onClick={() =>
                    save('projects/aliases', {
                      aliases: Object.fromEntries(entries(aliases).filter(([k]) => k !== key)),
                    })
                  }
                >
                  移除
                </button>
              </div>
            ))}
          </>
        )}
      </fieldset>
    </>
  );
}
export default function AgentReview({ initialDate }: { initialDate: string }) {
  const scroll = useRef<HTMLElement>(null);
  const [view, nav] = useState(1),
    [category, categoryChange] = useState(0),
    [pid, setPid] = useState(''),
    [date, setDate] = useState(initialDate),
    [focus, setFocus] = useState(''),
    [sid, setSid] = useState(''),
    [modal, show] = useState(''),
    [alias, choose] = useState(''),
    [dailyView, setDailyView] = useState(initial),
    [split, mode] = useState(false),
    [ids, filter] = useState<string[]>([]),
    [rev, refresh] = useState(0),
    [busy, working] = useState(false),
    [notice, tell] = useState('');
  const scope = '?rev=' + rev + ids.map((id) => '&deviceId=' + encode(id)).join('');
  const { data: archive, error } = useLoad<Bootstrap>('bootstrap' + scope);
  const b = archive && {
    ...archive,
    devices: archive.devices.map((d) => ({
      ...d,
      color: `hsl(from ${d.color} h 96% 52%)`,
    })),
  };
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.key === '/' &&
        !modal &&
        !sid &&
        !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)
      ) {
        e.preventDefault();
        show('search');
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [modal, sid]);
  useEffect(() => {
    const t = setTimeout(() => tell(''), 6000);
    return () => clearTimeout(t);
  }, [notice]);
  if (!b)
    return (
      <main className="agent-review">
        <State error={error} />
        {error && <button onClick={() => refresh(rev + 1)}>重试</button>}
      </main>
    );
  const close = () => {
    show('');
    setSid('');
  };
  function go(i: number) {
    close();
    nav(i);
    setPid('');
    setFocus('');
    scroll.current?.scrollTo(0, 0);
  }
  function project(p: string) {
    go(0);
    setPid(p);
  }
  function day(d: string, p = '') {
    go(1);
    setDate(d);
    setFocus(p);
    if (p) setDailyView({ ...initial, filters: { projectId: [p] } });
  }
  const inspect = (s: string) => {
    show('');
    setSid(s);
  };
  function merge(k: string) {
    choose(k);
    show('manage');
  }
  async function save(path: string, body: unknown) {
    working(true);
    try {
      const data = await api<Bootstrap>(path, body);
      if (path === 'projects/aliases' || path === 'assignments') setPid('');
      tell(
        path === 'sync'
          ? '新增 ' +
              (data.syncState.sessionCount - b!.syncState.sessionCount) +
              ' 个会话 · 更新 ' +
              data.syncState.parsed +
              ' 个来源 ' +
              data.syncState.errors.join(' ')
          : '操作完成',
      );
      refresh((x) => x + 1);
    } catch (e) {
      tell(String(e));
    } finally {
      working(false);
    }
  }
  const stamp = b.syncState.generatedAt;
  const toast = notice && (
    <button className="toast" role="status" onClick={() => tell('')}>
      {notice}
    </button>
  );
  return (
    <Context.Provider
      value={{
        b,
        save,
        busy,
        scope,
        split,
        setSplit: mode,
        deviceIds: ids,
        setDevices: filter,
        inspect,
        day,
        merge,
        project,
      }}
    >
      <section className="agent-review" aria-label="AI 工作回顾" ref={scroll}>
        <header>
          <nav>
            <h1>
              <Activity />
              AI 工作回顾
            </h1>
            {['项目总览', '每日回顾', 'Agent 与模型'].map((x, i) => (
              <button key={x} aria-current={view === i ? 'page' : undefined} onClick={() => go(i)}>
                {x}
              </button>
            ))}
            <div className="spacer" />
            <button className="search" onClick={() => show('search')}>
              <Search />
              搜索会话 / 项目 / 文件 <kbd>/</kbd>
            </button>
            <button onClick={() => merge('')}>
              <Settings2 />
              设备与项目归并
            </button>
            <button
              className="primary"
              disabled={busy}
              title="同步本机和已启用的 SSH 设备，不受下方查看筛选影响"
              onClick={() => save('sync', {})}
            >
              <RefreshCw className={busy ? 'spin' : ''} />
              {busy ? '处理中…' : '增量同步'}
            </button>
          </nav>
          <nav className="scope">
            <button aria-pressed={!ids.length} onClick={() => filter([])}>
              全部设备
            </button>
            {b.devices
              .filter((d) => d.sessionCount)
              .map((d) => (
                <button
                  key={d.deviceId}
                  aria-pressed={ids.includes(d.deviceId)}
                  onClick={() => {
                    filter(
                      ids.includes(d.deviceId)
                        ? ids.filter((x) => x !== d.deviceId)
                        : [...ids, d.deviceId],
                    );
                    setPid('');
                  }}
                >
                  <Device id={d.deviceId} /> · {d.sessionCount}
                </button>
              ))}
            <div className="spacer" />
            <small title={stamp}>
              上次同步{' '}
              {stamp
                ? new Date(stamp).toLocaleString('zh-CN', {
                    timeZone: 'Asia/Shanghai',
                    hour12: false,
                  })
                : '—'}
            </small>
            <div className="tabs">
              <button aria-pressed={!split} onClick={() => mode(false)}>
                <Layers />
                融合视图
              </button>
              <button aria-pressed={split} onClick={() => mode(true)}>
                <Columns2 />
                按设备区分
              </button>
            </div>
          </nav>
        </header>
        <main>
          {!b.dailyIndex.length && !ids.length && (
            <p className="heading">
              尚无归档。点击「增量同步」读取本机及已启用设备，或在「设备与项目归并」导入可信设备包。
            </p>
          )}
          {view === 0 ? (
            pid ? (
              <Detail key={pid} id={pid} />
            ) : (
              <Projects category={category} change={categoryChange} />
            )
          ) : view === 1 ? (
            <Daily key={date + focus} date={date} view={dailyView} setView={setDailyView} />
          ) : (
            <Agents />
          )}
        </main>
        {modal || sid ? (
          <Modal close={close} wide={!!sid}>
            {sid ? (
              <Inspector key={sid} id={sid} close={close} />
            ) : modal === 'search' ? (
              <SearchBox />
            ) : (
              <Manager initial={alias} busy={busy} save={save} />
            )}
            {toast}
          </Modal>
        ) : (
          toast
        )}
      </section>
    </Context.Provider>
  );
}
