import { globSync, createReadStream, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { validHost } from './metadata.js';
import type { DeviceRecord } from '../../shared/contracts.js';
export interface Source {
  path: string;
  size: number;
  mtimeMs: number;
  format: string;
}
export interface GitInfo {
  root: string;
  remote: string;
  branch: string;
}
export interface HostTransport {
  list(): Promise<Source[]>;
  streams(files: Source[]): AsyncIterable<[Source, Readable]>;
  git(paths: string[]): Promise<Record<string, GitInfo>>;
}
const patterns = [
  '.codex/sessions/*/*/*/*.jsonl',
  '.codex/archived_sessions/*.jsonl',
  '.tcodex/sessions/*/*/*/*.jsonl',
  ...['tclaude', 'claude', 'workbuddy', 'codebuddy'].map((k) => '.' + k + '/projects/*/*.jsonl'),
  '.dsh/sessions/*/*/session.v4.jsonl.zstd',
  ...['.gemini/antigravity', 'Library/Application Support/orca/agy-sessions/*'].flatMap((k) =>
    ['transcript_full', 'transcript'].map(
      (n) => k + '/brain/*/.system_generated/logs/' + n + '.jsonl',
    ),
  ),
];
function candidates(home: string, roots: string[] = []) {
  return [
    ...patterns.map((p) => join(home, p)),
    ...roots.flatMap((r) => [join(r, '**/*.jsonl'), join(r, '**/*.jsonl.zstd')]),
  ];
}
function select(files: Omit<Source, 'format'>[]) {
  const best = new Map<string, string>();
  for (const f of [...files].sort(
    (a, b) =>
      Number(b.path.endsWith('transcript_full.jsonl')) -
        Number(a.path.endsWith('transcript_full.jsonl')) || b.size - a.size,
  )) {
    if (!/\/transcript(_full)?\.jsonl$/.test(f.path)) continue;
    const conversation = f.path.split('/').at(-4)!;
    if (!best.has(conversation)) best.set(conversation, f.path);
  }
  return files
    .filter(
      (f) =>
        !f.path.match(/\/transcript(_full)?\.jsonl$/) ||
        best.get(f.path.split('/').at(-4)!) === f.path,
    )
    .map((f) => ({
      ...f,
      format:
        f.path.match(/\/\.(t?claude|t?codex|workbuddy|codebuddy|dsh)\//)?.[1] ||
        (/transcript(_full)?\.jsonl$/.test(f.path) ? 'agy' : 'codex'),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}
export class LocalHostTransport implements HostTransport {
  constructor(
    private home: string,
    private roots?: string[],
  ) {}
  async list() {
    return select(
      [...new Set(globSync(candidates(this.home, this.roots)))].flatMap((path) => {
        try {
          const { size, mtimeMs } = statSync(path);
          return [{ path, size, mtimeMs }];
        } catch {
          return [];
        }
      }),
    );
  }
  async *streams(files: Source[]): AsyncGenerator<[Source, Readable]> {
    for (const f of files) yield [f, createReadStream(f.path)];
  }
  async git(paths: string[]) {
    return Object.fromEntries(
      paths.map((cwd) => {
        function git(...args: string[]) {
          try {
            return execFileSync('git', ['--no-optional-locks', '-C', cwd, ...args], {
              encoding: 'utf8',
              timeout: 1500,
              stdio: ['ignore', 'pipe', 'ignore'],
            }).trim();
          } catch {
            return '';
          }
        }
        const root = git('rev-parse', '--path-format=absolute', '--git-common-dir').replace(
          /\/\.git$/,
          '',
        );
        return [
          cwd,
          {
            root,
            remote: root && git('config', '--get', 'remote.origin.url'),
            branch: root && git('branch', '--show-current'),
          },
        ];
      }),
    );
  }
}
const helper = `
import sys,json,os,glob,subprocess,shutil
op,items=json.load(sys.stdin)
if op=="list":
 out=[]
 for f in sorted(set(f for p in items for f in glob.iglob(os.path.expanduser(p),recursive=True))):
  try:
   st=os.stat(f)
   out.append(dict(path=f,size=st.st_size,mtimeMs=st.st_mtime_ns//1000000))
  except OSError: pass
 print(json.dumps(out))
elif op=="read":
 for p in items:
  with open(p["path"],"rb") as f:
   n=p["size"]
   while n:
    b=f.read(min(n,65536))
    if not b: raise EOFError()
    sys.stdout.buffer.write(b)
    n-=len(b)
elif op=="git":
 out={}
 for cwd in items:
  def git(*args):
   try:return subprocess.check_output(["git","--no-optional-locks","-C",cwd]+list(args),stderr=subprocess.DEVNULL,timeout=2).decode().strip()
   except Exception:return ""
  root=git("rev-parse","--git-common-dir")
  if root:root=os.path.abspath(os.path.join(cwd,root))
  out[cwd]=dict(root=root[:-5] if root.endswith("/.git") else root,remote=git("config","--get","remote.origin.url"),branch=git("rev-parse","--abbrev-ref","HEAD"))
 print(json.dumps(out))
else: print("true")
`;
export class SshHostTransport implements HostTransport {
  constructor(private device: DeviceRecord) {}
  private async *run(op: string, items: unknown[], timeout: number) {
    const host = this.device.hostAlias!;
    if (!validHost(host)) throw Error('Invalid host');
    const proc = spawn(
      'ssh',
      [
        '-T',
        '-oBatchMode=yes',
        '-oConnectTimeout=5',
        '-oServerAliveInterval=5',
        '-oServerAliveCountMax=1',
        '-oStrictHostKeyChecking=yes',
        '-oUpdateHostKeys=no',
        '-oClearAllForwardings=yes',
        host,
        'python3 -B -c \'import base64;exec(base64.b64decode("' +
          Buffer.from(helper).toString('base64') +
          '"))\'',
      ],
      { timeout, killSignal: 'SIGKILL' },
    );
    let err = '';
    proc.stderr.on('data', (c) => (err = (err + c).slice(-500)));
    proc.stdin.on('error', () => {});
    const done = new Promise((resolve) => {
      proc.on('error', (e) => {
        err = e.message;
        resolve(-1);
      });
      proc.on('close', resolve);
    });
    proc.stdin.end(JSON.stringify([op, items]));
    try {
      for await (const chunk of proc.stdout) yield chunk as Buffer;
      const code = await done;
      if (code !== 0) {
        const reason = err.trim().split('\n').at(-1)?.slice(0, 160);
        throw Error(
          code == null
            ? 'SSH timeout or disconnected'
            : 'SSH exit ' + code + (reason ? ' · ' + reason : ''),
        );
      }
    } finally {
      proc.kill();
    }
  }
  private async request(op: string, items: string[], ms: number) {
    const chunks = [];
    for await (const chunk of this.run(op, items, ms)) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString());
  }
  async probe() {
    if ((await this.request('probe', [], 6000)) !== true) throw Error('Invalid SSH probe response');
  }
  async list() {
    return select(await this.request('list', candidates('~', this.device.customRoots), 12000));
  }
  git(paths: string[]): Promise<Record<string, GitInfo>> {
    return this.request('git', paths, 30000);
  }
  async *streams(files: Source[]): AsyncGenerator<[Source, Readable]> {
    if (!files.length) return;
    const source = this.run('read', files, 300000);
    let rest: Buffer = Buffer.alloc(0);
    async function* take(n: number) {
      while (n) {
        if (!rest.length) {
          const chunk = await source.next();
          if (chunk.done) throw Error('Incomplete SSH transfer');
          rest = chunk.value;
        }
        const len = Math.min(n, rest.length);
        yield rest.subarray(0, len);
        rest = rest.subarray(len);
        n -= len;
      }
    }
    try {
      for (const f of files) yield [f, Readable.from(take(f.size))];
      await source.next();
    } finally {
      await source.return(undefined);
    }
  }
}
