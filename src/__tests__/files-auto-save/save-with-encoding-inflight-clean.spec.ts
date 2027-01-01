// @vitest-environment jsdom
// BDD: files-auto-save / 通过编码保存不走「保存时已变干净」捷径(边界审计第 180 轮)
// r180a:「通过编码保存」(saveFile 带 opts.encoding)读盘比对在途时,tab 被还原 / 另存为覆盖成干净的(基线已换)→
// saveFileNow 按「没有要保存的」返回成功:既没按所选编码写盘,也没把所选编码记到 tab(调用方 saveWithEncoding 拿到 ok 直接返回)
// → 用户选的编码被静默丢掉。显式选了编码时不应走这条「已变干净」的捷径。
import { beforeEach, expect, it, vi } from 'vitest';
import { useEditorStore } from '../../stores/editor.store';
import { saveFile } from '../../panels/Editor/editor-file-actions';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/w/zz180a/a.ts';
const disk = new Map<string, string>();
const writes: string[] = [];
let gates: Array<() => void> = [];
let gated = false;
const fs = {
  readFile: vi.fn(async (p: string) => {
    const snap = disk.get(p);
    if (gated) await new Promise<void>((r) => gates.push(r));
    return snap === undefined ? ({ ok: false, code: 'FS_NOT_FOUND', message: 'x' } as const) : ({ ok: true, data: snap } as const);
  }),
  writeFile: vi.fn(async (p: string, c: string, o?: { encoding?: string }) => {
    disk.set(p, c);
    writes.push(`${p}=${c}@${o?.encoding ?? 'utf8'}`);
    return { ok: true, data: undefined } as const;
  }),
};

/**
 * tab 被换成磁盘内容并变干净(外部同步的重载 / 另存为覆盖到它)。「还原文件」自第 188 轮起先等在途的保存结束,不再构成这个时序
 *(见 editor-revert-file/revert-during-inflight-save.spec.ts)。
 */
const reloadedFromDisk = (content: string): void =>
  useEditorStore.getState().reloadFromDisk(A, content, undefined, { discardChanges: true });

beforeEach(() => {
  disk.clear();
  writes.length = 0;
  gates = [];
  gated = false;
  disk.set(A, 'orig');
  useEditorStore.setState({
    tabs: [{ id: A, filePath: A, content: 'mine', originalContent: 'orig', dirty: true }],
    activeTabId: A,
  });
});

it('通过编码保存的读盘在途时 tab 被还原成干净的 → 不应静默成功(要么按所选编码写,要么把失败交回调用方)', async () => {
  gated = true;
  disk.set(A, 'theirs-1'); // 第三方改盘:保存的读盘读到它
  const saving = saveFile(A, { fs: fs as never }, { encoding: 'utf16le' });
  await Promise.resolve();
  await Promise.resolve();
  expect(gates.length).toBe(1);
  disk.set(A, 'theirs-2');
  gated = false;
  reloadedFromDisk('theirs-2');
  gates[0]!();
  const r = await saving;
  const wroteChosen = writes.some((w) => w.endsWith('@utf16le'));
  // 现状:r.ok === true 且没有任何写盘(tab 的编码也没变)
  expect(r.ok && !wroteChosen).toBe(false);
});

it('对照:不带编码的保存同一时序 → 成功、不写盘(tab 已与磁盘一致)', async () => {
  gated = true;
  disk.set(A, 'theirs-1');
  const saving = saveFile(A, { fs: fs as never });
  await Promise.resolve();
  await Promise.resolve();
  disk.set(A, 'theirs-2');
  gated = false;
  reloadedFromDisk('theirs-2');
  gates[0]!();
  expect((await saving).ok).toBe(true);
  expect(writes).toEqual([]);
});
