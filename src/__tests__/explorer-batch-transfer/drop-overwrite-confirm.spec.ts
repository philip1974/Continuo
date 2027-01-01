// 外部(Finder)文件 drop 遇同名:写入前探测目标目录,同名文件先问「替换 / 跳过 / 取消」,不再静默覆盖(丢数据)。
// 对齐 VSCode ExternalFileImport / getFileOverwriteConfirm。判重与唯一名 picker 同一套大小写 + NFC 折叠。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry } from '../../lib/fs/types';
import { setLocale } from '../../i18n';
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';

const h = vi.hoisted(() => ({ notifyError: vi.fn() }));
vi.mock('@/notifications/notify', () => ({ notify: { error: h.notifyError } }));

import {
  dropForeignFilesInto,
  type OverwriteChoice,
} from '../../panels/Explorer/batch-transfer';

function itemsOf(names: string[], dirs: readonly string[] = []): DataTransferItemList {
  const arr = names.map((name) => ({
    kind: 'file',
    type: '',
    getAsFile: () => new File([new Uint8Array([1])], name),
    webkitGetAsEntry: () => ({ isDirectory: dirs.includes(name), name }),
  }));
  return Object.assign(arr, { length: arr.length }) as unknown as DataTransferItemList;
}

const entry = (name: string, extra: Partial<FileEntry> = {}): FileEntry => ({
  path: `/work/${name}`,
  name,
  isDirectory: false,
  ...extra,
});

function makeFs(existing: FileEntry[] | { fail: true }) {
  return {
    listDir: vi.fn(async () =>
      'fail' in existing
        ? { ok: false as const, code: 'FS_DENIED', message: 'denied' }
        : { ok: true as const, data: existing },
    ),
    writeBinary: vi.fn(async () => ({ ok: true as const, data: undefined })),
  };
}

const written = (fs: ReturnType<typeof makeFs>) =>
  fs.writeBinary.mock.calls.map((c) => (c as unknown as [string])[0]);

beforeEach(() => h.notifyError.mockReset());
afterEach(() => setLocale('en'));
// 大小写折叠是 macOS / Windows 口径(Linux 大小写敏感,见 dest-picker-case-insensitive.spec.ts)
pinNavigatorPlatform('MacIntel');

describe('dropForeignFilesInto · 同名确认', () => {
  it('目标目录无同名 → 不询问,全部写入', async () => {
    const fs = makeFs([entry('other.txt')]);
    const confirm = vi.fn(async (_names: readonly string[], _canSkip: boolean): Promise<OverwriteChoice> => 'cancel');
    await dropForeignFilesInto(itemsOf(['a.txt', 'b.txt']), '/work', fs, vi.fn(), confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(written(fs)).toEqual(['/work/a.txt', '/work/b.txt']);
  });

  it('判同名按磁盘真实子项(不套默认排除表):拖入 .git / Thumbs.db 与目录里被隐藏的同名文件冲突照样询问', async () => {
    const fs = makeFs([entry('.git')]);
    const confirm = vi.fn(async (_names: readonly string[], _canSkip: boolean): Promise<OverwriteChoice> => 'cancel');
    await dropForeignFilesInto(itemsOf(['.git']), '/work', fs, vi.fn(), confirm);
    expect(fs.listDir).toHaveBeenCalledWith('/work', expect.objectContaining({ exclude: [] }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(fs.writeBinary).not.toHaveBeenCalled();
  });

  it('同名(大小写 + NFC 折叠)→ 先询问并列出冲突名;取消 → 一个都不写', async () => {
    const fs = makeFs([entry('Readme.md'), entry('café.txt')]);
    const confirm = vi.fn(async (_names: readonly string[], _canSkip: boolean): Promise<OverwriteChoice> => 'cancel');
    const refresh = vi.fn();
    await dropForeignFilesInto(
      itemsOf(['README.md', 'café.txt', 'new.txt']),
      '/work',
      fs,
      refresh,
      confirm,
    );
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0]).toEqual([['README.md', 'café.txt'], true]);
    expect(fs.writeBinary).not.toHaveBeenCalled();
    expect(h.notifyError).not.toHaveBeenCalled();
  });

  it('拖入 Finder 给的 NFD 名、目录已有同形 NFC 名 → 照样询问;替换 → 按 NFC 名写入(不归非法名失败)', async () => {
    const fs = makeFs([entry('café.txt')]);
    const confirm = vi.fn(async (_names: readonly string[], _canSkip: boolean): Promise<OverwriteChoice> => 'replace');
    await dropForeignFilesInto(itemsOf(['café.txt']), '/work', fs, vi.fn(), confirm);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(written(fs)).toEqual(['/work/café.txt']);
    expect(h.notifyError).not.toHaveBeenCalled();
  });

  it('替换 → 全部写入(含同名项)', async () => {
    const fs = makeFs([entry('a.txt')]);
    await dropForeignFilesInto(itemsOf(['a.txt', 'b.txt']), '/work', fs, vi.fn(), async () => 'replace');
    expect(written(fs)).toEqual(['/work/a.txt', '/work/b.txt']);
  });

  it('跳过 → 只写不冲突的项,同名的原文件不动', async () => {
    const fs = makeFs([entry('a.txt')]);
    await dropForeignFilesInto(itemsOf(['a.txt', 'b.txt']), '/work', fs, vi.fn(), async () => 'skip');
    expect(written(fs)).toEqual(['/work/b.txt']);
    expect(h.notifyError).not.toHaveBeenCalled();
  });

  it('全部同名 → canSkip=false(跳过与取消等价,不提供)', async () => {
    const fs = makeFs([entry('a.txt')]);
    const confirm = vi.fn(async (_names: readonly string[], _canSkip: boolean): Promise<OverwriteChoice> => 'cancel');
    await dropForeignFilesInto(itemsOf(['a.txt']), '/work', fs, vi.fn(), confirm);
    expect(confirm.mock.calls[0]).toEqual([['a.txt'], false]);
  });

  it('同批多个同名文件只列一次', async () => {
    const fs = makeFs([entry('a.txt')]);
    const confirm = vi.fn(async (_names: readonly string[], _canSkip: boolean): Promise<OverwriteChoice> => 'cancel');
    await dropForeignFilesInto(itemsOf(['a.txt', 'A.txt']), '/work', fs, vi.fn(), confirm);
    expect(confirm.mock.calls[0]![0]).toEqual(['a.txt']);
  });

  it('与同名文件夹冲突 → 不提供替换(不能用文件替换文件夹),该项归失败提示,其余照写', async () => {
    const fs = makeFs([entry('src', { isDirectory: true })]);
    const confirm = vi.fn(async (_names: readonly string[], _canSkip: boolean): Promise<OverwriteChoice> => 'replace');
    await dropForeignFilesInto(itemsOf(['src', 'b.txt']), '/work', fs, vi.fn(), confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(written(fs)).toEqual(['/work/b.txt']);
    expect(h.notifyError).toHaveBeenCalledTimes(1);
    // 错误码不进正文(unified-toast-notification T12),经 { code } 进 title / data-code
    const [text, opts] = h.notifyError.mock.calls[0]! as [string, { code?: string }];
    expect(text).toContain('  src: ');
    expect(text).not.toContain('FS_EEXIST');
    expect(opts).toEqual({ code: 'FS_EEXIST' });
  });

  it('批量失败多种错误码 → 正文每项一行且不含错误码,code 为去重后的各码(按出现顺序)', async () => {
    const fs = makeFs([entry('src', { isDirectory: true }), entry('lib', { isDirectory: true })]);
    fs.writeBinary.mockResolvedValue({ ok: false, code: 'FS_DENIED', message: 'denied' } as never);
    const confirm = vi.fn(async (_names: readonly string[], _canSkip: boolean): Promise<OverwriteChoice> => 'replace');
    await dropForeignFilesInto(itemsOf(['src', 'lib', 'b.txt']), '/work', fs, vi.fn(), confirm);
    expect(h.notifyError).toHaveBeenCalledTimes(1);
    const [text, opts] = h.notifyError.mock.calls[0]! as [string, { code?: string }];
    const lines = text.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines.slice(1).map((l) => l.split(':')[0])).toEqual(['  src', '  lib', '  b.txt']);
    expect(text).not.toMatch(/FS_EEXIST|FS_DENIED/);
    expect(opts).toEqual({ code: 'FS_EEXIST, FS_DENIED' });
  });

  it('同名项是指向目录的符号链接 → 按可替换处理(替换的是链接本身)', async () => {
    const fs = makeFs([entry('link', { isDirectory: true, isSymlink: true })]);
    const confirm = vi.fn(async (_names: readonly string[], _canSkip: boolean): Promise<OverwriteChoice> => 'replace');
    await dropForeignFilesInto(itemsOf(['link']), '/work', fs, vi.fn(), confirm);
    expect(confirm.mock.calls[0]![0]).toEqual(['link']);
    expect(written(fs)).toEqual(['/work/link']);
  });

  it('目标目录读不到(无法判断同名)→ 不写入(fail-closed)并提示', async () => {
    setLocale('zh');
    const fs = makeFs({ fail: true });
    const confirm = vi.fn(async (_names: readonly string[], _canSkip: boolean): Promise<OverwriteChoice> => 'replace');
    await dropForeignFilesInto(itemsOf(['a.txt']), '/work', fs, vi.fn(), confirm);
    expect(fs.writeBinary).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(h.notifyError).toHaveBeenCalledTimes(1);
    // 第 226 轮:提示带目标文件夹名(此前只有「拒绝访问」),同资源管理器读目录失败的句式
    expect(h.notifyError).toHaveBeenCalledWith('无法读取「work」：拒绝访问', { code: 'FS_DENIED' });
  });
});

// VSCode ExternalFileImport:explorer.autoOpenDroppedFile(默认开)—— 过滤后只导入一项且是文件 → 常驻打开。
describe('dropForeignFilesInto · 只导入一个文件时打开它', () => {
  it('单个文件写入成功 → 打开该文件', async () => {
    const fs = makeFs([]);
    const open = vi.fn();
    await dropForeignFilesInto(itemsOf(['a.txt']), '/work', fs, vi.fn(), async () => 'cancel', undefined, open);
    expect(open.mock.calls).toEqual([['/work/a.txt']]);
  });

  it('单个文件替换同名后 → 同样打开', async () => {
    const fs = makeFs([entry('a.txt')]);
    const open = vi.fn();
    await dropForeignFilesInto(itemsOf(['a.txt']), '/work', fs, vi.fn(), async () => 'replace', undefined, open);
    expect(open.mock.calls).toEqual([['/work/a.txt']]);
  });

  it('多个文件 / 文件 + 文件夹 / 只有文件夹 → 不打开', async () => {
    const open = vi.fn();
    await dropForeignFilesInto(itemsOf(['a.txt', 'b.txt']), '/work', makeFs([]), vi.fn(), async () => 'cancel', undefined, open);
    await dropForeignFilesInto(itemsOf(['a.txt', 'dir'], ['dir']), '/work', makeFs([]), vi.fn(), async () => 'cancel', undefined, open);
    await dropForeignFilesInto(itemsOf(['dir'], ['dir']), '/work', makeFs([]), vi.fn(), async () => 'cancel', undefined, open);
    expect(open).not.toHaveBeenCalled();
  });

  it('同名「跳过」后只剩一个文件 → 打开它;取消 / 写入失败 → 不打开', async () => {
    const open = vi.fn();
    await dropForeignFilesInto(itemsOf(['a.txt', 'b.txt']), '/work', makeFs([entry('a.txt')]), vi.fn(), async () => 'skip', undefined, open);
    expect(open.mock.calls).toEqual([['/work/b.txt']]);
    open.mockClear();
    await dropForeignFilesInto(itemsOf(['a.txt']), '/work', makeFs([entry('a.txt')]), vi.fn(), async () => 'cancel', undefined, open);
    const failing = makeFs([]);
    failing.writeBinary.mockImplementation(async () => ({ ok: false, code: 'FS_DENIED', message: 'denied' }) as never);
    await dropForeignFilesInto(itemsOf(['a.txt']), '/work', failing, vi.fn(), async () => 'cancel', undefined, open);
    expect(open).not.toHaveBeenCalled();
  });
});
