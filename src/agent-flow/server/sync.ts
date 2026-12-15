import { modelTiming, sessionTitle } from './ingestion/presentation.js';
import { homedir, hostname } from 'node:os';
import {
  dateOf,
  type DeviceRecord,
  type SyncState,
  type InteractionEdge,
} from '../shared/contracts.js';
import { FileArchiveStore, agentFile, metaFile } from './store/index.js';
import { attribute, projected, type Projections } from './compiler/attribution.js';
import { ArchiveCompiler } from './compiler/index.js';
import { distill, union, type Fact } from './compiler/facts.js';
import { metadata, type Link } from './ingestion/metadata.js';
import {
  SshHostTransport,
  LocalHostTransport,
  type GitInfo,
  type HostTransport,
} from './ingestion/transport.js';
import {
  recoverWorkspace,
  unbound,
  graph,
  ProjectResolver,
  fingerprint,
} from './ingestion/resolver.js';
import { parse } from './ingestion/adapters.js';
import { id, redact, clean } from './ingestion/security.js';
export function palette(devices: DeviceRecord[]) {
  const colors = ['#0D9488', '#D97706', '#7C3AED', '#E11D48', '#0284C7'];
  let i = 0;
  for (const d of [...devices].sort((a, b) => a.deviceId.localeCompare(b.deviceId)))
    d.color = d.deviceId === 'local' ? '#2563EB' : colors[i++ % colors.length];
}
export function device(deviceId: string, displayName: string): DeviceRecord {
  const kind = deviceId === 'local' ? 'local' : deviceId.startsWith('ssh:') ? 'ssh' : 'bundle';
  return {
    deviceId,
    displayName,
    kind,
    hostAlias: kind === 'ssh' ? deviceId.slice(4) : undefined,
    enabled: kind === 'local',
    status: 'unconfigured',
    color: deviceId === 'local' ? '#2563EB' : '#0D9488',
    sessionCount: 0,
    totalTokens: 0,
    activeAgentMs: 0,
  };
}
type Cursor = { size: number; mtimeMs: number; sessionId?: string };
export class Sync {
  constructor(
    public store: FileArchiveStore,
    public home = homedir(),
    public transports: Record<string, HostTransport> = {},
  ) {}
  async run(opts: { deviceIds?: string[]; force?: boolean } = {}) {
    const store = this.store,
      meta = metadata(this.home),
      devices = store.devices();
    if (!devices.some((d) => d.deviceId === 'local'))
      devices.unshift(device('local', '本机 Mac (' + hostname() + ')'));
    for (const h of meta.hosts)
      if (!devices.some((d) => d.hostAlias === h)) devices.push(device('ssh:' + h, h + ' (SSH)'));
    store.write('state/names.json', Object.fromEntries(meta.names));
    const cursors = store.read<Record<string, Cursor>>('state/ingested-sources.json', {}),
      cache = store.read<Record<string, GitInfo>>('state/git.json', {}),
      changed = new Set<string>(),
      dirty = new Set<string>();
    const facts = new Map(store.facts().map((f) => [f.header.sessionId, f])),
      aliases = store.bootstrap().projectAliases;
    const stats: SyncState = {
      generatedAt: new Date().toISOString(),
      parsed: 0,
      skipped: 0,
      rawBytes: 0,
      errors: [],
      sessionCount: 0,
    };
    const links = new Map(store.read<Link[]>('state/links.json', []).map((l) => [l.dispatchId, l]));
    for (const l of meta.links) links.set(l.dispatchId, l);
    await Promise.all(
      devices.map(async (d) => {
        const key = d.deviceId,
          local = d.kind === 'local';
        if (
          d.kind === 'bundle' ||
          (opts.deviceIds && !opts.deviceIds.includes(key)) ||
          (!d.enabled && !opts.deviceIds)
        )
          return;
        const start = Date.now(),
          ssh = new SshHostTransport(d),
          stage = store.stage(),
          updates: Record<string, Cursor> = {};
        const transport =
          this.transports[key] || (local ? new LocalHostTransport(this.home, d.customRoots) : ssh);
        try {
          if (transport === ssh && !d.enabled) {
            await ssh.probe();
            d.enabled = true;
          }
          const list = await transport.list();
          const pending = list.filter((f) => {
            stats.rawBytes += f.size;
            const prev = cursors[id(key, f.path)];
            if (
              !prev ||
              prev.mtimeMs !== f.mtimeMs ||
              prev.size !== f.size ||
              (prev.sessionId && !facts.has(prev.sessionId))
            )
              return true;
            stats.skipped++;
            return false;
          });
          const pathsByName = new Map<string, string>();
          for (const f of facts.values())
            if (f.header.deviceId === key && !f.header.worktreeName)
              pathsByName.set(f.root.split('/').at(-1)!, f.root);
          const fresh = new Map<string, Fact>();
          for await (const [f, stream] of transport.streams(pending)) {
            try {
              const parsed = await parse(f, stream, d, meta);
              const cursor: Cursor = { size: f.size, mtimeMs: f.mtimeMs };
              stats.parsed++;
              if (parsed) {
                const { detail, blobs, native, parent, reads, orcaId } = parsed,
                  h = detail.header;
                cursor.sessionId = h.sessionId;
                if (f.format === 'agy') {
                  const match = [...facts.values(), ...fresh.values()].find(
                    (x) =>
                      x.header.deviceId === key &&
                      x.native === native &&
                      x.header.harness.startsWith('antigravity'),
                  );
                  if (match) {
                    h.sessionId = match.header.sessionId;
                    h.harness = match.header.harness;
                    cursor.sessionId = h.sessionId;
                  }
                }
                const fact: Fact = {
                  header: h,
                  slices: distill(detail),
                  native,
                  parent,
                  reads,
                  orcaId,
                  repo: '',
                  root: '',
                };
                stage.save(detail, blobs);
                fresh.set(h.sessionId, fact);
                if (!h.cwd.includes('/orca/workspaces/') && h.cwd.startsWith('/'))
                  pathsByName.set(h.cwd.split('/').at(-1)!, h.cwd);
              }
              updates[id(key, f.path)] = cursor;
            } catch (e) {
              stats.errors.push(redact(key + ' ' + f.format + ' ' + String(e)));
              if (!local) throw e;
            }
          }
          const resolver = new ProjectResolver(
            new Map([...pathsByName, ...(local ? meta.paths : [])]),
            cache,
          );
          const paths = [
            ...new Set(
              [...fresh.values()]
                .map((f) => resolver.path(f.header))
                .filter((p) => p.startsWith('/') && !cache[key + '|' + p]),
            ),
          ];
          if (paths.length)
            for (const [p, g] of Object.entries(await transport.git(paths)))
              cache[key + '|' + p] = { ...g, remote: fingerprint(g.remote) };
          for (const [sid, f] of fresh) {
            resolver.resolve(f, aliases);
            store.publish(stage, f.header);
            for (const s of facts.get(sid)?.slices || []) dirty.add(s.date);
            facts.set(sid, f);
            changed.add(sid);
          }
          Object.assign(cursors, updates);
          d.status = 'online';
          delete d.lastError;
          d.lastSyncAt = new Date().toISOString();
        } catch (e) {
          d.status = local ? 'error' : 'offline';
          d.lastError = redact(String(e));
          stats.errors.push(key + ' ' + d.lastError);
        } finally {
          stage.discard();
          d.lastSyncDurationMs = Date.now() - start;
        }
      }),
    );
    store.write('state/git.json', cache);
    store.write('state/links.json', [...links.values()]);
    this.compile([...facts.values()], devices, changed, dirty, aliases, opts.force, meta.sessions);
    stats.sessionCount = facts.size;
    store.write('state/ingested-sources.json', cursors);
    store.write('state/sync.json', stats);
    return clean(stats);
  }
  compile(
    facts = this.store.facts(),
    devices = this.store.devices(),
    changed = new Set<string>(),
    dirty = new Set<string>(),
    aliases = this.store.bootstrap().projectAliases,
    force = false,
    sessions?: ReturnType<typeof metadata>['sessions'],
  ) {
    const store = this.store,
      prev = store.bootstrap(),
      resolver = new ProjectResolver(
        new Map(),
        store.read('state/git.json', {}),
        new Map(Object.entries(store.read<Record<string, string>>('state/names.json', {}))),
      );
    palette(devices);
    facts.sort((a, b) => a.header.sessionId.localeCompare(b.header.sessionId));
    const old = new Map(facts.map((f) => [f.header.sessionId, JSON.stringify(f.header)]));
    for (const f of facts) {
      if (f.header.harness.startsWith('antigravity') && unbound(f.header.cwd)) {
        const path = recoverWorkspace(store.detail(f.header).turns);
        if (path) {
          f.header.cwd = path;
          f.root = '';
          f.repo = '';
        }
      }
      resolver.resolve(f, aliases);
      f.header.deviceName =
        devices.find((d) => d.deviceId === f.header.deviceId)?.displayName || f.header.deviceName;
    }
    const edges = graph(facts, store.read('state/links.json', []));
    const prior = store.read<InteractionEdge[]>('state/edges.json', []);
    if (JSON.stringify(prior) !== JSON.stringify(edges)) {
      const before = new Set(prior.map((e) => JSON.stringify(e))),
        after = new Set(edges.map((e) => JSON.stringify(e)));
      for (const e of [...prior, ...edges])
        if (!before.has(JSON.stringify(e)) || !after.has(JSON.stringify(e)))
          dirty.add(dateOf(e.timestampMs));
      store.write('state/edges.json', edges);
    }
    const headers = new Map(facts.map((f) => [f.header.sessionId, f.header]));
    for (const f of facts) {
      const h = f.header;
      if (old.get(h.sessionId) !== JSON.stringify(h) || changed.has(h.sessionId) || force) {
        changed.add(h.sessionId);
        for (const s of f.slices) dirty.add(s.date);
        const detail = store.detail(h);
        detail.header = h;
        if (force) {
          h.title = sessionTitle(
            detail.turns,
            f.native,
            sessions?.get(f.native)?.title || (h.title === f.native ? '' : h.title),
            h.title.startsWith('Guardian 安全审批'),
          );
          modelTiming(detail.turns);
          f.slices = distill(detail);
        }
        h.activeDurationMs = union(f.slices);
        let index = 0;
        for (const t of detail.turns)
          for (const s of t.spans)
            if (s.kind === 'subagent_spawn') {
              const child = headers.get(h.childSessionIds[index++]);
              if (child) {
                s.childSessionId = child.sessionId;
                s.childSessionDate = child.primaryDate;
                const block = t.blocks.find((b) => b.blockId === s.blockId);
                if (block)
                  block.childSessionLink = {
                    sessionId: child.sessionId,
                    primaryDate: child.primaryDate,
                  };
              }
            }
        store.save(detail);
        store.write(metaFile(h), f);
      }
    }
    for (const d of devices) {
      const a = facts.filter((f) => f.header.deviceId === d.deviceId);
      d.sessionCount = a.length;
      d.totalTokens = a.reduce((n, f) => n + f.header.tokens.total, 0);
      d.activeAgentMs = a.reduce((n, f) => n + f.header.activeDurationMs, 0);
    }
    store.write('config/devices.json', devices);
    store.write('devices/index.json', devices);
    store.write('config/project-aliases.json', aliases);
    if (
      !dirty.size &&
      !changed.size &&
      prev.dailyIndex.length &&
      store.read('state/attributions.json', null)
    )
      return;
    this.reindex(facts, edges, dirty, changed);
  }
  reindex(
    facts = this.store.facts(),
    edges = this.store.read<InteractionEdge[]>('state/edges.json', []),
    dirty = new Set<string>(),
    changed = new Set<string>(),
    config = this.store.assignments(),
  ) {
    const store = this.store,
      prev = store.bootstrap();
    const before = store.read<Projections | null>('state/attributions.json', null);
    const next = attribute(store, facts, edges, config);
    for (const f of facts) {
      const id = f.header.sessionId;
      if (!before || JSON.stringify(before[id]) !== JSON.stringify(next[id])) {
        changed.add(id);
        for (const s of f.slices) dirty.add(s.date);
      }
    }
    const compiler = new ArchiveCompiler(projected(facts, next), edges),
      daily = new Map(prev.dailyIndex.map((x) => [x.date, x])),
      now = new Date().toISOString();
    for (const date of [...dirty].sort()) {
      const day = compiler.day(date, now),
        file = 'daily/' + date + '/day.json';
      if (day.sessions.length) {
        store.write(file, day);
        daily.set(date, { date, metrics: day.metrics });
      } else {
        store.remove(file);
        daily.delete(date);
      }
    }
    store.write(
      'daily/index.json',
      [...daily.values()].sort((a, b) => b.date.localeCompare(a.date)),
    );
    const projects = compiler.projects();
    for (const p of prev.projectsIndex)
      if (!projects.some((x) => x.projectId === p.projectId))
        store.remove('projects/' + p.projectId + '.json');
    for (const p of projects) {
      const file = 'projects/' + p.projectId + '.json';
      if (
        p.sessions.some((h) => changed.has(h.sessionId)) ||
        JSON.stringify(store.read(file, null)) !== JSON.stringify(p)
      )
        store.write(file, p);
    }
    store.write(
      'projects/index.json',
      projects.map(
        ({ breakdown, sessionDates, dailySeries, topFiles, sessions, interactionEdges, ...p }) => p,
      ),
    );
    const agents = compiler.agents();
    for (const a of [...prev.agentsIndex.models, ...prev.agentsIndex.harnesses])
      if (!agents.details.some((x) => x.agentId === a.agentId)) store.remove(agentFile(a.agentId));
    for (const a of agents.details) store.write(agentFile(a.agentId), a);
    store.write('agents/index.json', agents.index);
    store.write('state/attributions.json', next);
    store.write('config/assignments.json', config);
  }
}
