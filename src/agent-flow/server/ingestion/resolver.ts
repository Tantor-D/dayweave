import { basename } from 'node:path';
import { id } from './security.js';
import type { GitInfo } from './transport.js';
import type { Fact } from '../compiler/facts.js';
import type { InteractionEdge, ProjectAliases, SessionHeader } from '../../shared/contracts.js';
import type { Link } from './metadata.js';
export function fingerprint(remote: string) {
  return remote
    .trim()
    .replace(/^[\w+.-]+:\/\//, '')
    .replace(/^[^/]*@/, '')
    .replace(/^([^/:]+):(?=[^\d/])/, '$1/')
    .split(/[?#]/)[0]
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/^[^/]+/, (x) => x.toLowerCase());
}
export function unbound(path: string) {
  return /^(?:unknown(?:\/.*)?|\[\]|~|\$HOME|\/(?:Users|home)\/[^/]+|\/root|.*\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})?\/?$/i.test(
    path,
  );
}
export function recoverWorkspace(turns: import('../../shared/contracts.js').SessionTurn[]) {
  const text = turns
    .slice(0, 6)
    .flatMap((t) => t.blocks.slice(0, 40))
    .filter((b) => ['system', 'user', 'tool_call'].includes(b.kind))
    .map((b) => (b.toolArgsJson || b.text).slice(0, 32000))
    .join('\n');
  return (
    text.match(/Active Workspaces:\s*[-*\d.)\s"`[]*(?:file:\/\/)?((?:~)?\/[\w./@+-]+)/i)?.[1] ||
    text.match(
      /(?:(?:\/Users\/[^/\s]+\/shengwei|\/apdcephfs[\w./-]*?)\/projects|(?:~|\/(?:Users|home)\/[^/\s]+)\/\.orca\/bots)\/[\w.@+-]+/,
    )?.[0] ||
    text.match(/\/apdcephfs[\w./-]+/)?.[0]?.replace(/\/[^/]+\.\w+$/, '')
  );
}
export class ProjectResolver {
  constructor(
    private paths: Map<string, string>,
    private cache: Record<string, GitInfo>,
    private names = new Map<string, string>(),
  ) {}
  path(h: SessionHeader) {
    const m = h.cwd.match(/^(.*\/orca\/workspaces\/([^/]+))\/([^/]+)/);
    if (m) {
      h.worktreeName = m[3];
      return this.paths.get(h.cwd) || this.paths.get(m[2]) || m[1];
    }
    return this.paths.get(h.cwd) || h.cwd;
  }
  resolve(f: Fact, aliases: ProjectAliases) {
    const h = f.header,
      path = f.root || this.path(h),
      git = this.cache[h.deviceId + '|' + path];
    f.root = git?.root || path;
    if (git?.root && git.root !== h.cwd && !h.worktreeName) h.worktreeName = basename(h.cwd);
    h.gitBranch ||= git?.branch;
    const scratch =
      /^(?:\/(?:private\/)?tmp|\/private\/var\/folders)(?:\/|$)|\/(?:chat-scratch|acp-tool-free)(?:\/|$)/.test(
        h.cwd,
      );
    const bucket = scratch ? 'ephemeral-scratch' : unbound(h.cwd) ? 'unassigned-workspace' : '';
    const bot = h.cwd.match(/\/\.orca\/bots\/([^/]+)/)?.[1];
    const key =
      bucket ||
      (bot ? 'bot:' + bot : '') ||
      f.repo ||
      fingerprint(git?.remote || '') ||
      h.deviceId + ':' + f.root;
    f.repo = key;
    let canonical = aliases[h.deviceId + ':' + h.cwd] || key;
    const seen = new Set<string>();
    while (Object.hasOwn(aliases, canonical) && !seen.has(canonical)) {
      seen.add(canonical);
      canonical = aliases[canonical];
    }
    f.canonical = canonical;
    h.projectId = ['ephemeral-scratch', 'unassigned-workspace'].includes(canonical)
      ? canonical
      : id(canonical);
    h.projectName =
      canonical === 'ephemeral-scratch'
        ? '临时沙盒会话 (/tmp)'
        : canonical === 'unassigned-workspace'
          ? '全局未绑定会话'
          : canonical.startsWith('bot:')
            ? 'Bot · ' + canonical.slice(4)
            : (canonical === key && h.deviceId === 'local' && this.names.get(f.root)) ||
              basename(canonical === key ? f.root : canonical) ||
              canonical;
  }
}
export function graph(facts: Fact[], links: Link[]) {
  const edges: InteractionEdge[] = [],
    native = new Map(facts.map((f) => [f.header.deviceId + '|' + f.native, f.header])),
    orca = new Map(facts.filter((f) => f.orcaId).map((f) => [f.orcaId, f.header]));
  const explicit = new Set<string>();
  function connect(
    a: SessionHeader | undefined,
    b: SessionHeader | undefined,
    l?: Link,
    file?: string,
    time?: number,
  ) {
    if (!a || !b || a === b) return;
    const pair = a.sessionId + '-' + b.sessionId;
    if (!file) {
      if (explicit.has(pair)) return;
      explicit.add(pair);
      if (!a.childSessionIds.includes(b.sessionId)) a.childSessionIds.push(b.sessionId);
      a.subcallCount = a.childSessionIds.length;
      b.parentSessionId = a.sessionId;
      if (a.role === 'standalone') a.role = 'coordinator';
      if (b.role === 'standalone') b.role = 'coder';
    }
    edges.push({
      edgeId: id(pair, String(time || l?.dispatchId || ''), file || ''),
      kind: file ? 'implicit_handoff' : 'explicit_dispatch',
      fromSessionId: a.sessionId,
      toSessionId: b.sessionId,
      fromDeviceId: a.deviceId,
      toDeviceId: b.deviceId,
      crossDevice: a.deviceId !== b.deviceId,
      projectId: b.projectId,
      timestampMs: time || l?.timestampMs || b.startMs,
      dispatchId: l?.dispatchId,
      taskTitle: l?.taskTitle,
      briefPreview: l?.briefPreview,
      verdictPreview: l?.verdictPreview,
      sharedFiles: file ? [file] : undefined,
      confidence: file ? 0.7 : 1,
    });
  }
  for (const l of links) connect(orca.get(l.from), orca.get(l.to), l);
  for (const f of facts)
    if (f.parent) connect(native.get(f.header.deviceId + '|' + f.parent), f.header);
  const last = new Map<string, { h: SessionHeader; t: number }>();
  for (const { h, f } of facts
    .flatMap((x) => [...x.reads, ...x.header.fileChanges].map((f) => ({ h: x.header, f })))
    .sort((a, b) => a.f.timestampMs - b.f.timestampMs)) {
    const key = h.projectId + '|' + f.path,
      prev = last.get(key);
    if (prev && f.timestampMs - prev.t <= 1800000)
      connect(prev.h, h, undefined, f.path, f.timestampMs);
    if (f.op !== 'read') last.set(key, { h, t: f.timestampMs });
  }
  return edges.sort((a, b) => a.timestampMs - b.timestampMs);
}
