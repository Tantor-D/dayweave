import { dateOf, midnight, MIXED } from './contracts.js';
import type { Harness, SessionHeader, DailySnapshot, ActiveBurst } from './contracts.js';

const sources: Record<Harness, [string, string, string]> = {
  'codex-cli': ['Codex CLI', 'CLI', 'Codex'],
  'codex-desktop': ['Codex Desktop', '聊天', 'Codex'],
  orca: ['Orca', '未知', 'Codex'],
  claude: ['Claude Code', 'CLI', 'Claude'],
  tclaude: ['TClaude', 'CLI', 'Claude'],
  'antigravity-cli': ['Antigravity CLI', 'CLI', 'Antigravity'],
  'antigravity-ide': ['Antigravity IDE', '聊天', 'Antigravity'],
  'deepseek-harness': ['DeepSeek Harness', 'CLI', 'DeepSeek'],
  workbuddy: ['WorkBuddy', '未知', 'WorkBuddy'],
  codebuddy: ['CodeBuddy', '未知', 'CodeBuddy'],
};
export function classify(h: Harness, origin: string, orca = false) {
  const [app, entry, family] = sources[h] ?? ['未知', '未知', '未知'];
  const hosted = orca || h === 'orca' || /orca/i.test(origin);
  const desktop = /desktop/i.test(origin);
  return {
    host: hosted ? 'Orca' : app,
    entry: hosted ? '未知' : desktop ? '聊天' : entry,
    family,
    evidence: orca ? 'orcaId' : hosted || desktop ? 'originator' : 'harness',
  };
}

export const facets = {
  projectId: '项目',
  bot: 'Bot',
  host: '宿主工具',
  entry: '入口',
  family: 'Agent 系列',
  model: '模型',
  role: '角色',
  gitBranch: '分支',
  tools: '动作工具',
};
export type Facet = keyof typeof facets;
export type Filters = Partial<Record<Facet, string[]>>;
export type Group = 'all' | 'deviceId' | 'projectId' | 'host' | 'entry' | 'family';
export type Activity = ActiveBurst & {
  header: SessionHeader;
  bot: string;
  host: string;
  entry: string;
  family: string;
};
export type WindowMs = [number, number];
// Anchor the ruler to the local clock, independently of selection and aggregation.
export function timelineTicks([lo, hi]: WindowMs, fit: boolean) {
  const start = midnight(dateOf(lo));
  const minutes = [15, 30, 60, 120].find((m) => hi - lo <= 10 * m * 60000) ?? 180;
  const step = (fit ? minutes : Math.min(minutes, 60)) * 60000;
  const ticks: number[] = [];
  for (let t = start + Math.ceil((lo - start) / step) * step; t <= hi; t += step) ticks.push(t);
  return ticks;
}
export function timelineScale([lo, hi]: WindowMs, fit: boolean, rows: Activity[]) {
  const hour = 3600000;
  const start = midnight(dateOf(lo));
  const nine = start + 9 * hour;
  const compressed =
    fit && lo < nine && hi > nine && summarize(clip(rows, [start, nine])).coverage < hour;
  const split = compressed ? nine : lo;
  const early = (split - lo) / 9;
  const width = early + (hi - split);
  const fraction = (t: number) => (t < split ? (t - lo) / 9 : early + (t - split)) / width;
  const timeAt = (ratio: number) => {
    const offset = ratio * width;
    return Math.round(offset < early ? lo + offset * 9 : split + (offset - early));
  };
  const ticks = timelineTicks([split, hi], fit);
  if (compressed && ticks[0] !== split) ticks.unshift(split);
  return { fraction, timeAt, ticks, compressed };
}

export function activities(day: DailySnapshot): Activity[] {
  const sessions = new Map(day.sessions.map((h) => [h.sessionId, h]));
  return day.projectLanes
    .flatMap((l) =>
      l.bursts.map((b) => {
        const header = sessions.get(b.sessionId)!;
        return {
          ...b,
          bot: header.bot || '非 Bot',
          header:
            header.projectId === l.projectId
              ? header
              : { ...header, projectId: l.projectId, projectName: l.projectName },
          ...(header.sourceInfo ?? classify(header.harness, header.originator)),
        };
      }),
    )
    .sort((a, b) => a.startMs - b.startMs);
}
export function values(r: Activity, key: Facet) {
  if (key === 'tools') return r.tools?.length ? r.tools : [r.tools ? '无动作' : '未知'];
  return [r[key] || '未知'];
}
export function matches(r: Activity, filters: Filters) {
  return (Object.keys(facets) as Facet[]).every(
    (k) => !filters[k]?.length || values(r, k).some((v) => filters[k]!.includes(v)),
  );
}
export function clip(rows: Activity[], [lo, hi]: WindowMs) {
  return rows
    .filter((r) => r.startMs < hi && (r.endMs > lo || r.startMs >= lo))
    .map((r) => {
      const startMs = Math.max(lo, r.startMs),
        endMs = Math.min(hi, r.endMs);
      return { ...r, startMs, endMs, durationMs: endMs - startMs };
    });
}
export function grouped<T>(rows: T[], key: (r: T) => string) {
  const result = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (!result.has(k)) result.set(k, []);
    result.get(k)!.push(r);
  }
  return result;
}
export type Segment = { startMs: number; endMs: number; ids: string[] };
// Simultaneous sessions of one project count once. Point events have no duration.
export function segments(rows: Pick<Activity, 'projectId' | 'startMs' | 'endMs'>[]) {
  const events = rows
    .flatMap((r) => [
      { at: r.startMs, id: r.projectId, delta: 1 },
      { at: r.endMs, id: r.projectId, delta: -1 },
    ])
    .sort((a, b) => a.at - b.at);
  const active = new Map<string, number>(),
    out: Segment[] = [];
  let start = events[0]?.at;
  for (const { at, id, delta } of events) {
    if (at > start && active.size) {
      const ids = [...active.keys()].sort(),
        last = out.at(-1);
      if (
        last &&
        last.endMs === start &&
        last.ids.length === ids.length &&
        ids.every((v, i) => last.ids[i] === v)
      )
        last.endMs = at;
      else out.push({ startMs: start, endMs: at, ids });
    }
    const n = (active.get(id) ?? 0) + delta;
    if (n) active.set(id, n);
    else active.delete(id);
    start = at;
  }
  return out;
}
export function summarize(rows: Pick<Activity, 'projectId' | 'startMs' | 'endMs'>[]) {
  let coverage = 0,
    parallel = 0,
    total = 0;
  const projects = new Map<string, number>();
  for (const r of rows) projects.set(r.projectId, 0);
  for (const s of segments(rows)) {
    const ms = s.endMs - s.startMs;
    coverage += ms;
    if (s.ids.filter((id) => id !== MIXED).length > 1) parallel += ms;
    for (const id of s.ids) {
      projects.set(id, projects.get(id)! + ms);
      total += ms;
    }
  }
  return {
    coverage,
    parallel,
    total,
    projects: [...projects].sort((a, b) => b[1] - a[1]),
  };
}

// A bucket is only a presentation unit. Metrics always use the clipped source intervals.
export function buckets(rows: Activity[], [lo, hi]: WindowMs, step: number) {
  const result: (Segment & { coverage: number })[] = [];
  if (step <= 0 || !Number.isFinite(step)) return result;
  for (let a = Math.floor(lo / step) * step; a < hi; a += step) {
    const startMs = Math.max(a, lo),
      endMs = Math.min(hi, a + step);
    const { projects, coverage } = summarize(clip(rows, [startMs, endMs]));
    if (projects.length)
      result.push({
        startMs,
        endMs,
        ids: projects.map(([id]) => id),
        coverage,
      });
  }
  return result;
}

export function shortProjects(dayRows: Activity[]) {
  const ids = summarize(dayRows)
    .projects.filter(([id, ms]) => id !== MIXED && ms < 10 * 60000)
    .map(([id]) => id);
  return new Set(ids.length > 1 ? ids : []);
}

// Connect nearby activity for display only. Keep each project's original rows for selection.
export function workSpans(rows: Activity[]) {
  const spans = [...grouped(rows, (r) => r.projectId)]
    .flatMap(([id, items]) => {
      const result: (Segment & { sources: Activity[]; track: number })[] = [];
      for (const r of items.sort((a, b) => a.startMs - b.startMs)) {
        const last = result.at(-1);
        if (last && r.startMs - last.endMs <= 5 * 60000) {
          last.endMs = Math.max(last.endMs, r.endMs);
          last.sources.push(r);
        } else {
          result.push({ startMs: r.startMs, endMs: r.endMs, ids: [id], sources: [r], track: 0 });
        }
      }
      return result;
    })
    .sort((a, b) => a.startMs - b.startMs);
  const ends: number[] = [];
  for (const span of spans) {
    const free = ends.findIndex((end) => end < span.startMs);
    span.track = free < 0 ? ends.length : free;
    ends[span.track] = span.endMs;
  }
  return spans;
}
