import { z } from 'zod';
import { setImmediate } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import { Readable } from 'node:stream';
import { originalBot } from './compiler/attribution.js';
import { botName } from '../shared/bots.js';
import { MIXED } from '../shared/contracts.js';
import { segments } from '../shared/activity.js';
import { ArchiveCompiler } from './compiler/index.js';
import { Sync, palette, device } from './sync.js';
import { BundleTransport } from './ingestion/bundle.js';
import { validHost } from './ingestion/metadata.js';
import { redact } from './ingestion/security.js';
import { SshHostTransport } from './ingestion/transport.js';
import { metaFile, agentFile, safe, sessionFile } from './store/index.js';
import type { DailySnapshot } from '../shared/contracts.js';
export function registerAgentFlow(app: FastifyInstance, sync: Sync) {
  const store = sync.store,
    bundle = new BundleTransport(sync);
  let busy = false;
  const prefix = '/api/agent-flow/';
  app.addContentTypeParser('application/zstd', (_, stream, done) => done(null, stream));
  app.route({
    method: ['GET', 'POST'],
    url: prefix + '*',
    async handler(req, reply) {
      const post = req.method === 'POST';
      const send = (value: unknown, status = 200) => reply.code(status).send(value);
      if (post && busy) return send({ error: '已有归档操作正在进行' }, 409);
      if (post) busy = true;
      try {
        const url = new URL(req.url, 'http://localhost'),
          [resource, key, op, sid, sub, blob] = url.pathname
            .slice(prefix.length)
            .split('/')
            .map(decodeURIComponent);
        if (post) {
          if (resource === 'devices' && key === 'import-bundle') {
            if (!(req.body instanceof Readable)) throw Error('请上传 zstd 设备包');
            return send(await bundle.import(req.body));
          }
          if (!req.body || typeof req.body !== 'object' || req.body instanceof Readable)
            throw Error('需要 JSON 对象');
          const b = req.body as Record<string, unknown>;
          if (resource === 'assignments') {
            const edit = z
              .discriminatedUnion('kind', [
                z.object({
                  kind: z.literal('merge'),
                  from: z.string(),
                  to: z.string(),
                  confirmed: z.literal(true),
                }),
                z.object({ kind: z.literal('undo'), from: z.string() }),
                z.object({
                  kind: z.literal('assign'),
                  sessionId: z.string(),
                  project: z.string().nullable(),
                }),
              ])
              .parse(b);
            const config = store.assignments(),
              facts = store.facts();
            if (edit.kind === 'assign') {
              if (!facts.some((f) => f.header.sessionId === edit.sessionId))
                throw Error('未找到会话');
              if (edit.project === null) delete config.sessions[edit.sessionId];
              else {
                if (
                  edit.project !== MIXED &&
                  !store.bootstrap().projectsIndex.some((p) => p.canonicalRepoKey === edit.project)
                )
                  throw Error('未找到项目');
                config.sessions[edit.sessionId] = edit.project;
              }
            } else if (edit.kind === 'merge') {
              const names = new Set(
                facts
                  .map((f) => originalBot(f.header))
                  .filter((x): x is string => !!x)
                  .map((x) => botName(x, config.bots)),
              );
              if (
                !names.has(edit.from) ||
                !names.has(edit.to) ||
                edit.from === edit.to ||
                edit.from === '__proto__'
              )
                throw Error('请选择两个不同的有效 Bot');
              config.bots[edit.from] = edit.to;
            } else delete config.bots[edit.from];
            sync.reindex(facts, undefined, undefined, undefined, config);
            return send({ ok: true });
          }
          if (resource === 'sync') {
            const options = z
              .object({ deviceIds: z.array(z.string()).optional(), force: z.boolean().optional() })
              .parse(b);
            return send({ ...(await sync.run(options)), ...store.bootstrap() });
          }
          if (resource === 'projects' && key === 'aliases') {
            const aliases = z.record(z.string(), z.string()).parse(b.aliases ?? b);
            sync.compile(undefined, undefined, undefined, undefined, aliases);
            return send(store.bootstrap());
          }
          if (resource === 'devices') {
            const input = z
              .object({
                deviceId: z.string().optional(),
                hostAlias: z.string().optional(),
                enabled: z.boolean().optional(),
                displayName: z.string().optional(),
                customRoots: z.array(z.string()).optional(),
              })
              .parse(b);
            const devices = store.devices(),
              host = input.hostAlias ?? input.deviceId?.slice(4);
            let d = devices.find((x) => x.deviceId === (key || input.deviceId || 'ssh:' + host));
            if (op === 'probe' && d?.kind === 'ssh') {
              try {
                await new SshHostTransport(d).probe();
                d.status = 'online';
                delete d.lastError;
              } catch (e) {
                d.status = 'offline';
                d.lastError = redact(String(e));
              }
            } else if (!key) {
              if (!d) {
                if (typeof host !== 'string' || !validHost(host)) throw Error('Invalid SSH host');
                d = device('ssh:' + host, host + ' (SSH)');
                devices.push(d);
              }
              if (typeof input.displayName === 'string') d.displayName = input.displayName;
              if (typeof input.enabled === 'boolean') {
                d.enabled = input.enabled;
                if (!input.enabled) d.status = 'offline';
              }
              if (input.customRoots) d.customRoots = input.customRoots;
            } else return send({}, 404);
            palette(devices);
            store.write('config/devices.json', devices);
            store.write('devices/index.json', devices);
            return send(d);
          }
        } else if (req.method === 'GET') {
          if (resource === 'timeline') {
            const dates = url.searchParams.getAll('date');
            if (
              !dates.length ||
              dates.length > 31 ||
              dates.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))
            )
              throw Error('日期范围无效');
            return send(
              Object.fromEntries(
                dates.map((date) => {
                  const lanes =
                    store.read<DailySnapshot | null>('daily/' + date + '/day.json', null)
                      ?.projectLanes ?? [];
                  const bursts = lanes.flatMap((l) => l.bursts);
                  const points = bursts
                    .filter((b) => b.startMs === b.endMs)
                    .map(({ startMs, endMs, projectId }) => ({ startMs, endMs, ids: [projectId] }));
                  return [
                    date,
                    {
                      names: Object.fromEntries(lanes.map((l) => [l.projectId, l.projectName])),
                      segments: [...segments(bursts), ...points],
                    },
                  ];
                }),
              ),
            );
          }
          if (resource === 'health') return send({ ok: true, busy });
          const scope = url.searchParams.getAll('deviceId');
          if (resource === 'bots') {
            return send(
              store
                .projectedFacts()
                .filter((f) => f.header.bot && (!scope.length || scope.includes(f.header.deviceId)))
                .map((f) => f.header),
            );
          }
          if (resource === 'sessions' && key) {
            const fact = store.projectedFacts().find((f) => f.header.sessionId === key);
            return fact
              ? send({ ...store.detail(fact.header), header: fact.header })
              : send({}, 404);
          }
          if (
            scope.length &&
            (resource === 'bootstrap' ||
              resource === 'projects' ||
              resource === 'agents' ||
              (resource === 'daily' && !op))
          ) {
            const facts = store.projectedFacts().filter((f) => scope.includes(f.header.deviceId));
            const compiler = new ArchiveCompiler(
              facts,
              store
                .read<import('../shared/contracts.js').InteractionEdge[]>('state/edges.json', [])
                .filter((e) => scope.includes(e.fromDeviceId) && scope.includes(e.toDeviceId)),
            );
            const b = store.bootstrap();
            if (resource === 'daily') {
              if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw Error('Invalid date');
              return send(compiler.day(key, b.syncState.generatedAt));
            }
            if (resource === 'projects') {
              const p = compiler.projects().find((p) => p.projectId === key);
              return p ? send(p) : send({}, 404);
            }
            const agents = compiler.agents();
            if (resource === 'agents') {
              const a = agents.details.find((a) => a.agentId === key);
              return a ? send(a) : send({}, 404);
            }
            return send({
              ...b,
              projectsIndex: compiler
                .projects()
                .map(
                  ({
                    breakdown,
                    sessionDates,
                    dailySeries,
                    topFiles,
                    sessions,
                    interactionEdges,
                    ...p
                  }) => p,
                ),
              agentsIndex: agents.index,
              dailyIndex: b.dailyIndex
                .filter((d) => scope.some((k) => d.metrics.byDevice[k]))
                .map(({ date }) => ({
                  date,
                  metrics: compiler.day(date, b.syncState.generatedAt).metrics,
                })),
            });
          }
          if (resource === 'bootstrap') return send(store.bootstrap());
          if (resource === 'devices') {
            if (op === 'export-bundle') {
              const stream = bundle.export(key);
              reply.header('Content-Type', 'application/zstd');
              reply.header('Content-Disposition', 'attachment; filename="device.json.zst"');
              return reply.send(stream);
            }
            return send(store.devices());
          }
          if (resource === 'projects')
            return send(
              key ? store.read('projects/' + safe(key) + '.json') : store.bootstrap().projectsIndex,
            );
          if (resource === 'agents')
            return send(key ? store.read(agentFile(key)) : store.bootstrap().agentsIndex);
          if (resource === 'daily') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw Error('Invalid date');
            if (op !== 'sessions') {
              const day = store.read<DailySnapshot>('daily/' + key + '/day.json');
              // Upgrade old daily projections in memory from local archive facts only.
              if (day.projectLanes.some((l) => l.bursts.some((b) => !b.tools))) {
                const facts = day.sessions.map((h) =>
                  store.read<import('./compiler/facts.js').Fact | null>(metaFile(h), null),
                );
                if (facts.every((f) => f !== null))
                  return send(
                    new ArchiveCompiler(facts, day.interactionEdges).day(key, day.generatedAt),
                  );
              }
              return send(day);
            }
            const path = sessionFile(key, sid);
            if (sub === 'blobs') {
              const data = store.read<Record<string, string>>(path + '.blobs.json.zst');
              return Object.hasOwn(data, blob)
                ? send({ blobKey: blob, text: data[blob] })
                : send({}, 404);
            }
            return send(store.read(path + '.json'));
          }
          if (resource === 'search') {
            const get = (k: string) => url.searchParams.get(k) || '',
              q = get('q').toLowerCase(),
              date = get('date');
            const a = date
              ? store.read<DailySnapshot>('daily/' + safe(date) + '/day.json').sessions
              : store.projectedFacts().map((f) => f.header);
            const results = [];
            for (const [index, h] of a.entries()) {
              // Yield between batches so a full archive search does not stall workbench requests.
              if (index % 25 === 0) {
                await setImmediate();
                if (reply.raw.destroyed) return;
              }
              if (
                (get('projectId') &&
                  get('projectId') !== h.projectId &&
                  !h.projects?.some((p) => p.projectId === get('projectId'))) ||
                (scope.length && !scope.includes(h.deviceId))
              )
                continue;
              const matches = (s: string) => s.toLowerCase().includes(q);
              if (
                matches(h.projectName) ||
                h.projects?.some((p) => matches(p.projectName)) ||
                matches(h.bot || '') ||
                matches(h.primaryDate) ||
                matches(h.title) ||
                h.fileChanges.some((f) => matches(f.path)) ||
                (get('quick') !== '1' &&
                  store
                    .detail(h)
                    .turns.some((t) =>
                      t.blocks.some(
                        (b) =>
                          matches(b.toolName || '') ||
                          (['user', 'handoff'].includes(b.kind) && matches(b.text)),
                      ),
                    ))
              )
                results.push(h);
              if (results.length === 100) break;
            }
            return send(results);
          }
        }
        return send({}, 404);
      } catch (e) {
        return send(
          { error: redact(String(e)) },
          (e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 400,
        );
      } finally {
        if (post) busy = false;
      }
    },
  });
}
