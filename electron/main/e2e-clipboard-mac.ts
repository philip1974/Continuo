// e2e 专用(macOS):经 osascript(JXA)按 NSPasteboard 原样保存 / 比较 / 还原系统剪贴板 —— 每个条目、每个有数据的类型的
// 原始字节。Electron 写回会改变条目 / 类型,见 e2e-clipboard-guard.ts。BDD: src/__tests__/e2e-clipboard-guard/
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { NativeClipboardStore } from './e2e-clipboard-guard';

// 保存:dir/manifest.json = 每个条目的类型列表;dir/<条目>-<类型序号> = 字节。没有数据的类型(系统按需换算的)不存。
const JXA = String.raw`ObjC.import('AppKit');
function run(argv) {
  const mode = argv[0], dir = argv[1];
  const pb = $.NSPasteboard.generalPasteboard;
  const file = (i, j) => dir + '/' + i + '-' + j;
  const current = () => {
    const items = pb.pasteboardItems, out = [];
    const n = items.isNil() ? 0 : items.count;
    for (let i = 0; i < n; i++) {
      const it = items.objectAtIndex(i), types = [], data = [];
      for (let j = 0; j < it.types.count; j++) {
        const t = ObjC.unwrap(it.types.objectAtIndex(j)), d = it.dataForType(t);
        if (!d.isNil()) { types.push(t); data.push(d); }
      }
      if (types.length > 0) out.push({ types, data });
    }
    return out;
  };
  const manifest = () => JSON.parse(ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(dir + '/manifest.json', $.NSUTF8StringEncoding, null)));
  if (mode === 'save') {
    const items = current();
    items.forEach((it, i) => it.data.forEach((d, j) => { if (!d.writeToFileAtomically(file(i, j), true)) throw new Error('write failed'); }));
    if (!$(JSON.stringify(items.map((it) => it.types))).writeToFileAtomicallyEncodingError(dir + '/manifest.json', true, $.NSUTF8StringEncoding, null)) throw new Error('write failed');
    return 'saved';
  }
  const saved = manifest();
  if (mode === 'same') {
    const items = current();
    return String(items.length === saved.length && items.every((it, i) =>
      JSON.stringify(it.types) === JSON.stringify(saved[i]) && it.data.every((d, j) => d.isEqualToData($.NSData.dataWithContentsOfFile(file(i, j))))));
  }
  if (mode === 'restore') {
    pb.clearContents;
    const objs = saved.map((types, i) => {
      const it = $.NSPasteboardItem.alloc.init;
      types.forEach((t, j) => it.setDataForType($.NSData.dataWithContentsOfFile(file(i, j)), t));
      return it;
    });
    if (objs.length > 0 && !pb.writeObjects($(objs))) throw new Error('writeObjects failed');
    return 'restored';
  }
  throw new Error('unknown mode ' + mode);
}`;

const run = promisify(execFile);
const args = (mode: string, dir: string) => ['-l', 'JavaScript', '-e', JXA, mode, dir];
const TIMEOUT = 15_000;

export function createMacClipboardStore(): NativeClipboardStore {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'continuo-e2e-clip-'));
  return {
    // 同步:安装后测试可能立刻写剪贴板,保存须先完成
    save: () => void execFileSync('osascript', args('save', dir), { timeout: TIMEOUT, stdio: 'ignore' }),
    same: async () => (await run('osascript', args('same', dir), { timeout: TIMEOUT })).stdout.trim() === 'true',
    restore: async () => void (await run('osascript', args('restore', dir), { timeout: TIMEOUT })),
    dispose: () => rmSync(dir, { recursive: true, force: true }),
  };
}
