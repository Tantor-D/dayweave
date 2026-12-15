export interface TokenBuckets {
  inputUncached: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  outputVisible: number;
  total: number;
}
export function tokens(
  inputUncached = 0,
  cacheRead = 0,
  cacheWrite = 0,
  reasoning = 0,
  outputVisible = 0,
): TokenBuckets {
  return {
    inputUncached,
    cacheRead,
    cacheWrite,
    reasoning,
    outputVisible,
    total: inputUncached + cacheRead + cacheWrite + reasoning + outputVisible,
  };
}
export function sum(all: TokenBuckets[]) {
  const t = tokens();
  for (const a of all) for (const k of Object.keys(t) as (keyof TokenBuckets)[]) t[k] += a[k];
  return t;
}
export const cacheHitRate = (t: TokenBuckets) =>
  t.cacheRead / (t.inputUncached + t.cacheRead + t.cacheWrite || 1);
export const dateOf = (ms: number) => new Date(ms + 28800000).toISOString().slice(0, 10);
export const midnight = (date: string) => Date.parse(date + 'T00:00:00+08:00');
export type Role = 'coordinator' | 'standalone' | 'reviewer' | 'coder';
export type Harness =
  | 'orca'
  | 'codex-cli'
  | 'codex-desktop'
  | 'claude'
  | 'tclaude'
  | 'deepseek-harness'
  | 'antigravity-ide'
  | 'antigravity-cli'
  | 'workbuddy'
  | 'codebuddy';
export interface DeviceRecord {
  deviceId: string;
  displayName: string;
  kind: 'local' | 'ssh' | 'bundle';
  hostAlias?: string;
  enabled: boolean;
  color: string;
  customRoots?: string[];
  status: 'online' | 'offline' | 'unconfigured' | 'syncing' | 'error';
  lastSyncAt?: string;
  lastSyncDurationMs?: number;
  lastError?: string;
  sessionCount: number;
  totalTokens: number;
  activeAgentMs: number;
}
export interface FileChange {
  path: string;
  op: string;
  added: number;
  deleted: number;
  timestampMs: number;
}
export const MIXED = 'mixed';
export interface ProjectRef {
  projectId: string;
  projectName: string;
  canonical: string;
}
export interface Assignments {
  bots: Record<string, string>;
  sessions: Record<string, string>;
}
export interface SessionHeader {
  bot?: string;
  originalBot?: string;
  projects?: ProjectRef[];
  sessionId: string;
  deviceId: string;
  deviceName: string;
  harness: Harness;
  originator: string;
  sourceInfo?: {
    host: string;
    entry: string;
    family: string;
    evidence: string;
  };
  role: Role;
  projectId: string;
  projectName: string;
  cwd: string;
  worktreeName?: string;
  gitBranch?: string;
  title: string;
  models: string[];
  startMs: number;
  endMs: number;
  wallDurationMs: number;
  activeDurationMs: number;
  turnCount: number;
  modelCallCount: number;
  toolCallCount: number;
  subcallCount: number;
  tokens: TokenBuckets;
  parentSessionId?: string;
  childSessionIds: string[];
  fileChanges: FileChange[];
  primaryDate: string;
}
export interface Span {
  spanId: string;
  stepIndex: number;
  track: 'input' | 'model' | 'tool';
  kind:
    | 'system_prompt'
    | 'user_prompt'
    | 'handoff_brief'
    | 'context_fill'
    | 'tool_return'
    | 'llm_call'
    | 'tool_exec'
    | 'subagent_spawn';
  startMs: number;
  endMs: number;
  durationMs: number;
  thinkingMs?: number;
  outputMs?: number;
  thinkingRatio?: number;
  ttftMs?: number;
  model?: string;
  toolName?: string;
  childSessionId?: string;
  childSessionDate?: string;
  status: 'ok' | 'error' | 'running';
  tokens?: TokenBuckets;
  label: string;
  blockId: string;
}
export interface Block {
  blockId: string;
  kind:
    'system' | 'user' | 'handoff' | 'thinking' | 'assistant' | 'tool_call' | 'tool_result' | 'diff';
  timestampMs: number;
  title: string;
  text: string;
  truncated?: boolean;
  fullByteLength?: number;
  blobKey?: string;
  toolName?: string;
  toolArgsJson?: string;
  exitCode?: number;
  diffStats?: FileChange[];
  childSessionLink?: { sessionId: string; primaryDate: string };
}
export interface SessionTurn {
  turnId: string;
  turnIndex: number;
  date: string;
  triggerKind: 'user' | 'dispatch_brief' | 'subagent' | 'system';
  startMs: number;
  endMs: number;
  durationMs: number;
  tokens: TokenBuckets;
  spans: Span[];
  blocks: Block[];
}
export interface SelfContainedSessionDetail {
  header: SessionHeader;
  turns: SessionTurn[];
}
export interface ActiveBurst extends Pick<
  SessionHeader,
  | 'sessionId'
  | 'projectId'
  | 'deviceId'
  | 'deviceName'
  | 'harness'
  | 'role'
  | 'worktreeName'
  | 'gitBranch'
  | 'title'
  | 'startMs'
  | 'endMs'
  | 'turnCount'
  | 'toolCallCount'
> {
  burstId: string;
  tools?: string[];
  model: string;
  durationMs: number;
  tokensTotal: number;
  laneRow: number;
  deviceLaneRow: number;
}
export interface IdleGap {
  startMs: number;
  endMs: number;
  durationMs: number;
}
export interface InteractionEdge {
  edgeId: string;
  kind: 'explicit_dispatch' | 'implicit_handoff';
  fromSessionId: string;
  toSessionId: string;
  fromDeviceId: string;
  toDeviceId: string;
  crossDevice: boolean;
  projectId: string;
  timestampMs: number;
  dispatchId?: string;
  taskTitle?: string;
  briefPreview?: string;
  verdictPreview?: string;
  sharedFiles?: string[];
  confidence: number;
}
export interface Stats {
  tokens: TokenBuckets;
  activeAgentMs: number;
  wallClockUnionMs: number;
  parallelLeverage: number;
  sessionCount: number;
  turnCount: number;
  toolCallCount: number;
  linesAdded: number;
  linesDeleted: number;
  avgTtftMs?: number;
  thinkingTokenShare: number;
  cacheHitRate: number;
}
export type ByDevice = Record<string, Stats & { deviceId: string; deviceName: string }>;
export interface Metrics extends Stats {
  byDevice: ByDevice;
  byHarness: Record<string, Stats>;
  byModel: Record<string, Stats>;
  byRole: Record<string, Stats>;
}
export interface DailySeries extends Stats {
  date: string;
  byDevice: Record<string, Counts>;
  byHarness: Record<string, Counts>;
}
interface Counts {
  tokens: number;
  activeAgentMs: number;
  sessionCount: number;
}
export interface ProjectSummary extends Omit<Metrics, 'tokens'> {
  category: 'repo' | 'general';
  totalTokens: TokenBuckets;
  projectId: string;
  displayName: string;
  canonicalRepoKey: string;
  isCrossDevice: boolean;
  deviceIds: string[];
  deviceLocations: {
    deviceId: string;
    deviceName: string;
    paths: string[];
    worktrees: string[];
    branches: string[];
  }[];
  activeDays: number;
  firstActiveDate: string;
  lastActiveDate: string;
}
export interface ProjectDetail extends ProjectSummary {
  dailySeries: DailySeries[];
  breakdown: (Stats & { deviceId: string; harness: string; model: string })[];
  sessionDates: Record<string, string[]>;
  topFiles: {
    path: string;
    writeCount: number;
    linesAdded: number;
    linesDeleted: number;
    deviceIds: string[];
    lastTouchedAt: string;
  }[];
  sessions: SessionHeader[];
  interactionEdges: InteractionEdge[];
}
export interface AgentSummary extends Metrics {
  agentId: string;
  byProject: Record<string, Stats>;
  topTools: { name: string; count: number }[];
  dailySeries: DailySeries[];
}
export interface AgentDetail extends AgentSummary {
  sessions: SessionHeader[];
  models: AgentSummary[];
}
export interface ProjectLane extends Metrics {
  projectId: string;
  projectName: string;
  deviceIds: string[];
  worktrees: string[];
  bursts: ActiveBurst[];
  idleGaps: IdleGap[];
}
export interface DailyIndexEntry extends Metrics {
  projectCount: number;
  hourlyActiveMs: number[];
  hourlyByDevice: Record<string, number[]>;
}
export interface DailySnapshot {
  date: string;
  generatedAt: string;
  metrics: DailyIndexEntry;
  projectLanes: ProjectLane[];
  sessions: SessionHeader[];
  interactionEdges: InteractionEdge[];
}
export type ProjectAliases = Record<string, string>;
export interface SyncState {
  generatedAt: string;
  parsed: number;
  skipped: number;
  rawBytes: number;
  errors: string[];
  sessionCount: number;
}
export interface Bootstrap {
  assignments: Assignments;
  dailyIndex: { date: string; metrics: DailyIndexEntry }[];
  projectsIndex: ProjectSummary[];
  agentsIndex: { harnesses: AgentSummary[]; models: AgentSummary[] };
  devices: DeviceRecord[];
  projectAliases: ProjectAliases;
  syncState: SyncState;
}
