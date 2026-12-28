// @vitest-environment jsdom
// BDD: explorer-downgrade-compat / explorer.json 本身 JSON 损坏,而旁挂 explorer-ext.json 此刻读不了(超过读端上限 / 权限):
//   读取对旁挂文件的读错误一律吞掉(当作「没有旁挂文件」)后按默认会话降级,随后运行期第一次写盘按默认会话拆分出「无新增字段」→
//   删掉旁挂文件,其中各文件夹快照 / 窗口新增字段无痕丢失(没有 explorer-ext.json.corrupt,原文件也没了)。
//   同一个读不了的旁挂文件在 explorer.json 完好时是 fail-closed(读取抛错、写入中止、磁盘原样保留,见 readExplorerExt 契约
//   「其它读错误 → 抛,当前态未知,不拿它当空覆盖」)。期望:写盘之后旁挂文件原文仍在(未被删)或已隔离留证(explorer-ext.json.corrupt)。
//   VSCode 依据:存储读不了时不拿空状态覆盖磁盘上的原文件;坏一项不会连带抹掉其它项。(边界审计第 270 轮)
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
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'explorer-json-corrupt-ext-unreadable-'));
  file = path.join(dir, 'explorer.json');
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

function payload(): ExplorerPayloadV3 {
  return {
    version: 3,
    workspace: { recentRoots: ['/ws', '/p1'] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    workspaceSnapshots: [
      {
        workspace: { root: '/p1' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: ['/p1/a.ts'], activePath: '/p1/a.ts' },
      },
    ],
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

async function sizeOf(p: string): Promise<number | null> {
  return (await fs.stat(p).catch(() => null))?.size ?? null;
}

describe('explorer.json 本身 JSON 损坏 + 旁挂文件读不了', () => {
  it('超过读端上限的旁挂文件不被随后的默认会话写盘删掉(原样保留或隔离留证)', async () => {
    await writeExplorerFile(file, payload());
    const ext = explorerExtFilePath(file);
    // 旁挂文件被撑过 16MiB 读端上限(尾部空白,JSON 仍有效)
    const extRaw = await fs.readFile(ext, 'utf8');
    await fs.writeFile(ext, extRaw + ' '.repeat(17 * 1024 * 1024));
    const bigSize = await sizeOf(ext);
    await fs.writeFile(file, '{"version": 3, "workspace": ');

    expect(await loadExplorer(file)).toBeNull();
    await setRestoreAllWindowsOnLaunch(file, false);

    const surviving = (await sizeOf(ext)) ?? (await sizeOf(`${ext}.corrupt`));
    expect(surviving).toBe(bigSize);
  });
});
