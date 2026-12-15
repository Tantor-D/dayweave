import {
  dateOf,
  midnight,
  sum,
  tokens,
  type SessionHeader,
  type ProjectRef,
  type TokenBuckets,
  type FileChange,
  type SelfContainedSessionDetail,
} from '../../shared/contracts.js';
export interface Slice {
  project?: ProjectRef;
  date: string;
  startMs: number;
  endMs: number;
  model: string;
  tokens: TokenBuckets;
  turns: number;
  tools: string[];
  ttft: number[];
  files: FileChange[];
}
export interface Fact {
  header: SessionHeader;
  slices: Slice[];
  native: string;
  parent: string;
  orcaId?: string;
  reads: FileChange[];
  repo: string;
  root: string;
  canonical?: string;
}
export function distill({ turns, header }: SelfContainedSessionDetail) {
  const slices: Slice[] = [];
  for (const turn of turns) {
    let last: Slice | undefined;
    let model = turn.spans.find((s) => s.model)?.model || 'unknown';
    for (const s of turn.spans) {
      model = s.model || model;
      let start = s.startMs;
      const end = s.endMs;
      if (end - start > 180000 && s.track === 'tool') start = end;
      do {
        const date = dateOf(start),
          stop = Math.min(end, midnight(date) + 86400000);
        if (!last || last.date !== date || last.model !== model || start - last.endMs > 180000) {
          const begin =
            last && last.date === date && start - last.endMs <= 180000 ? last.endMs : start;
          last = {
            date,
            startMs: begin,
            endMs: begin,
            model,
            tokens: tokens(),
            turns: s === turn.spans[0] ? 1 : 0,
            tools: [],
            ttft: [],
            files: [],
          };
          slices.push(last);
        }
        last.endMs = Math.max(last.endMs, stop);
        if (start === s.startMs || (start === end && s.durationMs > 180000)) {
          if (s.tokens) last.tokens = sum([last.tokens, s.tokens]);
          if (s.track === 'tool') last.tools.push(s.toolName || 'unknown');
          if (s.ttftMs != null) last.ttft.push(s.ttftMs);
        }
        start = stop;
      } while (start < end);
    }
  }
  for (const f of header.fileChanges) {
    const a = slices.find((s) => s.startMs <= f.timestampMs && s.endMs >= f.timestampMs);
    a?.files.push(f);
  }
  return slices;
}
export function union(rows: { startMs: number; endMs: number }[]) {
  let end = 0,
    total = 0;
  for (const r of [...rows].sort((a, b) => a.startMs - b.startMs)) {
    total += Math.max(0, r.endMs - Math.max(end, r.startMs));
    end = Math.max(end, r.endMs);
  }
  return total;
}
