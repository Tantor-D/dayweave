import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  existsSync,
  rmSync,
  readdirSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import type {
  Bootstrap,
  Assignments,
  DeviceRecord,
  SelfContainedSessionDetail,
  SessionHeader,
} from '../../shared/contracts.js';
import { projected, type Projections } from '../compiler/attribution.js';
import type { Fact } from '../compiler/facts.js';
import { clean, id } from '../ingestion/security.js';
export const safe = (s: string) => {
  if (!/^[\w.-]+$/.test(s) || s === '.' || s === '..') throw Error('Invalid archive id');
  return s;
};
export const agentFile = (s: string) =>
  'agents/' + (/^[\w-]+$/.test(s) && s !== 'index' ? s : id(s)) + '.json';
export const sessionFile = (date: string, sid: string) =>
  'daily/' + safe(date) + '/sessions/' + safe(sid);
export const metaFile = (h: SessionHeader) =>
  'state/sessions/' +
  safe(h.deviceId.replace(/[^\w.-]/g, '_')) +
  '/' +
  safe(h.sessionId) +
  '.meta.json';
export const pack = (data: unknown) => zstdCompressSync(Buffer.from(JSON.stringify(data)));
export const unpack = (b: Buffer) => JSON.parse(zstdDecompressSync(b).toString());
export class FileArchiveStore {
  stage() {
    return new FileArchiveStore(join(this.root, 'state', 'stage-' + randomUUID()));
  }
  discard() {
    if (!/stage-[a-f0-9-]{36}$/.test(this.root)) throw Error('Not staging');
    rmSync(this.root, { recursive: true, force: true });
  }
  publish(stage: FileArchiveStore, h: SessionHeader) {
    const base = sessionFile(h.primaryDate, h.sessionId);
    for (const suffix of ['.blobs.json.zst', '.json']) {
      const file = join(this.root, base + suffix),
        temp = join(stage.root, base + suffix);
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      if (existsSync(temp)) renameSync(temp, file);
      else if (suffix !== '.json') this.remove(base + suffix);
    }
  }
  constructor(public root: string) {}
  read<T>(path: string, fallback?: T): T {
    const file = join(this.root, path);
    if (!existsSync(file) && fallback !== undefined) return fallback;
    return path.endsWith('.zst')
      ? unpack(readFileSync(file))
      : JSON.parse(readFileSync(file, 'utf8'));
  }
  write(path: string, value: unknown) {
    const file = join(this.root, path),
      tmp = file + '.' + randomUUID() + '.tmp';
    mkdirSync(dirname(file), { mode: 0o700, recursive: true });
    const data = clean(value);
    writeFileSync(tmp, path.endsWith('.zst') ? pack(data) : JSON.stringify(data), {
      mode: 0o600,
      flag: 'wx',
    });
    renameSync(tmp, file);
  }
  remove(path: string) {
    rmSync(join(this.root, path), { force: true });
  }
  facts() {
    const dir = join(this.root, 'state/sessions');
    return existsSync(dir)
      ? readdirSync(dir, { recursive: true, encoding: 'utf8' })
          .filter((f) => f.endsWith('.meta.json'))
          .sort()
          .map((f) => this.read<Fact>('state/sessions/' + f))
      : [];
  }
  assignments() {
    return this.read<Assignments>('config/assignments.json', { bots: {}, sessions: {} });
  }
  projectedFacts() {
    return projected(this.facts(), this.read<Projections>('state/attributions.json', {}));
  }
  devices() {
    return this.read<DeviceRecord[]>('config/devices.json', []);
  }
  bootstrap(): Bootstrap {
    return {
      assignments: this.assignments(),
      dailyIndex: this.read('daily/index.json', []),
      projectsIndex: this.read('projects/index.json', []),
      agentsIndex: this.read('agents/index.json', {
        models: [],
        harnesses: [],
      }),
      devices: this.devices(),
      projectAliases: this.read('config/project-aliases.json', {}),
      syncState: this.read('state/sync.json', {
        generatedAt: '',
        parsed: 0,
        skipped: 0,
        errors: [],
        rawBytes: 0,
        sessionCount: 0,
      }),
    };
  }
  detail(h: SessionHeader) {
    return this.read<SelfContainedSessionDetail>(sessionFile(h.primaryDate, h.sessionId) + '.json');
  }
  save(detail: SelfContainedSessionDetail, blobs?: Record<string, string>) {
    const h = detail.header,
      path = sessionFile(h.primaryDate, h.sessionId);
    if (blobs && Object.keys(blobs).length) this.write(path + '.blobs.json.zst', blobs);
    this.write(path + '.json', detail);
    if (blobs && !Object.keys(blobs).length) this.remove(path + '.blobs.json.zst');
  }
}
