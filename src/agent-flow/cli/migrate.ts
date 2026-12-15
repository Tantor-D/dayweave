import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  mkdirSync,
  copyFileSync,
  renameSync,
  rmSync,
  chmodSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { FileArchiveStore } from '../server/store/index.js';

const directories = ['config', 'devices', 'state', 'agents', 'projects', 'daily'];

function entries(dir: string): string[] {
  if (!lstatSync(dir).isDirectory()) throw Error('归档目录无效');
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((item) => {
      if (item.name.startsWith('.') || item.name.endsWith('.tmp') || item.name.startsWith('stage-'))
        return [];
      if (item.isDirectory()) return entries(join(dir, item.name)).map((f) => join(item.name, f));
      if (!item.isFile() || !/\.json(\.zst)?$/.test(item.name))
        throw Error('归档包含非常规文件或链接');
      return [item.name];
    })
    .sort();
}

export function migrate(source: string, dataDir: string) {
  const dest = join(dataDir, 'agent-flow');
  if (!existsSync(join(dataDir, 'workspace.json'))) throw Error('请先初始化工作台');
  if (existsSync(dest)) throw Error('目标归档已存在，未覆盖');
  const stage = mkdtempSync(join(dataDir, '.agent-flow-'));
  try {
    const files = directories.flatMap((dir) => entries(join(source, dir)).map((f) => join(dir, f)));
    for (const file of files) {
      const target = join(stage, file);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      copyFileSync(join(source, file), target);
      chmodSync(target, 0o600);
    }
    const archive = new FileArchiveStore(stage);
    const { dailyIndex, projectsIndex, syncState } = archive.bootstrap();
    const sessions = archive.facts().length;
    if (sessions !== syncState.sessionCount || !dailyIndex.length || !projectsIndex.length)
      throw Error('归档索引不完整');
    for (const file of files) {
      if (!readFileSync(join(source, file)).equals(readFileSync(join(stage, file))))
        throw Error('归档在复制期间发生变化');
    }
    if (existsSync(dest)) throw Error('目标归档已存在，未覆盖');
    renameSync(stage, dest);
    return {
      files: files.length,
      sessions,
      days: dailyIndex.length,
      projects: projectsIndex.length,
    };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
