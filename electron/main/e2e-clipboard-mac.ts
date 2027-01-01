// e2e 专用(macOS):经 osascript(JXA)按 NSPasteboard 原样保存 / 比较 / 还原系统剪贴板 —— 每个条目、每个有数据的类型的
// 原始字节。Electron 写回会改变条目 / 类型,见 e2e-clipboard-guard.ts。BDD: src/__tests__/e2e-clipboard-guard/
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { NativeClipboardStore } from './e2e-clipboard-guard';

// 保存:dir/manifest.json = 每个条目的类型列表;dir/<条目>-<类型序号> = 字节。没有数据的类型(系统按需换算的)不存。
// 还原:输出跳过的不可还原类型(JSON 数组);比较:与保存的一致,或与去掉不可还原类型后要还原成的样子一致。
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
  const saved = manifest().map((types, i) => ({ types, data: types.map((t, j) => $.NSData.dataWithContentsOfFile(file(i, j))) }));
  const matches = (items, want) => items.length === want.length && items.every((it, i) =>
    JSON.stringify(it.types) === JSON.stringify(want[i].types) && it.data.every((d, j) => d.isEqualToData(want[i].data[j])));
  // 指向已不存在的文件的引用(文件 URL / 文件名列表):写回后系统读回时丢掉,只有它的条目整个消失 → 不可还原,跳过并记下
  const exists = (p) => !p.isNil() && $.NSFileManager.defaultManager.fileExistsAtPath(p);
  const str = (d) => $.NSString.alloc.initWithDataEncoding(d, $.NSUTF8StringEncoding);
  const missing = (t, d) => {
    if (t === 'public.file-url') {
      const u = $.NSURL.URLWithString(str(d));
      return u.isNil() ? [] : exists(u.path) ? [] : [ObjC.unwrap(u.path) || ObjC.unwrap(u.absoluteString)];
    }
    if (t === 'NSFilenamesPboardType') {
      const list = ObjC.deepUnwrap($.NSPropertyListSerialization.propertyListWithDataOptionsFormatError(d, 0, null, null));
      return Array.isArray(list) ? list.filter((p) => !exists($(p))) : [];
    }
    return [];
  };
  // 要还原成的样子:去掉不可还原的类型;条目因此一个类型都不剩 → 留下引用路径的文本(不把剪贴板清空)
  const skipped = [];
  const wanted = () => saved.map((it) => {
    const out = { types: [], data: [] }, gone = [];
    it.types.forEach((t, j) => {
      const paths = missing(t, it.data[j]);
      if (paths.length > 0) { skipped.push(t + ' ' + paths.join(', ')); gone.push(...paths); } else { out.types.push(t); out.data.push(it.data[j]); }
    });
    if (out.types.length === 0 && gone.length > 0) {
      out.types.push('public.utf8-plain-text');
      out.data.push($([...new Set(gone)].join('\n')).dataUsingEncoding($.NSUTF8StringEncoding));
    }
    return out;
  }).filter((it) => it.types.length > 0);
  if (mode === 'same') {
    const items = current();
    return String(matches(items, saved) || matches(items, wanted()));
  }
  if (mode === 'restore') {
    const want = wanted();
    const write = (items) => {
      pb.clearContents;
      const objs = items.map((w) => {
        const it = $.NSPasteboardItem.alloc.init;
        w.types.forEach((t, j) => it.setDataForType(w.data[j], t));
        return it;
      });
      return objs.length === 0 || pb.writeObjects($(objs));
    };
    if (!write(want)) {
      // 写不进(含平台私有类型)→ 退回标准类型,不留空剪贴板
      const STANDARD = ['public.utf8-plain-text', 'public.rtf', 'public.html', 'public.png', 'public.tiff', 'public.url', 'public.file-url'];
      const std = want.map((w) => {
        const keep = w.types.map((t, j) => [t, w.data[j]]).filter(([t]) => STANDARD.includes(t));
        w.types.filter((t) => !STANDARD.includes(t)).forEach((t) => skipped.push(t));
        return { types: keep.map(([t]) => t), data: keep.map(([, d]) => d) };
      }).filter((w) => w.types.length > 0);
      if (std.length === 0 || !write(std)) throw new Error('writeObjects failed');
    }
    // 退出前在本进程读回一次:写完直接退出时系统偶发丢条目 / 类型(多个文件约三成只剩一部分;同 e2e 夹具)。只读写入的类型:
    // 在写入进程里读系统派生的类型(如 public.utf16-external-plain-text)会把换算结果固化进剪贴板,与保存的不再一致
    const items = pb.pasteboardItems;
    for (let i = 0; i < (items.isNil() ? 0 : items.count); i++) {
      const it = items.objectAtIndex(i);
      for (let j = 0; j < it.types.count; j++) {
        const t = ObjC.unwrap(it.types.objectAtIndex(j));
        if (want.some((w) => w.types.includes(t))) it.dataForType(t);
      }
    }
    return JSON.stringify(skipped);
  }
  throw new Error('unknown mode ' + mode);
}`;

const run = promisify(execFile);
const args = (mode: string, dir: string) => ['-l', 'JavaScript', '-e', JXA, mode, dir];
const TIMEOUT = 15_000;

/**
 * baseDir:快照目录的父目录(主进程传 userData)。e2e 强杀进程(kill -9)时 dispose 不跑,建在 userData 下随用例的 userData
 * 一并删除;此前建在系统临时目录,每次强杀留下一个 continuo-e2e-clip-XXXXXX。
 */
export function createMacClipboardStore(baseDir: string): NativeClipboardStore {
  const dir = mkdtempSync(path.join(baseDir, 'continuo-e2e-clip-'));
  return {
    // 同步:安装后测试可能立刻写剪贴板,保存须先完成
    save: () => void execFileSync('osascript', args('save', dir), { timeout: TIMEOUT, stdio: 'ignore' }),
    same: async () => (await run('osascript', args('same', dir), { timeout: TIMEOUT })).stdout.trim() === 'true',
    restore: async () => JSON.parse((await run('osascript', args('restore', dir), { timeout: TIMEOUT })).stdout) as string[],
    dispose: () => rmSync(dir, { recursive: true, force: true }),
  };
}
