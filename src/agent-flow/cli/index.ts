import { resolve, join } from 'node:path';
import { Store } from '../../server/store.ts';
import { FileArchiveStore } from '../server/store/index.js';
import { migrate } from './migrate.js';
import { Sync } from '../server/sync.js';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { BundleTransport } from '../server/ingestion/bundle.js';

const [op, arg, file] = process.argv.slice(2);
const dataDir = resolve(process.env.WORKBENCH_DATA_DIR ?? 'data');
if (
  op === 'reindex' ||
  (op === 'migrate' && arg) ||
  (op === 'sync' && (!arg || arg === '--force')) ||
  (op === 'export' && file) ||
  (op === 'import' && arg)
) {
  const workbench = await Store.open({
    dataDir,
    localDir: resolve(process.env.WORKBENCH_LOCAL_DIR ?? '.local'),
  });
  try {
    const sync = new Sync(new FileArchiveStore(join(dataDir, 'agent-flow')));
    const bundle = new BundleTransport(sync);
    if (op === 'migrate' || op === 'reindex') {
      if (op === 'migrate') console.log(migrate(resolve(arg), dataDir));
      const facts = sync.store.facts();
      const dates = new Set(facts.flatMap((f) => f.slices.map((s) => s.date)));
      sync.reindex(facts, undefined, dates);
      console.log('已重建归属索引', sync.store.bootstrap().projectsIndex.length);
    } else if (op === 'export') {
      await pipeline(bundle.export(arg), createWriteStream(file, { mode: 0o600, flags: 'wx' }));
    } else if (op === 'import') console.log(await bundle.import(createReadStream(arg)));
    else console.log(await sync.run({ force: arg === '--force' }));
  } finally {
    await workbench.close();
  }
} else
  throw Error(
    'npm run agent-flow -- migrate DIR | reindex | sync [--force] | export DEVICE FILE.json.zst | import FILE.json.zst',
  );
