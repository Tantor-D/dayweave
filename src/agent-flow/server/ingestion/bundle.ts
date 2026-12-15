import { createZstdCompress, createZstdDecompress } from 'node:zlib';
import { Readable } from 'node:stream';
import { createInterface } from 'node:readline';
import { Sync, device } from '../sync.js';
import type { Fact } from '../compiler/facts.js';
import { sessionFile } from '../store/index.js';
import { id } from './security.js';
import { distill } from '../compiler/facts.js';
import type { SelfContainedSessionDetail } from '../../shared/contracts.js';
import { hostname } from 'node:os';

interface Entry {
  fact: Fact;
  detail: SelfContainedSessionDetail;
  blobs: Record<string, string>;
}
export class BundleTransport {
  constructor(private sync: Sync) {}
  export(deviceId: string) {
    const store = this.sync.store,
      d = store.devices().find((x) => x.deviceId === deviceId);
    if (!d) throw Error('Unknown device');
    const facts = store.facts().filter((f) => f.header.deviceId === deviceId);
    const nativeById = new Map(facts.map((f) => [f.header.sessionId, f.native]));
    function* frames() {
      yield '{"version":1,"slug":"' + id(hostname(), deviceId) + '","sessions":[\n';
      for (const [i, fact] of facts.entries()) {
        const h = fact.header;
        yield (i ? ',' : '') +
          JSON.stringify({
            fact: {
              ...fact,
              parent: nativeById.get(h.parentSessionId || '') || fact.parent,
            },
            detail: store.detail(h),
            blobs: store.read(sessionFile(h.primaryDate, h.sessionId) + '.blobs.json.zst', {}),
          }) +
          '\n';
      }
      yield ']}\n';
    }
    const output = createZstdCompress();
    const framesStream = Readable.from(frames());
    framesStream.on('error', (e) => output.destroy(e));
    return framesStream.pipe(output);
  }
  async import(input: Readable) {
    const stage = this.sync.store.stage();
    try {
      const store = this.sync.store,
        devices = store.devices(),
        facts = new Map(store.facts().map((f) => [f.header.sessionId, f])),
        changed = new Set<string>(),
        dirty = new Set<string>();
      let key = '',
        complete = false;
      const decoder = createZstdDecompress();
      decoder.on('error', () => {});
      input.on('error', (e) => decoder.destroy(e));
      for await (const line of createInterface({
        input: input.pipe(decoder),
      })) {
        if (!key) {
          const prefix = JSON.parse(line + ']}');
          if (prefix.version !== 1 || !/^[a-zA-Z0-9_-]{1,64}$/.test(prefix.slug))
            throw Error('Invalid bundle');
          key = 'bundle:' + prefix.slug;
          continue;
        }
        if (line === ']}') {
          complete = true;
          continue;
        }
        if (complete) throw Error('Trailing data');
        const { fact, detail, blobs }: Entry = JSON.parse(line.replace(/^,/, ''));
        const h = detail.header,
          old = h.deviceId;
        h.sessionId = id(key, h.harness, fact.native);
        h.deviceId = key;
        h.deviceName = key;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(h.primaryDate)) throw Error('Invalid session date');
        if (fact.repo.startsWith(old + ':')) fact.repo = key + fact.repo.slice(old.length);
        h.parentSessionId = undefined;
        h.childSessionIds = [];
        h.subcallCount = 0;
        delete fact.orcaId;
        for (const turn of detail.turns) {
          for (const span of turn.spans) {
            delete span.childSessionId;
            delete span.childSessionDate;
          }
          for (const block of turn.blocks) delete block.childSessionLink;
        }
        fact.header = h;
        fact.slices = distill(detail);
        for (const s of facts.get(h.sessionId)?.slices || []) dirty.add(s.date);
        facts.set(h.sessionId, fact);
        changed.add(h.sessionId);
        stage.save(detail, blobs);
      }
      if (!complete) throw Error('Incomplete bundle');
      const d = device(key, key);
      d.lastSyncAt = new Date().toISOString();
      d.status = 'offline';
      for (const sid of changed) store.publish(stage, facts.get(sid)!.header);
      this.sync.compile(
        [...facts.values()],
        [...devices.filter((x) => x.deviceId !== key), d],
        changed,
        dirty,
      );
      store.write('state/sync.json', {
        ...store.bootstrap().syncState,
        sessionCount: facts.size,
      });
      return d;
    } finally {
      stage.discard();
    }
  }
}
