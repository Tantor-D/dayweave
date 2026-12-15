import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, globSync } from 'node:fs';
import { join, basename } from 'node:path';
export function json(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}
function rows(file: string, q: string): Record<string, any>[] {
  if (!existsSync(file)) return [];
  let db;
  try {
    db = new DatabaseSync(file, { open: true, readOnly: true });
    return db.prepare(q).all();
  } catch {
    return [];
  } finally {
    db?.close();
  }
}
export const validHost = (h: string) => /^[a-z0-9_][a-z0-9_.@:-]*$/i.test(h);
export interface Link {
  from: string;
  to: string;
  dispatchId: string;
  timestampMs: number;
  taskTitle?: string;
  briefPreview?: string;
  verdictPreview?: string;
}
export function metadata(home: string) {
  const root = join(home, 'Library/Application Support/orca'),
    profile = join(root, 'profiles/local-default/profile-state.db');
  const hosts = new Set<string>(),
    names = new Map<string, string>(),
    repos = new Map<string, string>(),
    paths = new Map<string, string>(),
    sessions = new Map<
      string,
      { cwd?: string; title?: string; parent?: string; orcaId?: string }
    >(),
    links: Link[] = [];
  try {
    for (const m of readFileSync(join(home, '.ssh/config'), 'utf8').matchAll(
      /^[ \t]*Host[ \t=]+([^#\n]+)/gim,
    ))
      for (const h of m[1].trim().split(/\s+/)) if (validHost(h)) hosts.add(h);
  } catch {}
  for (const table of ['profile_state_documents', 'profile_state_document_parts'])
    for (const r of rows(
      profile,
      'select domain,payload from ' +
        table +
        " where domain in ('repos','workspaceLineageByChildKey','sshTargets','folderWorkspaces') order by domain",
    )) {
      const d = json(r.payload);
      if (!d) continue;
      if (r.domain === 'sshTargets') {
        for (const t of d) {
          const h = t.configHost || [t.username, t.host].filter(Boolean).join('@');
          if (validHost(h)) hosts.add(h);
        }
      } else if (r.domain === 'workspaceLineageByChildKey') {
        for (const k of Object.keys(d)) {
          const p = repos.get(d[k].repoId || k.split('::')[0].split(':').pop());
          if (p) paths.set(k.split('::').pop()!, p);
        }
      } else
        for (const t of Object.values<any>(d))
          if (t.path) {
            repos.set(t.id, t.path);
            if (
              typeof t.displayName === 'string' &&
              t.displayName.trim() &&
              !t.displayName.includes('/')
            )
              names.set(t.path, t.displayName.trim());
            paths.set(basename(t.path), t.path);
          }
    }
  for (const file of [
    join(home, '.gemini/antigravity/conversation_summaries.db'),
    ...globSync(join(root, 'agy-sessions/*/conversation_summaries.db')),
  ])
    for (const r of rows(
      file,
      'select conversation_id,title,workspace_uris,parent_conversation_id from conversation_summaries',
    )) {
      const uri =
        json(r.workspace_uris)?.[0] ||
        (r.workspace_uris?.startsWith('[') ? undefined : r.workspace_uris?.split('\n')[0]);
      let cwd;
      try {
        cwd = decodeURIComponent(uri.replace(/^file:\/\//, ''));
      } catch {}
      sessions.set(r.conversation_id, {
        cwd,
        title: r.title,
        parent: r.parent_conversation_id,
      });
    }
  for (const r of rows(
    join(root, 'agent-session-domain.db'),
    'select session_id,record_json from agent_session_records',
  )) {
    const d = json(r.record_json),
      w = d?.location?.workspaceId || '';
    for (const { handle: h } of d?.providerHandleChain || []) {
      const native = h?.nativeId || h?.threadId || h?.sessionId;
      if (native) {
        const prev = sessions.get(native);
        sessions.set(native, {
          ...prev,
          orcaId: r.session_id,
          title: d.conversationName?.trim() || d.providerConversationTitle?.trim() || prev?.title,
          cwd: prev?.cwd || w.split('::')[1] || repos.get(w.split(':')[1]),
        });
      }
    }
  }
  const db = join(root, 'orchestration.db');
  const replies = new Map(
    rows(
      db,
      "select from_handle,substr(body,1,400) as body from messages where type='worker_done' order by created_at",
    ).map((r) => [r.from_handle, r.body]),
  );
  for (const r of rows(
    db,
    'select d.id,creator_orca_session_id,assignee_orca_session_id,assignee_handle,dispatched_at,task_title,substr(spec,1,500) as brief from dispatch_contexts d left join tasks t on t.id=d.task_id',
  )) {
    if (r.creator_orca_session_id && r.assignee_orca_session_id)
      links.push({
        from: r.creator_orca_session_id.replace(/^orca_session_id:/, ''),
        to: r.assignee_orca_session_id.replace(/^orca_session_id:/, ''),
        dispatchId: r.id,
        timestampMs: Number(r.dispatched_at) || Date.parse(r.dispatched_at) || 0,
        taskTitle: r.task_title,
        briefPreview: r.brief,
        verdictPreview: replies.get(r.assignee_handle),
      });
  }
  const tasks = new Map(links.filter((l) => l.taskTitle?.trim()).map((l) => [l.to, l.taskTitle]));
  for (const info of sessions.values())
    if (info.orcaId) info.title = tasks.get(info.orcaId) || info.title;
  return { names, hosts, paths, sessions, links };
}
export type Metadata = ReturnType<typeof metadata>;
