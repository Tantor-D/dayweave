import { classify } from '../../shared/activity.js';
import { modelTiming, sessionTitle } from './presentation.js';
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { basename, relative } from 'node:path';
import {
  dateOf,
  sum,
  tokens,
  type Block,
  type DeviceRecord,
  type FileChange,
  type Harness,
  type SessionTurn,
  type Span,
  type SessionHeader,
  type TokenBuckets,
} from '../../shared/contracts.js';
import { json, type Metadata } from './metadata.js';
import { id, redact } from './security.js';
import type { Source } from './transport.js';

type Raw = Record<string, any>;
function text(v: any): string {
  return typeof v === 'string'
    ? v
    : Array.isArray(v)
      ? v.map(text).join('\n')
      : (v?.text ?? v?.thinking ?? (v?.content ? text(v.content) : (JSON.stringify(v) ?? '')));
}
function usage(u: Raw = {}, inclusive = false) {
  const n = (x: any) => Math.max(0, Number(x) || 0);
  const read = n(
      u.cache_read_input_tokens ??
        u.cached_input_tokens ??
        u.cache_read_tokens ??
        u.cacheReadTokens ??
        u.cached_input,
    ),
    write = n(u.cache_creation_input_tokens ?? u.cache_write_input_tokens ?? u.cacheWriteTokens),
    input = n(u.input_tokens ?? u.inputTokens ?? u.input),
    out = n(u.output_tokens ?? u.outputTokens ?? u.output),
    reason = n(
      u.reasoning_output_tokens ??
        u.reasoning_tokens ??
        u.reasoningTokens ??
        u.output_tokens_details?.reasoning_tokens ??
        u.reasoning_output,
    );
  return tokens(n(input - (inclusive ? read + write : 0)), read, write, reason, n(out - reason));
}
function changes(name: string, args: string, cwd: string, timestampMs: number) {
  const a = json(args) || {},
    files: FileChange[] = [];
  function file(path: string, op: string, added: number, deleted: number) {
    if (typeof path === 'string' && path)
      files.push({
        path: path.startsWith(cwd + '/') ? relative(cwd, path) : path,
        op,
        added,
        deleted,
        timestampMs,
      });
  }
  const patch = a.patch || a.input || args;
  if (/apply_patch/i.test(name) && typeof patch === 'string') {
    for (const m of patch.matchAll(
      /^\*\*\* (Update|Add|Delete) File: (.+)\n([\s\S]*?)(?=^\*\*\* |(?![\s\S]))/gm,
    ))
      file(m[2], m[1], m[3].match(/^\+/gm)?.length || 0, m[3].match(/^-/gm)?.length || 0);
  }
  const lines = (v: any) =>
    typeof v === 'string' && v ? v.replace(/\n$/, '').split('\n').length : 0;
  if (/edit|write|replace|read|view_file/i.test(name))
    file(
      a.file_path || a.path || a.TargetFile || a.AbsolutePath,
      /read|view/i.test(name) ? 'read' : name,
      lines(a.new_string || a.content || a.CodeContent || a.ReplacementContent),
      lines(a.old_string || a.TargetContent),
    );
  return files;
}
export async function parse(
  source: Source,
  stream: Readable,
  device: DeviceRecord,
  meta: Metadata,
) {
  const { format, path } = source,
    agy = format === 'agy',
    codex = format.endsWith('codex'),
    buddy = format.endsWith('buddy'),
    dsh = format === 'dsh';
  let native = agy ? path.split('/').at(-4)! : basename(path, '.jsonl'),
    cwd = '',
    originator = format,
    branch = '',
    title = '',
    model = 'unknown',
    parent = '',
    review = false,
    guardian = false,
    ms = 0,
    step = 0,
    serial = 0,
    thread = '',
    lastUsage = '',
    lastTurn = '',
    pending = false;
  let harness: Harness = agy
    ? path.includes('/agy-sessions/')
      ? 'antigravity-cli'
      : 'antigravity-ide'
    : dsh
      ? 'deepseek-harness'
      : codex
        ? 'codex-cli'
        : (format as Harness);
  const turns: SessionTurn[] = [],
    blobs: Record<string, string> = {},
    seen = new Set<string>(),
    calls = new Map<string, Span>(),
    models = new Map<string, Span>(),
    files: FileChange[] = [],
    reads: FileChange[] = [],
    fallback = new Map<Span, TokenBuckets>();
  let turn: SessionTurn | undefined, lastModel: Span | undefined;
  function start(triggerKind: SessionTurn['triggerKind']) {
    turn = {
      turnId: 't' + (turns.length + 1),
      turnIndex: turns.length + 1,
      date: dateOf(ms),
      triggerKind,
      startMs: ms,
      endMs: ms,
      durationMs: 0,
      tokens: tokens(),
      blocks: [],
      spans: [],
    };
    turns.push(turn);
    lastModel = undefined;
    pending = false;
    return turn;
  }
  function block(kind: Block['kind'], value: any, label: string = kind) {
    const t = turn || start('system'),
      s = redact(text(value)),
      b: Block = {
        blockId: 'b' + serial++,
        kind,
        timestampMs: ms,
        title: redact(label),
        text: s,
      };
    if (kind === 'tool_result' && (s.length > 16384 || Buffer.byteLength(s) > 16384)) {
      b.truncated = true;
      b.fullByteLength = Buffer.byteLength(s);
      b.blobKey = b.blockId;
      blobs[b.blockId] = s;
      b.text = s.slice(0, 4096);
    }
    t.blocks.push(b);
    t.endMs = Math.max(t.endMs, ms);
    t.durationMs = t.endMs - t.startMs;
    return b;
  }
  function span(track: Span['track'], kind: Span['kind'], b: Block, begin = ms) {
    const s: Span = {
      spanId: 's' + step,
      stepIndex: step++,
      track,
      kind,
      startMs: Math.min(begin, ms),
      endMs: ms,
      durationMs: Math.max(0, ms - begin),
      label: b.title,
      status: 'ok',
      blockId: b.blockId,
    };
    turn!.spans.push(s);
    return s;
  }
  function prompt(v: any, system = false, tid = '') {
    const s = text(v);
    if (!s) return;
    const handoff = /dispatched worker|=== TASK ===|dispatch_brief/i.test(s);
    if (!system) {
      if (
        !turn ||
        (turn.triggerKind !== 'system' && (!tid || tid !== lastTurn)) ||
        (turn.spans.some((x) => x.track !== 'input') && (!tid || tid !== lastTurn))
      )
        start(handoff ? 'dispatch_brief' : parent ? 'subagent' : 'user');
      else turn.triggerKind = handoff ? 'dispatch_brief' : parent ? 'subagent' : 'user';
      lastTurn = tid;
    }
    span(
      'input',
      system ? 'system_prompt' : handoff ? 'handoff_brief' : 'user_prompt',
      block(system ? 'system' : handoff ? 'handoff' : 'user', s),
    );
  }
  function llm(key: string, u?: Raw, thinking?: any, answer?: any) {
    let s = key ? models.get(key) : undefined;
    const begin = turn?.endMs ?? ms;
    const b = thinking
      ? block('thinking', thinking)
      : answer
        ? block('assistant', answer)
        : undefined;
    if (thinking && answer) block('assistant', answer);
    if (!s) {
      s = span(
        'model',
        'llm_call',
        b || block('assistant', '', model),
        ms - begin <= 180000 ? begin : ms,
      );
      s.model = model;
      if (key) models.set(key, s);
    } else {
      s.endMs = Math.max(ms, s.endMs);
      s.durationMs = s.endMs - s.startMs;
    }
    if (u) s.tokens = usage(u, codex || buddy);
    lastModel = s;
    return s;
  }
  function tool(name: string, args: any, key?: string) {
    const b = block('tool_call', args, name);
    b.toolName = name;
    b.toolArgsJson = b.text;
    const s = span(
      'tool',
      /spawn_agent|^Task$|worker-start/.test(name) ? 'subagent_spawn' : 'tool_exec',
      b,
    );
    s.toolName = name;
    s.status = 'running';
    calls.set(key || s.spanId, s);
    const stats = changes(name, b.text, cwd, ms);
    for (const f of stats) (f.op === 'read' ? reads : files).push(f);
    if (stats.some((f) => f.op !== 'read')) block('diff', b.text, name).diffStats = stats;
  }
  function result(v: any, key?: string, error = false) {
    if (key && seen.has('out' + key)) return;
    if (key) seen.add('out' + key);
    const c = key ? calls.get(key) : [...calls.values()].find((x) => x.status === 'running');
    const b = block('tool_result', v, c?.toolName || 'result');
    b.toolName = c?.toolName;
    const exit = b.text.match(/(?:exit(?:ed with)? code|exit_code)[" :]+(-?\d+)/i);
    if (exit) b.exitCode = Number(exit[1]);
    if (c) {
      c.endMs = Math.max(c.startMs, ms);
      c.durationMs = c.endMs - c.startMs;
      c.status = error || b.exitCode ? 'error' : 'ok';
    }
    span('input', 'tool_return', b).toolName = c?.toolName;
  }
  const decoder = path.endsWith('.zstd') ? spawn('zstd', ['-dcq']) : undefined;
  const input = decoder?.stdout || stream;
  const done =
    decoder &&
    new Promise((resolve) => {
      decoder.on('error', () => resolve(-1));
      decoder.on('close', resolve);
    });
  if (decoder) {
    decoder.stderr.resume();
    decoder.stdin.on('error', () => {});
    stream.on('error', (e) => decoder.stdout.destroy(e));
    stream.pipe(decoder.stdin);
  }
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    const r: Raw = json(line);
    if (!r || typeof r !== 'object') continue;
    const p = r.payload ?? r.data ?? r,
      k = r.type,
      m = r.message || p.message || {},
      ts = r.timestamp ?? r.created_at ?? r.time ?? r.createdAt;
    ms = (typeof ts === 'number' ? ts : Date.parse(ts)) || ms || Math.floor(source.mtimeMs);
    cwd ||= r.cwd || '';
    branch ||= r.gitBranch || '';
    if (r.sessionId && !codex) native = r.sessionId;
    if (codex) {
      if (k === 'session_meta') {
        native = thread = p.id || p.thread_id || p.session_id || native;
        cwd = p.cwd || cwd;
        originator = p.originator || format;
        branch = p.git?.branch;
        const sub = p.source?.subagent;
        parent = sub?.thread_spawn?.parent_thread_id || sub?.parent_thread_id || '';
        guardian = /guardian_review/.test(JSON.stringify([p.thread_source, p.source]));
        review = /guardian_review|reviewer/i.test(
          JSON.stringify(p.source) + originator + JSON.stringify(p.thread_source),
        );
        harness = /orca/i.test(originator)
          ? 'orca'
          : /desktop/i.test(originator)
            ? 'codex-desktop'
            : 'codex-cli';
        if (p.base_instructions?.text) prompt(p.base_instructions.text, true);
      } else if (k === 'turn_context') {
        model = p.model || model;
        cwd ||= p.cwd;
      } else if (k === 'response_item') {
        const tid = p.internal_chat_message_metadata_passthrough?.turn_id;
        if (p.type === 'message') {
          if (p.role === 'assistant') {
            llm(
              pending && lastModel ? 'codex' + lastModel.spanId : 'codexs' + step,
              undefined,
              null,
              p.content,
            );
            pending = true;
          } else
            prompt(
              p.content,
              p.role !== 'user' ||
                /^# AGENTS.md|^<environment_context>|^<permissions instructions>/.test(
                  text(p.content),
                ),
              tid,
            );
        } else if (p.type === 'reasoning') {
          llm('codexs' + step, undefined, p.summary?.length ? p.summary : p.content || []);
          pending = true;
        } else if (/^(custom_tool_call|function_call)$/.test(p.type)) {
          if (!pending) llm('codexs' + step);
          tool(p.name, p.arguments ?? p.input, p.call_id);
          pending = true;
        } else if (p.type?.endsWith('_output')) result(p.output, p.call_id);
      } else if (k === 'token_usage_record') {
        const key = p.thread_id + ':' + (p.response_id ?? r.ordinal ?? step);
        if (seen.has(key) || (thread && p.thread_id && thread !== p.thread_id)) continue;
        seen.add(key);
        const s = pending && lastModel && !lastModel.tokens ? lastModel : llm(key);
        s.tokens = usage(p.usage || p, true);
        pending = false;
      } else if (p.type === 'token_count' && p.info?.last_token_usage) {
        const key = JSON.stringify(p.info.total_token_usage);
        if (key !== lastUsage) {
          fallback.set(lastModel || llm('usage' + step), usage(p.info.last_token_usage, true));
          lastUsage = key;
        }
      } else if (p.type === 'task_complete' && turn?.spans) {
        const s = turn.spans.find((s) => s.track === 'model');
        if (s) s.ttftMs = p.time_to_first_token_ms;
      }
    } else if (agy) {
      native = r.conversation_id || native;
      if (k === 'USER_INPUT') prompt(r.content);
      else if (k === 'PLANNER_RESPONSE' || k === 'CHECKPOINT') {
        model = k === 'CHECKPOINT' ? 'CHECKPOINT' : r.model || 'unknown';
        llm(String(r.step_index ?? step), r.usage || r, r.thinking, r.content);
        for (const c of r.tool_calls || []) tool(c.name, c.args, c.id);
      } else if (k === 'GENERIC' || k === 'ERROR_MESSAGE')
        result(r.content, r.call_id, k === 'ERROR_MESSAGE');
      else if (k === 'SYSTEM_MESSAGE') prompt(r.content, true);
    } else if (dsh) {
      if (r.seq != null) {
        if (seen.has(r.seq)) continue;
        seen.add(r.seq);
      }
      if (k === 'session') native = r.id || native;
      if (k === 'request/context') model = p.model;
      if (k === 'session/title') title = p.title;
      if (k === 'user/message') prompt(p.content);
      if (k === 'system/message' || k === 'developer/message') prompt(m.content, true);
      if (k === 'assistant/message') {
        const parts: Raw[] = Array.isArray(m.content) ? m.content : [m.content];
        llm(
          String(r.seq),
          p.usage,
          parts
            .filter((x) => /reason|think/.test(x?.type))
            .map(text)
            .join(''),
          parts
            .filter((x) => !/reason|think|tool/.test(x?.type))
            .map(text)
            .join(''),
        );
      }
      if (k === 'tool/call') tool(p.name, p.arguments, p.callId);
      if (k === 'tool/result') result(m.content, m.callId || m.toolCallId);
    } else if (buddy) {
      const provider = r.providerData || {},
        key = provider.conversationRequestId || r.conversationRequestId || r.id;
      model = provider.model || r.model || model;
      if (k === 'message' && r.role === 'user') prompt(r.content);
      else if (k === 'function_call_result') result(r.output, r.callId, r.status === 'error');
      else if (k === 'reasoning' || k === 'function_call' || r.role === 'assistant') {
        llm(
          key,
          m.usage || r.usage,
          k === 'reasoning' ? r.content : null,
          k === 'message' ? r.content : null,
        );
        if (k === 'function_call') tool(r.name, r.arguments, r.callId);
      }
    } else if (k === 'assistant' || k === 'user') {
      model = m.model || model;
      const parts: Raw[] = Array.isArray(m.content)
        ? m.content
        : [{ type: 'text', text: m.content }];
      if (k === 'assistant')
        llm(
          r.requestRef || m.id || r.uuid,
          m.usage,
          parts
            .filter((x: Raw) => x.type === 'thinking')
            .map(text)
            .join(''),
          parts
            .filter((x: Raw) => x.type === 'text')
            .map(text)
            .join(''),
        );
      else {
        const user = parts.filter((x: Raw) => x.type !== 'tool_result');
        if (user.length) prompt(user, r.isMeta === true, r.uuid);
      }
      for (const x of parts)
        if (x.type === 'tool_use') tool(x.name, x.input, x.id);
        else if (x.type === 'tool_result') result(x.content, x.tool_use_id, x.is_error);
    }
  }
  if (done && (await done) !== 0) throw Error('Invalid zstd stream');
  if (!turns.length) return;
  const info = meta.sessions.get(native);
  cwd ||= info?.cwd || 'unknown/' + native;
  parent ||= info?.parent || '';
  const spans = turns.flatMap((t) => t.spans),
    modelSpans = spans.filter((s) => s.track === 'model');
  if (!modelSpans.some((s) => s.tokens)) for (const [s, t] of fallback) s.tokens = t;
  modelTiming(turns);
  for (const t of turns) t.tokens = sum(t.spans.map((s) => s.tokens || tokens()));
  const first = turns[0].startMs,
    last = Math.max(...turns.map((t) => t.endMs)),
    sessionId = id(device.deviceId, harness, native);
  const header: SessionHeader = {
    sessionId,
    deviceId: device.deviceId,
    deviceName: device.displayName,
    harness,
    originator,
    sourceInfo: classify(harness, originator, !!info?.orcaId),
    role: review ? 'reviewer' : parent ? 'coder' : 'standalone',
    projectId: '',
    projectName: '',
    cwd,
    gitBranch: branch,
    title: sessionTitle(turns, native, info?.title || title, guardian),
    models: [...new Set(modelSpans.map((s) => s.model || 'unknown'))],
    startMs: first,
    endMs: last,
    primaryDate: dateOf(first),
    wallDurationMs: last - first,
    activeDurationMs: 0,
    turnCount: turns.length,
    modelCallCount: modelSpans.length,
    toolCallCount: calls.size,
    subcallCount: 0,
    tokens: sum(turns.map((t) => t.tokens)),
    childSessionIds: [],
    fileChanges: files,
  };
  return {
    detail: { header, turns },
    blobs,
    native,
    parent,
    reads,
    orcaId: info?.orcaId,
  };
}
export type Parsed = NonNullable<Awaited<ReturnType<typeof parse>>>;
