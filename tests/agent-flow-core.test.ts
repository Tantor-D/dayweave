import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  appendFileSync,
  rmSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { zstdCompressSync } from 'node:zlib';
import { Readable } from 'node:stream';
import Fastify from 'fastify';
import { Sync, device } from '../src/agent-flow/server/sync.js';
import { FileArchiveStore } from '../src/agent-flow/server/store/index.js';
import { BundleTransport } from '../src/agent-flow/server/ingestion/bundle.js';
import { registerAgentFlow } from '../src/agent-flow/server/api.js';
import { promptTitle } from '../src/agent-flow/server/ingestion/presentation.js';
import { redact } from '../src/agent-flow/server/ingestion/security.js';
import { recoverWorkspace, fingerprint } from '../src/agent-flow/server/ingestion/resolver.js';
import { tokens, cacheHitRate } from '../src/agent-flow/shared/contracts.js';
const t = Date.parse('2026-01-01T01:00:00Z');
const jsonl = (a: unknown[]) => a.map((x) => JSON.stringify(x) + '\n').join('');
function fixture(ctx: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'flow-')),
    home = join(root, 'raw'),
    store = new FileArchiveStore(join(root, 'data')),
    sync = new Sync(store, home);
  ctx.after(() => rmSync(root, { recursive: true, force: true }));
  function write(path: string, data: unknown[] | Buffer) {
    const file = join(home, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.isBuffer(data) ? data : jsonl(data));
    return file;
  }
  return { home, store, sync, write };
}
const large = 'z'.repeat(20000);
const raw = '.codex/sessions/2026/01/01/test.jsonl';
type LogEvent = { timestamp: number; type: string; payload: Record<string, unknown> };
function codex(n = 0, cwd = '/demo'): LogEvent[] {
  const at = t + n * 60000,
    usage = {
      input_tokens: 100,
      cached_input_tokens: 70,
      output_tokens: 15,
      reasoning_output_tokens: 5,
    };
  const token = {
    timestamp: at + 3000,
    type: 'token_usage_record',
    payload: { thread_id: 'a', response_id: 'r' + n, usage },
  };
  return [
    ...(n
      ? []
      : [
          {
            timestamp: t,
            type: 'session_meta',
            payload: { id: 'a', cwd, originator: 'orca_desktop' },
          },
        ]),
    { timestamp: at, type: 'turn_context', payload: { model: 'testmodel' } },
    {
      timestamp: at,
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'user',
        content: 'find the needle ' + n,
      },
    },
    {
      timestamp: at + 1000,
      type: 'response_item',
      payload: { type: 'reasoning', summary: [{ text: 'plan' }] },
    },
    {
      timestamp: at + 2000,
      type: 'response_item',
      payload: {
        type: 'custom_tool_call',
        name: 'apply_patch',
        call_id: 'tool' + n,
        input: '*** Begin Patch\n*** Update File: demo.ts\n-x\n+y\n+z\n*** End Patch',
      },
    },
    token,
    token,
    { ...token, payload: { ...token.payload, thread_id: 'child' } },
    {
      timestamp: at + 3000,
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: { last_token_usage: usage, total_token_usage: usage },
      },
    },
    {
      timestamp: at + 5000,
      type: 'response_item',
      payload: {
        type: 'custom_tool_call_output',
        call_id: 'tool' + n,
        output: large,
      },
    },
    {
      timestamp: at + 5000,
      type: 'event_msg',
      payload: { type: 'item_completed', item: { output: large } },
    },
  ];
}
test('Codex subset arithmetic, idempotency and growing file replacement', async (ctx) => {
  const { write, sync, store } = fixture(ctx),
    file = write(raw, codex());
  assert.equal((await sync.run()).parsed, 1);
  const b = store.bootstrap(),
    p = b.projectsIndex[0];
  assert.deepEqual(p.totalTokens, tokens(30, 70, 0, 5, 10));
  assert.equal(cacheHitRate(p.totalTokens), 0.7);
  assert.equal(p.linesAdded, 2);
  assert.equal(p.linesDeleted, 1);
  const day = join(store.root, 'daily/2026-01-01/day.json'),
    mtime = statSync(day).mtimeMs;
  assert.equal((await sync.run()).skipped, 1);
  assert.equal(statSync(day).mtimeMs, mtime);
  appendFileSync(file, jsonl(codex(1)));
  await sync.run();
  const [f] = store.facts();
  assert.equal(f.header.tokens.total, 230);
  assert.equal(f.header.turnCount, 2);
  assert.equal(store.bootstrap().dailyIndex[0].metrics.tokens.total, 230);
  assert.equal(
    store.detail(f.header).turns[0].blocks.filter((b) => b.kind === 'tool_result').length,
    1,
  );
  assert.equal(statSync(day).mode & 0o777, 0o600);
});
test('Claude block grouping, Antigravity root priority and checkpoint, DSH frames, Buddy request grouping', async (ctx) => {
  const { write, sync, store } = fixture(ctx);
  const usage = {
    input_tokens: 10,
    cache_read_input_tokens: 4,
    cache_creation_input_tokens: 2,
    output_tokens: 5,
  };
  const base = { timestamp: t, sessionId: 'test', cwd: '/one' };
  const assistant = {
    ...base,
    type: 'assistant',
    requestRef: 'same',
    message: {
      id: 'a',
      usage,
      content: [
        {
          type: 'tool_use',
          id: 'call',
          name: 'Read',
          input: { file_path: 'x' },
        },
      ],
    },
  };
  write('.tclaude/projects/x/log.jsonl', [
    { ...base, type: 'user', message: { content: 'hello' } },
    assistant,
    {
      ...assistant,
      message: {
        ...assistant.message,
        id: 'b',
        content: [{ type: 'text', text: 'answer' }],
      },
    },
    {
      ...base,
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 'call', content: 'ok' }],
      },
    },
    { ...base, type: 'api-request-blob', message: { content: 'DUPLICATE' } },
  ]);
  const transcript = 'brain/abc/.system_generated/logs/transcript';
  const planner = {
    created_at: new Date(t).toISOString(),
    type: 'PLANNER_RESPONSE',
    model: 'gemini',
    input_tokens: 10,
    cache_read_tokens: 22,
    output_tokens: 7,
    content: 'answer',
  };
  write('.gemini/antigravity/' + transcript + '.jsonl', [planner]);
  write('Library/Application Support/orca/agy-sessions/a/' + transcript + '_full.jsonl', [
    planner,
    { ...planner, type: 'CHECKPOINT' },
  ]);
  const dsh = {
    type: 'assistant/message',
    seq: 1,
    time: t,
    data: {
      message: { content: [{ type: 'text', text: 'yes' }] },
      usage: { inputTokens: 10, cacheReadTokens: 20, outputTokens: 5 },
    },
  };
  write(
    '.dsh/sessions/a/b/session.v4.jsonl.zstd',
    Buffer.concat([dsh, dsh].map((x) => zstdCompressSync(Buffer.from(jsonl([x]))))),
  );
  const buddy = {
    ...base,
    type: 'message',
    role: 'assistant',
    providerData: { conversationRequestId: 'request' },
    content: 'hi',
    message: {
      usage: {
        input_tokens: 20,
        cache_read_input_tokens: 10,
        output_tokens: 10,
      },
    },
  };
  for (const name of ['workbuddy', 'codebuddy'])
    write('.' + name + '/projects/a/x.jsonl', [buddy, buddy]);
  const state = await sync.run();
  assert.deepEqual(state.errors, []);
  assert.equal(state.sessionCount, 5);
  const h = Object.fromEntries(store.facts().map((f) => [f.header.harness, f.header]));
  assert.deepEqual(h.tclaude.tokens, tokens(10, 4, 2, 0, 5));
  assert.equal(h.tclaude.turnCount, 1);
  assert.equal(h.tclaude.modelCallCount, 1);
  assert.ok(!JSON.stringify(store.detail(h.tclaude)).includes('DUPLICATE'));
  assert.equal(h['antigravity-cli'].projectId, 'unassigned-workspace');
  assert.deepEqual(h['antigravity-cli'].tokens, tokens(20, 44, 0, 0, 14));
  assert.deepEqual(h['antigravity-cli'].models, ['gemini', 'CHECKPOINT']);
  assert.deepEqual(h['deepseek-harness'].tokens, tokens(10, 20, 0, 0, 5));
  for (const name of ['workbuddy', 'codebuddy'])
    assert.deepEqual(h[name].tokens, tokens(10, 10, 0, 0, 10));
});
test('all replay readers and search survive deleting raw files, portable bundle reimport', async (ctx) => {
  const { home, write, sync, store } = fixture(ctx);
  write(raw, codex());
  await sync.run();
  rmSync(home, { recursive: true });
  const server = Fastify();
  registerAgentFlow(server, sync);
  ctx.after(() => server.close());
  const get = async (path: string) => {
    const res = await server.inject({ method: 'GET', url: '/api/agent-flow/' + path });
    assert.equal(res.statusCode, 200, path);
    return res.json();
  };
  const b = await get('bootstrap'),
    project = await get('projects/' + b.projectsIndex[0].projectId);
  assert.equal(project.sessions.length, 1);
  assert.equal((await get('bootstrap?deviceId=local')).projectsIndex[0].category, 'repo');
  assert.equal((await get('bootstrap?deviceId=other')).dailyIndex.length, 0);
  assert.equal((await get('sessions/' + project.sessions[0].sessionId)).header.projectName, 'demo');
  assert.equal(project.breakdown[0].tokens.total, 115);
  assert.equal((await get('agents/orca')).tokens.total, 115);
  const legacy: any = store.read('daily/2026-01-01/day.json');
  for (const lane of legacy.projectLanes) for (const burst of lane.bursts) delete burst.tools;
  for (const session of legacy.sessions) delete session.sourceInfo;
  store.write('daily/2026-01-01/day.json', legacy);
  const day = await get('daily/2026-01-01');
  assert.equal(day.sessions[0].sourceInfo.host, 'Orca');
  assert.equal(day.sessions[0].sourceInfo.family, 'Codex');
  assert.ok(day.projectLanes[0].bursts.some((r: any) => r.tools.includes('apply_patch')));
  const scoped = await get('daily/2026-01-01?deviceId=local');
  // The persisted snapshot and the sync run have separate generation timestamps.
  assert.equal(day.generatedAt, legacy.generatedAt);
  assert.deepEqual(day, { ...scoped, generatedAt: day.generatedAt });
  assert.equal(day.projectLanes.length, 1);
  const h = day.sessions[0],
    path = 'daily/' + h.primaryDate + '/sessions/' + h.sessionId;
  const detail = await get(path),
    block = detail.turns[0].blocks.find((x: any) => x.truncated);
  assert.equal(block.text.length, 4096);
  assert.equal((await get(path + '/blobs/' + block.blobKey)).text, large);
  for (const q of ['needle', 'apply_patch', 'demo.ts'])
    assert.equal((await get('search?q=' + q)).length, 1);
  const bundle = new BundleTransport(sync);
  await bundle.import(bundle.export('local'));
  await bundle.import(bundle.export('local'));
  assert.equal(store.facts().length, 2);
});
test('SSH changed streams only, remote fingerprint fusion, split lanes and offline preservation', async (ctx) => {
  const { sync, write, store } = fixture(ctx);
  const d = device('ssh:remote', 'Remote');
  d.enabled = true;
  store.write('config/devices.json', [d]);
  let fail = false,
    bytes = 0;
  const transport = (cwd: string, remote: string) => ({
    async list() {
      if (fail && cwd === '/remote') throw Error('offline');
      return [{ path: cwd, size: 1, mtimeMs: 1, format: 'codex' }];
    },
    async *streams(files: any[]) {
      for (const f of files) {
        bytes++;
        yield [f, Readable.from([jsonl(codex(0, cwd))])] as [any, Readable];
      }
    },
    async git() {
      return { [cwd]: { root: cwd, branch: 'main', remote } };
    },
  });
  sync.transports = {
    local: transport('/local', 'git@github.com:owner/repo.git'),
    'ssh:remote': transport('/remote', 'https://user:pass@github.com/owner/repo'),
  };
  await sync.run();
  await sync.run();
  assert.equal(bytes, 2);
  const [p] = store.bootstrap().projectsIndex;
  assert.equal(p.isCrossDevice, true);
  assert.equal(p.parallelLeverage, 2);
  assert.equal(p.byDevice.local.tokens.total, 115);
  assert.equal(p.byDevice[d.deviceId].activeAgentMs, 5000);
  const day: any = store.read('daily/2026-01-01/day.json');
  assert.deepEqual(
    day.projectLanes[0].bursts.map((x: any) => [x.laneRow, x.deviceLaneRow]),
    [
      [0, 0],
      [1, 0],
    ],
  );
  fail = true;
  await sync.run();
  assert.equal(store.devices().find((x) => x.deviceId === d.deviceId)?.status, 'offline');
  assert.equal(store.facts().length, 2);
  sync.compile(undefined, undefined, undefined, undefined, {
    'local:/local': 'separate',
  });
  assert.equal(store.bootstrap().projectsIndex.length, 2);
  assert.equal(bytes, 2);
});
test('secret scrubber and repository credentials', () => {
  const value = 'a'.repeat(36);
  for (const s of [
    'sk-',
    'ghp_',
    'AIza',
    'Bearer ',
    '?token=',
    '&password=',
    'API_KEY=',
    'MY_SECRET=',
    'Authorization: Basic ',
    'eyJ' + value + '.' + value + '.',
  ])
    assert.ok(!redact(s + value).includes(value));
  assert.equal(
    fingerprint('https://user:pass@example.org/repo.git?token=secret'),
    'example.org/repo',
  );
});
test('disconnect after the first SSH file rolls back the whole remote batch', async (ctx) => {
  const { sync, store } = fixture(ctx);
  const d = device('ssh:fixture', 'Remote');
  d.enabled = true;
  store.write('config/devices.json', [d]);
  let fail = false;
  sync.transports[d.deviceId] = {
    async list() {
      return [{ path: '/x', size: 1, mtimeMs: fail ? 2 : 1, format: 'codex' }];
    },
    async *streams(files) {
      for (const f of files)
        yield [f, Readable.from([jsonl(fail ? [...codex(), ...codex(1)] : codex())])] as [
          typeof f,
          Readable,
        ];
      if (fail) throw Error('SSH lost');
    },
    async git() {
      return {};
    },
  };
  await sync.run();
  fail = true;
  const state = await sync.run();
  assert.ok(state.errors.length);
  assert.equal(store.detail(store.facts()[0].header).turns.length, 1);
  fail = false;
  assert.equal((await sync.run()).skipped, 1);
});
test('Shanghai midnight splits durations without duplicating tokens, steps or tool calls', async (ctx) => {
  const { sync, store, write } = fixture(ctx);
  const midnight = Date.parse('2026-01-02T00:00:00+08:00');
  write(
    raw,
    codex().map((x) => ({
      ...x,
      timestamp: x.timestamp - t + midnight - 3000,
    })),
  );
  await sync.run();
  const days = store.bootstrap().dailyIndex;
  assert.deepEqual(
    days.map((d) => d.metrics.activeAgentMs),
    [2000, 3000],
  );
  assert.equal(
    days.reduce((n, d) => n + d.metrics.tokens.total, 0),
    115,
  );
  assert.equal(
    days.reduce((n, d) => n + d.metrics.toolCallCount, 0),
    1,
  );
  assert.equal(days[0].metrics.hourlyActiveMs[0], 2000);
  assert.equal(days[1].metrics.hourlyActiveMs[23], 3000);
});
test('explicit subagent links and implicit file handoffs are distinct', async (ctx) => {
  const { sync, store, write } = fixture(ctx);
  write(raw, codex());
  const b: LogEvent[] = codex().map((x) => ({
    ...x,
    timestamp: x.timestamp + 10000,
    payload: { ...x.payload, thread_id: 'b' },
  }));
  b[0].payload = {
    id: 'b',
    cwd: '/demo',
    source: {
      subagent: {
        thread_spawn: { parent_thread_id: 'a', agent_role: 'reviewer' },
      },
    },
  };
  write(raw.replace('test', 'child'), b);
  await sync.run();
  const day: any = store.read('daily/2026-01-01/day.json');
  assert.deepEqual(
    day.interactionEdges.map((x: any) => x.kind),
    ['explicit_dispatch', 'implicit_handoff'],
  );
  assert.equal(day.sessions[0].role, 'coordinator');
  assert.equal(day.sessions[1].role, 'reviewer');
  assert.equal(day.sessions[1].parentSessionId, day.sessions[0].sessionId);
});
test('redaction remains stable across rollup rebuilds', () => {
  for (const raw of [
    'token=abc',
    'MY_SECRET="alpha beta"',
    'Authorization: Bearer ' + 'a'.repeat(36),
  ]) {
    const s = redact(raw);
    assert.ok(s.includes('[REDACTED]') && !s.includes('beta'));
    assert.equal(redact(s), s);
  }
});
test('invalid bundle cannot replace an existing archive', async (ctx) => {
  const { sync, store, write } = fixture(ctx);
  write(raw, codex());
  await sync.run();
  await assert.rejects(new BundleTransport(sync).import(Readable.from([Buffer.from('invalid')])));
  assert.equal(store.facts().length, 1);
});
test('scratch roots fold into a single general workspace', async (ctx) => {
  const { sync, store, write } = fixture(ctx);
  for (const [n, cwd] of [
    '/tmp/a',
    '/private/tmp/b',
    '/private/var/folders/a',
    '/any/chat-scratch/foo',
  ].entries()) {
    const events = codex(0, cwd);
    events[0].payload.id = String(n);
    write(raw.replace('test', String(n)), events);
  }
  await sync.run();
  const [p] = store.bootstrap().projectsIndex;
  assert.equal(p.projectId, 'mixed');
  assert.equal(p.displayName, '混杂');
  assert.equal(p.category, 'general');
  assert.equal(store.bootstrap().devices[0].color, '#2563EB');
});
test('recover missing Antigravity workspaces from prompts and file arguments', () => {
  for (const [text, path] of [
    ['Active Workspaces:\n- /code/demo', '/code/demo'],
    ['/Users/u/shengwei/projects/demo/src/a.ts', '/Users/u/shengwei/projects/demo'],
    ['~/.orca/bots/test/x', '~/.orca/bots/test'],
    ['/apdcephfs_a/u/projects/demo/a.py', '/apdcephfs_a/u/projects/demo'],
  ])
    assert.equal(recoverWorkspace([{ blocks: [{ kind: 'tool_call', text }] }] as any), path);
});
test('aliases via HTTP merge and restore archived checkouts without upstream reads', async (ctx) => {
  const { write, home, sync, store } = fixture(ctx);
  for (const id of ['a', 'b']) {
    const events = codex(0, '/code/' + id);
    Object.assign(events[0].payload, { id });
    write(raw.replace('test', id), events);
  }
  await sync.run();
  rmSync(home, { recursive: true });
  const server = Fastify();
  registerAgentFlow(server, sync);
  ctx.after(() => server.close());
  async function update(aliases: Record<string, string>) {
    const response = await server.inject({
      url: '/api/agent-flow/projects/aliases',
      method: 'POST',
      payload: { aliases },
    });
    assert.equal(response.statusCode, 200);
    return response.json().projectsIndex;
  }
  const projects = store.bootstrap().projectsIndex;
  assert.equal(projects.length, 2);
  const merged = await update(
    Object.fromEntries(projects.map((p) => [p.canonicalRepoKey, 'alias/示例'])),
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].displayName, '示例');
  assert.equal(merged[0].sessionCount, 2);
  assert.equal((await update({})).length, 2);
});

test('worker and guardian titles survive archive-only recompilation', async (ctx) => {
  const { write, sync, store } = fixture(ctx);
  const worker = codex();
  const prompt =
    'You are working inside Orca, a multi-agent IDE. You are a dispatched worker.\n=== TASK ===\n# Improve the timeline\nDetails';
  Object.assign(worker[2].payload, { content: prompt });
  worker.push({
    timestamp: t + 6000,
    type: 'event_msg',
    payload: { type: 'task_complete', time_to_first_token_ms: 40 },
  });
  const file = write(raw, worker);
  await sync.run();
  rmSync(file);
  await sync.run({ force: true });
  const h = store.facts()[0].header;
  assert.equal(h.title, 'Improve the timeline');
  const turn = store.detail(h).turns[0];
  assert.equal(turn.blocks[0].text, prompt);
  assert.equal(turn.spans.find((s) => s.track === 'model')?.thinkingRatio, 0.18);
  Object.assign(worker[2].payload, {
    content:
      'The following is the Codex agent history whose request action you are assessing\nPlanned action JSON:\n{"command":["sh","-c","npm test"]}\n>>> APPROVAL REQUEST END',
  });
  write(raw, worker);
  await sync.run();
  assert.equal(store.facts()[0].header.title, 'Guardian 安全审批 · npm test');
});

test('SSH nonzero exit overrides valid JSON and marks host offline', async (ctx) => {
  const { store, sync, home } = fixture(ctx);
  const d = device('ssh:fixture', 'Fixture');
  store.write('config/devices.json', [d]);
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'ssh'), '#!/bin/sh\necho true\necho disconnected >&2\nexit 255\n', {
    mode: 0o700,
  });
  const path = process.env.PATH;
  process.env.PATH = home + ':' + path;
  try {
    await sync.run({ deviceIds: [d.deviceId] });
  } finally {
    process.env.PATH = path;
  }
  const host = store.devices().find((x) => x.deviceId === d.deviceId)!;
  assert.equal(host.status, 'offline');
  assert.match(host.lastError!, /SSH exit 255 · disconnected/);
});

test('title extraction ignores harness context and keeps the human request', () => {
  assert.equal(
    promptTitle(
      '<system-reminder data-role="user-context">noise</system-reminder>\n<user_query>Human request</user_query>',
    ),
    'Human request',
  );
  assert.equal(promptTitle('<environment_context>\nignore me'), '');
  assert.equal(
    promptTitle('[Orca: setup]\n<USER_REQUEST>Subject: Real title</USER_REQUEST>'),
    'Real title',
  );
  assert.equal(
    promptTitle('You are working inside Orca\nTask: Build the chart'),
    'Build the chart',
  );
});

test('migration copies the archive once and excludes transient files', async (ctx) => {
  const { sync, store, home, write } = fixture(ctx);
  write(raw, codex());
  await sync.run();
  const { migrate } = await import('../src/agent-flow/cli/migrate.ts');
  writeFileSync(join(store.root, 'server.pid'), '1');
  writeFileSync(join(home, 'workspace.json'), '{}');
  const report = migrate(store.root, home);
  assert.equal(report.sessions, 1);
  const copy = new FileArchiveStore(join(home, 'agent-flow'));
  assert.deepEqual(copy.bootstrap(), store.bootstrap());
  assert.equal(copy.read('server.pid', null), null);
  copy.write('config/project-aliases.json', { a: 'b' });
  assert.deepEqual(store.bootstrap().projectAliases, {});
  assert.throws(() => migrate(store.root, home), /未覆盖/);
});

test('new SSH hosts stay inactive until selected, without probes', async (ctx) => {
  const { sync, store, home } = fixture(ctx);
  mkdirSync(join(home, '.ssh'), { recursive: true });
  writeFileSync(join(home, '.ssh/config'), 'Host demo\n');
  let contacted = false;
  sync.transports['ssh:demo'] = {
    async list() {
      contacted = true;
      return [];
    },
    async *streams() {},
    async git() {
      return {};
    },
  };
  await sync.run();
  assert.equal(contacted, false);
  assert.equal(store.devices().find((d) => d.deviceId === 'ssh:demo')?.enabled, false);
});

test('Fastify streams compressed device bundles and returns only project intervals for the board', async (ctx) => {
  const { sync, store, write } = fixture(ctx);
  write(raw, codex());
  await sync.run();
  const app = Fastify();
  registerAgentFlow(app, sync);
  ctx.after(() => app.close());
  const base = '/api/agent-flow/';
  const day = (await app.inject(base + 'timeline?date=2026-01-01&date=2026-01-02')).json();
  assert.ok(day['2026-01-01'].segments.length);
  assert.equal(day['2026-01-01'].sessions, undefined);
  assert.deepEqual(day['2026-01-02'], { names: {}, segments: [] });
  assert.equal((await app.inject(base + 'timeline?date=bad')).statusCode, 400);
  const bundle = await app.inject(base + 'devices/local/export-bundle');
  assert.equal(bundle.headers['content-type'], 'application/zstd');
  const response = await app.inject({
    url: base + 'devices/import-bundle',
    method: 'POST',
    headers: { 'content-type': 'application/zstd' },
    payload: bundle.rawPayload,
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(store.facts().length, 2);
});

test('Bot project switches preserve time and counters, allow correction and reversible identity merges', async (ctx) => {
  const { sync, store, write } = fixture(ctx);
  function log(id: string, cwd: string, paths: string[]) {
    const events: LogEvent[] = [
      { timestamp: t, type: 'session_meta', payload: { id, cwd } },
      {
        timestamp: t,
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: 'check /code/B without actually using it',
        },
      },
    ];
    for (const [i, path] of paths.entries()) {
      events.push(
        {
          timestamp: t + 1000 + 2000 * i,
          type: 'response_item',
          payload: {
            type: 'function_call',
            name: 'exec_command',
            call_id: 'tool' + i,
            arguments: JSON.stringify({ cmd: 'ls', workdir: path }),
          },
        },
        {
          timestamp: t + 2000 + 2000 * i,
          type: 'response_item',
          payload: { type: 'function_call_output', call_id: 'tool' + i, output: 'ok' },
        },
      );
    }
    events.push(
      {
        timestamp: t + 8000,
        type: 'response_item',
        payload: { type: 'message', role: 'assistant', content: 'ok' },
      },
      {
        timestamp: t + 8000,
        type: 'token_usage_record',
        payload: {
          thread_id: id,
          response_id: 'usage',
          usage: { input_tokens: 10, output_tokens: 7 },
        },
      },
    );
    write(raw.replace('test', id), events);
  }
  log('A', '/code/A', []);
  log('B', '/code/B', []);
  log('lead', '/home/me/.orca/bots/lead', ['/code/A/src', '/code/B']);
  log('second', '/home/me/.orca/bots/lead-2', ['/code/AB']);
  await sync.run();
  const get = () => store.projectedFacts().find((f) => f.native === 'lead')!;
  const entry = get(),
    sid = entry.header.sessionId;
  assert.deepEqual(
    entry.header.projects?.map((p) => p.projectName),
    ['A', 'B'],
  );
  assert.equal(entry.header.bot, 'lead');
  const other = store.projectedFacts().find((f) => f.native === 'second')!;
  assert.equal(other.header.projectId, 'mixed');
  const original = store.facts().find((f) => f.native === 'lead')!;
  assert.equal(
    entry.slices.reduce((v, s) => v + s.tokens.total, 0),
    17,
  );
  assert.equal(
    entry.slices.reduce((v, s) => v + s.endMs - s.startMs, 0),
    8000,
  );
  assert.equal(
    entry.slices.reduce((v, s) => v + s.tools.length, 0),
    2,
  );
  assert.deepEqual(
    entry.slices.map((s) => [s.startMs - t, s.endMs - t, s.project?.projectName]),
    [
      [0, 3000, 'A'],
      [3000, 8000, 'B'],
    ],
  );
  const day = store.read<import('../src/agent-flow/shared/contracts.js').DailySnapshot>(
    'daily/2026-01-01/day.json',
  );
  assert.equal(day.metrics.sessionCount, 4);
  assert.equal(day.metrics.projectCount, 2);
  assert.equal(day.projectLanes.filter((l) => l.bursts.some((b) => b.sessionId === sid)).length, 2);
  const server = Fastify();
  registerAgentFlow(server, sync);
  ctx.after(() => server.close());
  const edit = (payload: object) =>
    server.inject({ method: 'POST', url: '/api/agent-flow/assignments', payload });
  const merge = { kind: 'merge', from: 'lead-2', to: 'lead' };
  assert.equal((await edit(merge)).statusCode, 400);
  assert.deepEqual(store.assignments().bots, {});
  assert.equal((await edit({ ...merge, confirmed: true })).statusCode, 200);
  const bots = (await server.inject('/api/agent-flow/bots')).json();
  assert.deepEqual(
    bots.map((h: typeof entry.header) => h.bot),
    ['lead', 'lead'],
  );
  assert.equal((await edit({ kind: 'undo', from: 'lead-2' })).statusCode, 200);
  assert.equal(store.projectedFacts().find((f) => f.native === 'second')!.header.bot, 'lead-2');
  const assign = { kind: 'assign', sessionId: sid, project: entry.header.projects![1].canonical };
  assert.equal((await edit(assign)).statusCode, 200);
  await sync.run();
  assert.deepEqual(
    get().header.projects?.map((p) => p.projectName),
    ['B'],
  );
  assert.equal((await edit({ ...assign, project: null })).statusCode, 200);
  assert.deepEqual(get().slices, entry.slices);
  assert.deepEqual(
    store.facts().find((f) => f.native === 'lead'),
    original,
  );
  const apiDay = (await server.inject('/api/agent-flow/daily/2026-01-01?deviceId=local')).json();
  assert.deepEqual(apiDay.projectLanes, day.projectLanes);
  const result = (
    await server.inject(
      '/api/agent-flow/search?projectId=' + entry.header.projects![1].projectId + '&q=check',
    )
  ).json();
  assert.ok(result.some((h: typeof entry.header) => h.sessionId === sid));
});

test('explicit dispatch links a Bot turn to a project and passes the Bot identity to the child', async (ctx) => {
  const { sync, store, write } = fixture(ctx);
  const lead = codex(0, '/home/me/.orca/bots/coordinator');
  const child = codex(0, '/code/A');
  child[0].payload = {
    id: 'worker',
    cwd: '/code/A',
    source: { subagent: { thread_spawn: { parent_thread_id: 'a' } } },
  };
  write(raw, lead);
  write(raw.replace('test', 'worker'), child);
  await sync.run();
  const all = store.projectedFacts();
  assert.equal(all.length, 2);
  for (const f of all) {
    assert.equal(f.header.bot, 'coordinator');
    assert.equal(f.header.projectName, 'A');
  }
});
