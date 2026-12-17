import { useState } from 'react';
import {
  facets,
  values,
  type Activity,
  type Filters,
  type Facet,
  type Group,
} from '../shared/activity.js';
import { useApp } from './ui.js';
export type View = {
  filters: Filters;
  group: Group;
  detail: boolean;
  minutes: number;
};
export const WORK_SPANS = -2;
export const initial: View = {
  filters: {},
  group: 'projectId',
  detail: false,
  minutes: WORK_SPANS,
};
export const groups: Record<Group, string> = {
  all: '合并一条',
  projectId: '按项目',
  deviceId: '按设备',
  host: '按宿主工具',
  entry: '按入口',
  family: '按 Agent 系列',
};
type Preset = { name: string; view: View; devices: string[] };
const key = 'agent-flow.daily.presets.v1';
function readPresets(): Preset[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(saved)
      ? saved.filter(
          (p) =>
            p?.view?.filters &&
            Object.hasOwn(groups, p.view.group) &&
            Array.isArray(p.devices) &&
            Object.values(p.view.filters).every(Array.isArray),
        )
      : [];
  } catch {
    return [];
  }
}
export function Controls({
  rows,
  view,
  change,
  names,
}: {
  rows: Activity[];
  view: View;
  change: (v: View) => void;
  names: Map<string, string>;
}) {
  const { deviceIds, setDevices } = useApp();
  const [panel, setPanel] = useState<Facet | 'saved'>(),
    [presets, save] = useState(readPresets),
    [name, rename] = useState(''),
    [error, tell] = useState('');
  const { filters } = view;
  const toggle = (k: Facet, v: string) => {
    const prev = filters[k] || [];
    change({
      ...view,
      filters: {
        ...filters,
        [k]: prev.includes(v) ? prev.filter((x) => x !== v) : [...prev, v],
      },
    });
  };
  function persist(next: Preset[]) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      save(next);
      rename('');
      tell('');
    } catch {
      tell('浏览器无法保存预设');
    }
  }
  const label = (k: Facet, x: string) => (k === 'projectId' ? names.get(x) || x : x);
  const options =
    panel && panel !== 'saved'
      ? [...new Set([...rows.flatMap((r) => values(r, panel)), ...(filters[panel] || [])])].sort()
      : [];
  const keys = Object.keys(facets) as Facet[];
  return (
    <div
      className="af-controls"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setPanel(undefined);
      }}
    >
      <div className="af-flex">
        {keys.map((k, i) => (
          <button
            className={i > 3 ? 'af-secondary' : ''}
            key={k}
            aria-expanded={panel === k}
            aria-pressed={!!filters[k]?.length || panel === k}
            onClick={() => setPanel(panel === k ? undefined : k)}
          >
            {facets[k]} {filters[k]?.length || ''} ▾
          </button>
        ))}
        <div className="spacer" />
        <button onClick={() => setPanel(panel === 'saved' ? undefined : 'saved')}>
          筛选预设 ▾
        </button>
        <button
          className="link"
          onClick={() => {
            change({ ...view, filters: {} });
            if (deviceIds.length) setDevices([]);
            setPanel(undefined);
          }}
        >
          清空筛选
        </button>
      </div>
      {panel && (
        <div className="af-panel af-flex">
          {panel === 'saved' ? (
            <>
              <form
                className="af-flex"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (name.trim())
                    persist([...presets, { name: name.trim(), view, devices: deviceIds }]);
                }}
              >
                <input
                  aria-label="预设名称"
                  placeholder="预设名称"
                  maxLength={36}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
                <button disabled={!name.trim() || presets.some((p) => p.name === name.trim())}>
                  保存当前视图
                </button>
              </form>
              {presets.map((p, i) => (
                <span key={p.name}>
                  <button
                    onClick={() => {
                      change(p.view);
                      setDevices(p.devices);
                      setPanel(undefined);
                    }}
                  >
                    {p.name}
                  </button>
                  <button
                    aria-label={'删除 ' + p.name}
                    onClick={() => persist(presets.filter((_, j) => i !== j))}
                  >
                    ×
                  </button>
                </span>
              ))}
              <small>{error || '保存在此浏览器，包含设备、分行及筛选条件'}</small>
            </>
          ) : (
            <>
              {options.map((v) => (
                <label key={v}>
                  <input
                    type="checkbox"
                    checked={!!filters[panel]?.includes(v)}
                    onChange={() => toggle(panel, v)}
                  />
                  {label(panel, v)}
                </label>
              ))}
              {panel === 'tools' && <small>显示包含该动作的完整活动段</small>}
              {panel === 'entry' && <small>入口按归档来源推断，无法识别时归入未知</small>}
            </>
          )}
          <button className="link" onClick={() => setPanel(undefined)}>
            收起
          </button>
        </div>
      )}
      <div className="af-flex">
        {keys.flatMap(
          (k) =>
            filters[k]?.map((v) => (
              <button key={k + v} aria-pressed onClick={() => toggle(k, v)}>
                {facets[k]} · {label(k, v)} ×
              </button>
            )) || [],
        )}
      </div>
    </div>
  );
}
