import { classify } from '../../shared/activity.js';
import {
  MIXED,
  cacheHitRate,
  midnight,
  sum,
  type ActiveBurst,
  type AgentSummary,
  type DailySnapshot,
  type InteractionEdge,
  type ProjectDetail,
  type SessionHeader,
  type Stats,
} from '../../shared/contracts.js';
import { union, type Fact, type Slice } from './facts.js';
type Row = Slice & { h: SessionHeader };
function group<T>(all: T[], key: (r: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of all) {
    const k = key(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(x);
  }
  return [...m].sort(([a], [b]) => a.localeCompare(b));
}
const unique = (a: (string | undefined)[]) =>
  [...new Set(a.filter((x): x is string => !!x))].sort();
const device = (r: Row) => r.h.deviceId,
  session = (r: Row) => r.h.sessionId,
  project = (r: Row) => r.h.projectId,
  harness = (r: Row) => r.h.harness,
  model = (r: Row) => r.model;
const sessions = (a: Row[]) =>
  group(a, session)
    .map(([, v]) => v[0].h)
    .sort((a, b) => a.startMs - b.startMs);
const total = <T>(a: T[], f: (r: T) => number) => a.reduce((n, r) => n + f(r), 0);
function stats(a: Row[]): Stats {
  const tokens = sum(a.map((r) => r.tokens)),
    g = group(a, session),
    activeAgentMs = total(g, ([, v]) => union(v)),
    wallClockUnionMs = union(a),
    ttft = a.flatMap((r) => r.ttft),
    files = a.flatMap((r) => r.files);
  return {
    tokens,
    sessionCount: g.length,
    activeAgentMs,
    wallClockUnionMs,
    parallelLeverage: activeAgentMs / (wallClockUnionMs || 1),
    turnCount: total(a, (r) => r.turns),
    toolCallCount: total(a, (r) => r.tools.length),
    linesAdded: total(files, (f) => f.added),
    linesDeleted: total(files, (f) => f.deleted),
    thinkingTokenShare: tokens.reasoning / (tokens.outputVisible + tokens.reasoning || 1),
    cacheHitRate: cacheHitRate(tokens),
    avgTtftMs: ttft.length ? total(ttft, (x) => x) / ttft.length : undefined,
  };
}
function metrics(a: Row[]) {
  const split = (key: (r: Row) => string) =>
    Object.fromEntries(group(a, key).map(([k, v]) => [k, stats(v)]));
  return {
    ...stats(a),
    byDevice: Object.fromEntries(
      group(a, device).map(([deviceId, v]) => [
        deviceId,
        { deviceId, deviceName: v[0].h.deviceName, ...stats(v) },
      ]),
    ),
    byModel: split(model),
    byHarness: split(harness),
    byRole: split((r) => r.h.role),
  };
}
function series(a: Row[]) {
  const counts = (v: Row[], key: (r: Row) => string) =>
    Object.fromEntries(
      group(v, key).map(([k, x]) => {
        const { tokens, sessionCount, activeAgentMs } = stats(x);
        return [k, { tokens: tokens.total, sessionCount, activeAgentMs }];
      }),
    );
  return group(a, (r) => r.date).map(([date, v]) => ({
    date,
    ...stats(v),
    byDevice: counts(v, device),
    byHarness: counts(v, harness),
  }));
}
function leaderboard(a: Row[], key: (r: Row) => string): AgentSummary[] {
  return group(a, key)
    .map(([agentId, v]) => ({
      agentId,
      ...metrics(v),
      dailySeries: series(v),
      byProject: Object.fromEntries(group(v, project).map(([k, x]) => [k, stats(x)])),
      topTools: group(
        v.flatMap((r) => r.tools),
        (x) => x,
      )
        .map(([name, x]) => ({ name, count: x.length }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 50),
    }))
    .sort((a, b) => b.tokens.total - a.tokens.total);
}
function pack(ends: number[], r: Row) {
  let i = ends.findIndex((t) => t <= r.startMs);
  if (i < 0) i = ends.length;
  ends[i] = r.endMs;
  return i;
}
function lane(projectId: string, a: Row[]) {
  const ends: number[] = [],
    byDevice = new Map<string, number[]>(),
    idleGaps = [];
  let end = 0;
  const bursts: ActiveBurst[] = [];
  for (const r of [...a].sort((a, b) => a.startMs - b.startMs)) {
    const { deviceId, deviceName, worktreeName, gitBranch, sessionId, title, role, harness } = r.h;
    if (!byDevice.has(deviceId)) byDevice.set(deviceId, []);
    if (end && r.startMs > end)
      idleGaps.push({
        startMs: end,
        endMs: r.startMs,
        durationMs: r.startMs - end,
      });
    end = Math.max(end, r.endMs);
    bursts.push({
      burstId: sessionId + '-' + bursts.length,
      sessionId,
      deviceId,
      deviceName,
      projectId,
      worktreeName,
      gitBranch,
      title,
      role,
      harness,
      model: r.model,
      startMs: r.startMs,
      endMs: r.endMs,
      durationMs: r.endMs - r.startMs,
      turnCount: r.turns,
      toolCallCount: r.tools.length,
      tools: unique(r.tools),
      tokensTotal: r.tokens.total,
      laneRow: pack(ends, r),
      deviceLaneRow: pack(byDevice.get(deviceId)!, r),
    });
  }
  return {
    projectId,
    projectName: a[0].h.projectName,
    deviceIds: unique(a.map(device)),
    worktrees: unique(a.map((r) => r.h.worktreeName)),
    ...metrics(a),
    bursts,
    idleGaps,
  };
}
function hourly(date: string, a: Row[]) {
  const t = midnight(date);
  return Array.from({ length: 24 }, (_, i) =>
    total(a, (r) =>
      Math.max(0, Math.min(t + (i + 1) * 3600000, r.endMs) - Math.max(t + i * 3600000, r.startMs)),
    ),
  );
}
export class ArchiveCompiler {
  rows: Row[];
  constructor(
    public facts: Fact[],
    public edges: InteractionEdge[],
  ) {
    this.rows = facts.flatMap((f) =>
      f.slices.map((s) => ({
        ...s,
        h: s.project
          ? { ...f.header, projectId: s.project.projectId, projectName: s.project.projectName }
          : f.header,
      })),
    );
    const assigned = new Map(facts.map((f) => [f.header.sessionId, f]));
    this.edges = edges.map((e) => {
      const f = assigned.get(e.toSessionId);
      if (!f?.header.projects) return e;
      const at = f.slices.find((s) => s.startMs <= e.timestampMs && s.endMs > e.timestampMs);
      return { ...e, projectId: at?.project?.projectId ?? f.header.projectId };
    });
  }
  day(date: string, generatedAt: string): DailySnapshot {
    const a = this.rows.filter((r) => r.date === date),
      projectLanes = group(a, project).map(([k, v]) => lane(k, v));
    const start = midnight(date);
    const orca = new Set(this.facts.filter((f) => f.orcaId).map((f) => f.header.sessionId));
    return {
      date,
      generatedAt,
      metrics: {
        ...metrics(a),
        projectCount: projectLanes.filter((l) => l.projectId !== MIXED).length,
        hourlyActiveMs: hourly(date, a),
        hourlyByDevice: Object.fromEntries(group(a, device).map(([k, v]) => [k, hourly(date, v)])),
      },
      sessions: sessions(a).map((h) =>
        h.sourceInfo
          ? h
          : {
              ...h,
              sourceInfo: classify(h.harness, h.originator, orca.has(h.sessionId)),
            },
      ),
      projectLanes,
      interactionEdges: this.edges.filter(
        (e) => e.timestampMs >= start && e.timestampMs < start + 86400000,
      ),
    };
  }
  projects() {
    return group(this.rows, project)
      .map(([projectId, a]): ProjectDetail => {
        const { tokens: totalTokens, ...m } = metrics(a),
          dailySeries = series(a),
          deviceIds = unique(a.map(device)),
          h = a[0].h;
        const topFiles = group(
          a.flatMap((r) => r.files.map((f) => ({ ...f, deviceId: r.h.deviceId }))),
          (f) => f.path,
        )
          .map(([path, v]) => ({
            path,
            writeCount: v.length,
            linesAdded: total(v, (f) => f.added),
            linesDeleted: total(v, (f) => f.deleted),
            deviceIds: unique(v.map((f) => f.deviceId)),
            lastTouchedAt: new Date(Math.max(...v.map((f) => f.timestampMs))).toISOString(),
          }))
          .sort((a, b) => b.writeCount - a.writeCount)
          .slice(0, 50);
        return {
          ...m,
          totalTokens,
          projectId,
          category: projectId === MIXED ? 'general' : 'repo',
          sessionDates: Object.fromEntries(
            group(a, session).map(([k, v]) => [k, unique(v.map((r) => r.date))]),
          ),
          breakdown: group(a, device).flatMap(([deviceId, d]) =>
            group(d, harness).flatMap(([harness, v]) =>
              group(v, model).map(([model, x]) => ({
                deviceId,
                harness,
                model,
                ...stats(x),
              })),
            ),
          ),
          displayName: h.projectName,
          canonicalRepoKey:
            a[0].project?.canonical ||
            this.facts.find((f) => f.header === h)!.canonical ||
            this.facts.find((f) => f.header === h)!.repo,
          isCrossDevice: deviceIds.length > 1,
          deviceIds,
          deviceLocations: group(a, device).map(([deviceId, v]) => ({
            deviceId,
            deviceName: v[0].h.deviceName,
            paths: unique(v.map((r) => r.h.cwd)),
            branches: unique(v.map((r) => r.h.gitBranch)),
            worktrees: unique(v.map((r) => r.h.worktreeName)),
          })),
          dailySeries,
          activeDays: dailySeries.length,
          firstActiveDate: dailySeries[0].date,
          lastActiveDate: dailySeries.at(-1)!.date,
          sessions: group(a, session)
            .map(([, rows]) => {
              const h = rows[0].h;
              if (!h.projects) return h;
              const { tokens, activeAgentMs, turnCount, toolCallCount } = stats(rows);
              return {
                ...h,
                tokens,
                activeDurationMs: activeAgentMs,
                turnCount,
                toolCallCount,
                startMs: Math.min(...rows.map((r) => r.startMs)),
              };
            })
            .sort((a, b) => a.startMs - b.startMs),
          topFiles,
          interactionEdges: this.edges.filter((e) => e.projectId === projectId),
        };
      })
      .sort((a, b) => b.totalTokens.total - a.totalTokens.total);
  }
  agents() {
    const harnesses = leaderboard(this.rows, harness),
      models = leaderboard(this.rows, model);
    return {
      index: { harnesses, models },
      details: [...harnesses, ...models].map((x) => {
        const isHarness = harnesses.includes(x),
          v = this.rows.filter((r) => (isHarness ? harness : model)(r) === x.agentId);
        return {
          ...x,
          sessions: sessions(v),
          models: isHarness ? leaderboard(v, model) : [],
        };
      }),
    };
  }
}
