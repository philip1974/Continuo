// @vitest-environment jsdom
// BDD: explorer-downgrade-compat / 旁挂文件 explorer-ext.json 能解析但合并后不合 schema(例如按文件夹快照表里只有一项字段畸形)
// → 本次只用 explorer.json(同「字段值畸形」用例),但下一次写盘会按丢掉新增字段后的会话重写 / 删除旁挂文件:其余文件夹的快照、
// 编辑器组、窗口几何全部永久丢失。期望与同一读取路径的兄弟分支一致 —— JSON 损坏的旁挂文件、不合 schema 的 explorer.json
// 都先把原文留进 `.corrupt` 再继续;不合 schema 的旁挂文件同样须留原文(VSCode 坏一个状态键不会连带抹掉其它键,至少要可找回)。(边界审计第 268 轮)
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadExplorer, writeExplorerFile } from '../../../electron/main/persistence';
import { explorerExtFilePath } from '../../../electron/main/explorer-downgrade-compat';
import type { ExplorerPayloadV3 } from '../../../electron/shared/explorer-persistence-schema';

const SORT = { by: 'name', reverse: false } as const;

let dir = '';
let file = '';

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ext-schema-invalid-'));
  file = path.join(dir, 'explorer.json');
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

function folderSnapshot(root: string): NonNullable<ExplorerPayloadV3['workspaceSnapshots']>[number] {
  return {
    workspace: { root },
    explorer: { activePath: null, expandedPaths: [], sort: SORT },
    editor: { openFilePaths: [`${root}/a.ts`], activePath: `${root}/a.ts` },
  };
}

function payload(): ExplorerPayloadV3 {
  return {
    version: 3,
    workspace: { recentRoots: ['/ws', '/p1', '/p2', '/p3'] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    workspaceSnapshots: [folderSnapshot('/p1'), folderSnapshot('/p2'), folderSnapshot('/p3')],
    windows: [
      {
        windowSeq: 0,
        workspace: { root: '/ws' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: ['/ws/a.ts'], activePath: '/ws/a.ts' },
        windowState: { bounds: { x: 10, y: 20, width: 1200, height: 800 } },
      },
    ],
  };
}

describe('旁挂文件合并后不合 schema', () => {
  it('只有一份文件夹快照字段畸形 → 原文留进 explorer-ext.json.corrupt,下次写盘重建旁挂文件后仍可找回其余快照', async () => {
    await writeExplorerFile(file, payload());
    const ext = explorerExtFilePath(file);
    const json = JSON.parse(await fs.readFile(ext, 'utf8')) as {
      top: { workspaceSnapshots: { explorer: { sort: { by: string } } }[] };
    };
    json.top.workspaceSnapshots[2]!.explorer.sort.by = 'bogus';
    const raw = JSON.stringify(json);
    await fs.writeFile(ext, raw);

    const loaded = (await loadExplorer(file))!;
    // 本次只认 explorer.json(既有契约)
    expect(loaded.workspace.recentRoots).toEqual(['/ws', '/p1', '/p2', '/p3']);
    // 随后的正常写盘按此重写会话
    await writeExplorerFile(file, loaded);

    expect(await fs.readFile(`${ext}.corrupt`, 'utf8').catch(() => null)).toBe(raw);
  });
});
