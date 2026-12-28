// @vitest-environment jsdom
// BDD: explorer-downgrade-compat / explorer.json 本身 JSON 损坏(旁挂 explorer-ext.json 完好,含各文件夹快照):读取只给 explorer.json
// 留 `.corrupt` 后按默认会话降级,旁挂文件根本不读;随后运行期第一次写盘(`loadExplorer() ?? defaultExplorerV3()` 再写)按默认会话
// 拆分出「无新增字段」→ 删掉旁挂文件。explorer.json.corrupt 里只有 0.2.15 认识的字段,按文件夹快照、窗口几何等新增字段不可找回。
// 期望:写盘之后旁挂文件原文仍可找回(旁挂文件仍在,或已留进 explorer-ext.json.corrupt)—— 与旁挂文件 JSON 损坏 / 合并后不合 schema、
// explorer.json 不合 schema 三支一致(都先留原文)。
// VSCode 依据:各项状态是 state.vscdb 里的独立键,坏一个键不会连带抹掉其它键。(边界审计第 269 轮)(边界审计第 269 轮)
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadExplorer, setRestoreAllWindowsOnLaunch, writeExplorerFile } from '../../../electron/main/persistence';
import { explorerExtFilePath } from '../../../electron/main/explorer-downgrade-compat';
import type { ExplorerPayloadV3 } from '../../../electron/shared/explorer-persistence-schema';

const SORT = { by: 'name', reverse: false } as const;

let dir = '';
let file = '';

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'explorer-json-corrupt-'));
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

describe('explorer.json 本身 JSON 损坏', () => {
  it('随后的写盘不让完好的旁挂文件(各文件夹快照)无痕消失', async () => {
    await writeExplorerFile(file, payload());
    const ext = explorerExtFilePath(file);
    const extRaw = await fs.readFile(ext, 'utf8');
    await fs.writeFile(file, '{"version": 3, "workspace": ');

    expect(await loadExplorer(file)).toBeNull();
    // 运行期写路径:读不到 → 默认会话,改一项后写盘
    await setRestoreAllWindowsOnLaunch(file, false);

    const surviving =
      (await fs.readFile(ext, 'utf8').catch(() => null)) ?? (await fs.readFile(`${ext}.corrupt`, 'utf8').catch(() => null));
    expect(surviving).toBe(extRaw);
  });
});
