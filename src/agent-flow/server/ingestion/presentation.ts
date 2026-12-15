import type { SessionTurn } from '../../shared/contracts.js';
import { json } from './metadata.js';
import { redact } from './security.js';

const guardianPrompt =
  /^The following is the Codex agent history whose request action you are assessing/i;
function guardianAction(prompt: string) {
  const raw = prompt.split('Planned action JSON:').at(-1)!.split('>>> APPROVAL REQUEST END')[0];
  const action = json(raw.trim());
  const command = action?.command;
  return (
    (Array.isArray(command) ? command.at(-1) : command) ||
    action?.justification ||
    action?.tool ||
    '操作审核'
  );
}

export function promptTitle(value: string) {
  const dispatch = value.split(/^=== TASK ===\s*$/m);
  const body = dispatch
    .at(-1)!
    .trim()
    .replace(/<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder>/gi, '')
    .trim();
  const wrapped = body.match(/<(USER_REQUEST|user_query)>([\s\S]*?)(?:<\/\1>|$)/i);
  if (/^<(?:system-reminder|image\s)/i.test(body) && !wrapped) return '';
  if (/^You are working inside Orca/i.test(body))
    return body.match(/^(?:#+\s+|(?:Task|Subject):\s*)(.+)$/im)?.[1] || '';
  if (
    /^(?:You are (?:Codex|Antigravity)|# AGENTS\.md|<skills_instructions>|<environment_context>|<permissions instructions>|<SYSTEM_MESSAGE>)/i.test(
      body,
    ) &&
    !wrapped
  )
    return '';
  const request = wrapped?.[2] || body;
  for (const line of request.split('\n')) {
    const s = line
      .trim()
      .replace(/^(?:#+\s+|(?:Task|Subject):\s*)/i, '')
      .trim();
    if (
      s &&
      !/^(?:\[Orca:|Your (?:coordinator's Orca session ID|task ID|Orca session ID)|<\/?[\w-]+>|=== |You are (?:Codex|Antigravity|working inside Orca))/i.test(
        s,
      )
    )
      return s;
  }
  return '';
}

export function sessionTitle(
  turns: SessionTurn[],
  fallback: string,
  explicit = '',
  guardian = false,
) {
  const prompts = turns.flatMap((t) =>
    t.blocks.filter((b) => b.kind === 'user' || b.kind === 'handoff'),
  );
  const first = prompts[0]?.text.trim() || '';
  if (guardian || guardianPrompt.test(first))
    return redact('Guardian 安全审批 · ' + guardianAction(first))
      .replace(/\s+/g, ' ')
      .slice(0, 150);
  let title = promptTitle(explicit);
  for (const b of prompts) {
    if (title) break;
    title = promptTitle(b.text);
  }
  return redact(title || fallback).slice(0, 150);
}

export function modelTiming(turns: SessionTurn[]) {
  for (const t of turns) {
    const thinking = new Set(t.blocks.filter((b) => b.kind === 'thinking').map((b) => b.blockId));
    for (const s of t.spans) {
      if (s.track !== 'model') continue;
      const reasoning = s.tokens?.reasoning || 0,
        visible = s.tokens?.outputVisible || 0;
      const ratio = reasoning / (reasoning + visible || 1);
      // Earlier archives synthesized thinkingMs by rounding the token share.
      const estimated =
        s.thinkingRatio === ratio && s.thinkingMs === Math.round(s.durationMs * ratio);
      s.thinkingRatio =
        !estimated && s.thinkingMs && s.durationMs > 0
          ? s.thinkingMs / s.durationMs
          : s.ttftMs && s.durationMs > 0 && (reasoning || thinking.has(s.blockId))
            ? Math.max(0.18, Math.min(0.82, s.ttftMs / s.durationMs))
            : ratio;
      if (estimated) delete s.thinkingMs;
      s.outputMs = s.durationMs - Math.round(s.durationMs * s.thinkingRatio);
    }
  }
}
