// @vitest-environment jsdom
// BDD: explorer-downgrade-compat / explorer.json 是合法 JSON 但不合任何已知 schema(如更新版本写的 version 99),而旁挂 explorer-ext.json
//   此刻读不了(超过 16MiB 读端上限):同为「explorer.json 损坏」,JSON 损坏那一支已按「留证 / 隔离旁挂文件 → 按默认会话降级」处理;
//   schema 不合这一支却先经 readExplorerExt 读旁挂文件、读错误直接抛出 → loadExplorer 每次都抛,此后所有 explorer 写入(布局 / 设置 /
//   窗口段)都被中止,会话再也存不下来,除非用户手动删文件。
//   期望:与 JSON 损坏一支一致 —— loadExplorer 返回 null(按默认会话),随后的写入成功,旁挂文件原文仍在或已隔离成 .corrupt。
//   VSCode 依据:存储文件损坏时降级到默认状态继续工作并保留原文,而不是让之后的每次保存都失败。(边界审计第 271 轮)
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadExplorer, setRestoreAllWindowsOnLaunch } from '../../../electron/main/persistence';
import { explorerExtFilePath } from '../../../electron/main/explorer-downgrade-compat';

let dir = '';
let file = '';

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'explorer-json-schema-invalid-ext-unreadable-'));
  file = path.join(dir, 'explorer.json');
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function sizeOf(p: string): Promise<number | null> {
  return (await fs.stat(p).catch(() => null))?.size ?? null;
}

describe('explorer.json 不合 schema + 旁挂文件读不了', () => {
  it('按默认会话降级、写入不被永久中止,旁挂文件原样保留或隔离留证', async () => {
    await fs.writeFile(file, JSON.stringify({ version: 99, workspace: { recentRoots: ['/ws'] } }));
    const ext = explorerExtFilePath(file);
    await fs.writeFile(ext, `{"windows":[]}${' '.repeat(17 * 1024 * 1024)}`);
    const bigSize = await sizeOf(ext);

    await expect(loadExplorer(file)).resolves.toBeNull();
    await expect(setRestoreAllWindowsOnLaunch(file, false)).resolves.toBeUndefined();

    const surviving = (await sizeOf(ext)) ?? (await sizeOf(`${ext}.corrupt`));
    expect(surviving).toBe(bigSize);
  });
});
