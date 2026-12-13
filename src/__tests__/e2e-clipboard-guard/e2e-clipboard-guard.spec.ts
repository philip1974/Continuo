// BDD: e2e-clipboard-guard —— 仅 CONTINUO_E2E 下启动快照系统剪贴板、退出时被改过就写回(README)。
import { describe, expect, it, vi } from 'vitest';
import { installE2eClipboardGuard, type GuardedClipboard, type GuardedItem } from '../../../electron/main/e2e-clipboard-guard';

type Entry = Record<string, unknown>;
const item = (entry: Entry): GuardedItem & { entry: Entry } => ({
  entry,
  types: Object.keys(entry),
  getType: async (t) => entry[t],
});

/** 假剪贴板:内容 = 条目列表;writeRejects 中的类型写入时整体失败(模拟平台私有格式写不回)。 */
function fakeClipboard(init: Entry[], writeRejects: readonly string[] = []) {
  let items = init.map(item);
  const calls: string[] = [];
  const cb: GuardedClipboard<ReturnType<typeof item>> = {
    read: async () => items,
    write: async (next) => {
      const types = next.flatMap((i) => i.types);
      calls.push(`write:${types.join(',')}`);
      if (types.some((t) => writeRejects.includes(t))) throw new Error('unsupported');
      items = next;
    },
    clear: () => {
      calls.push('clear');
      items = [];
    },
  };
  return { cb, calls, content: () => items.map((i) => i.entry), set: (e: Entry[]) => (items = e.map(item)) };
}

const blob = (s: string, type = 'text/plain') => new Blob([s], { type });
const text = async (entries: Entry[]) =>
  Promise.all(entries.map(async (e) => Object.fromEntries(await Promise.all(Object.entries(e).map(async ([t, v]) => [t, v instanceof Blob ? await v.text() : v])))));

describe('非 E2E:不安装,不碰剪贴板', () => {
  it.each([{}, { CONTINUO_E2E: '0' }, { CONTINUO_E2E: '' }])('env %o', (env) => {
    const touched: string[] = [];
    const cb = new Proxy({} as GuardedClipboard<ReturnType<typeof item>>, {
      get: (_t, k) => {
        touched.push(String(k));
        return () => undefined;
      },
    });
    expect(installE2eClipboardGuard(env, cb, item)).toBeNull();
    expect(touched).toEqual([]);
  });
});

describe('E2E:退出时还原', () => {
  it('被测试改写 → 一次写回快照的全部类型', async () => {
    const f = fakeClipboard([{ 'text/plain': blob('user text'), 'text/html': blob('<b>u</b>', 'text/html'), 'image/png': blob('PNG', 'image/png') }]);
    const restore = installE2eClipboardGuard({ CONTINUO_E2E: '1' }, f.cb, item)!;
    await Promise.resolve();
    f.set([{ 'text/plain': blob('sentinel from e2e') }]);
    f.calls.length = 0;
    await restore();
    expect(f.calls).toEqual(['write:text/plain,text/html,image/png']);
    expect(await text(f.content())).toEqual([{ 'text/plain': 'user text', 'text/html': '<b>u</b>', 'image/png': 'PNG' }]);
  });

  it('没被改过 → 什么都不写', async () => {
    const f = fakeClipboard([{ 'text/plain': blob('user'), 'web custom': blob('x') }]);
    const restore = installE2eClipboardGuard({ CONTINUO_E2E: '1' }, f.cb, item)!;
    await restore();
    expect(f.calls).toEqual([]);
  });

  it('文本相同、类型变了也算改过', async () => {
    const f = fakeClipboard([{ 'text/plain': blob('same') }]);
    const restore = installE2eClipboardGuard({ CONTINUO_E2E: '1' }, f.cb, item)!;
    await Promise.resolve();
    f.set([{ 'text/plain': blob('same'), 'web application/x-continuo-editor': blob('{}') }]);
    await restore();
    expect(await text(f.content())).toEqual([{ 'text/plain': 'same' }]);
  });

  it('含写不回的平台私有类型 → 退回只写标准类型', async () => {
    const f = fakeClipboard([{ 'text/plain': blob('user'), 'public.file-url': blob('file:///x') }], ['public.file-url']);
    const restore = installE2eClipboardGuard({ CONTINUO_E2E: '1' }, f.cb, item)!;
    await Promise.resolve();
    f.set([{ 'text/plain': blob('sentinel') }]);
    f.calls.length = 0;
    await restore();
    expect(f.calls).toEqual(['write:text/plain,public.file-url', 'write:text/plain']);
    expect(await text(f.content())).toEqual([{ 'text/plain': 'user' }]);
  });

  // 第一百零一轮审计 A 组 2:Finder 复制的文件引用,Electron 读出 text/uri-list(派生)+ 原始格式;两样都写回,macOS 由原始格式
  // 再派生一份文件 URL,读回成两条
  const RAW = 'electron application/osclipboard;format="NSFilenamesPboardType"';
  it('有平台原始格式 → 不写派生的 text/uri-list,读回与快照一致', async () => {
    const f = fakeClipboard([{ 'text/plain': blob('a.txt'), 'text/uri-list': blob('file:///a.txt'), [RAW]: blob('<plist/>') }]);
    // 模拟 macOS:写入原始格式时由它派生 text/uri-list(另写了 text/uri-list 就多一条)
    const write = f.cb.write;
    f.cb.write = async (next) => {
      await write(next);
      f.set(
        next.map(({ entry }) =>
          RAW in entry ? { ...entry, 'text/uri-list': blob(['file:///a.txt', ...('text/uri-list' in entry ? ['file:///a.txt'] : [])].join('\r\n')) } : entry,
        ),
      );
    };
    const restore = installE2eClipboardGuard({ CONTINUO_E2E: '1' }, f.cb, item)!;
    await Promise.resolve();
    f.set([{ 'text/plain': blob('sentinel') }]);
    f.calls.length = 0;
    await restore();
    expect(f.calls).toEqual([`write:text/plain,${RAW}`]);
    expect(await text(f.content())).toEqual([{ 'text/plain': 'a.txt', [RAW]: '<plist/>', 'text/uri-list': 'file:///a.txt' }]);
  });

  it('写回后读回与快照不同 → 退回只写标准类型(含 text/uri-list)', async () => {
    const f = fakeClipboard([{ 'text/plain': blob('a.txt'), 'text/uri-list': blob('file:///a.txt'), [RAW]: blob('<plist/>') }]);
    // 模拟平台接受写入但丢掉原始格式
    const write = f.cb.write;
    f.cb.write = async (next) => {
      await write(next);
      f.set(next.map(({ entry }) => Object.fromEntries(Object.entries(entry).filter(([t]) => t !== RAW))));
    };
    const restore = installE2eClipboardGuard({ CONTINUO_E2E: '1' }, f.cb, item)!;
    await Promise.resolve();
    f.set([{ 'text/plain': blob('sentinel') }]);
    f.calls.length = 0;
    await restore();
    expect(f.calls).toEqual([`write:text/plain,${RAW}`, 'write:text/plain,text/uri-list']);
    expect(await text(f.content())).toEqual([{ 'text/plain': 'a.txt', 'text/uri-list': 'file:///a.txt' }]);
  });

  // 第三百二十八轮审计:macOS 上经 Electron 写回会改变条目 / 类型(单张 PNG 变成两条两张图、HTML 被加 <meta charset>、
  // 文本 + 文件 + PNG 的图片丢失),而 clipboard.read() 只看得到第一条,比对发现不了 → 有平台原样存取时只用它
  /** same:依次返回的比对结果(用完后一直是最后一个)。 */
  function fakeNative(opts: { same?: readonly boolean[]; saveThrows?: boolean; skipped?: readonly string[] } = {}) {
    const calls: string[] = [];
    const seq = [...(opts.same ?? [false, true])];
    const store = {
      save: () => {
        calls.push('save');
        if (opts.saveThrows) throw new Error('osascript failed');
      },
      same: async () => {
        calls.push('same');
        return seq.length > 1 ? seq.shift()! : seq[0]!;
      },
      restore: async () => {
        calls.push('restore');
        return opts.skipped ?? [];
      },
      dispose: () => {
        calls.push('dispose');
      },
    };
    return { calls, factory: () => store };
  }

  it('有平台原样存取 → 安装时同步保存;被改过就原样还原,不经 Electron 读写', async () => {
    const f = fakeClipboard([{ 'text/plain': blob('user') }]);
    const n = fakeNative();
    const restore = installE2eClipboardGuard({ CONTINUO_E2E: '1' }, f.cb, item, n.factory)!;
    expect(n.calls).toEqual(['save']);
    f.set([{ 'text/plain': blob('sentinel') }]);
    await restore();
    expect(n.calls).toEqual(['save', 'same', 'restore', 'same', 'dispose']);
    expect(f.calls).toEqual([]);
  });

  // 实测 macOS 含 public.file-url 的剪贴板写入后,另一进程读回偶发少一个文件 URL(一到三成)
  it('原样写回后读回仍不同 → 再写,至多 5 次', async () => {
    const twice = fakeNative({ same: [false, false, true] });
    await installE2eClipboardGuard({ CONTINUO_E2E: '1' }, fakeClipboard([]).cb, item, twice.factory)!();
    expect(twice.calls).toEqual(['save', 'same', 'restore', 'same', 'restore', 'same', 'dispose']);
    const never = fakeNative({ same: [false] });
    await installE2eClipboardGuard({ CONTINUO_E2E: '1' }, fakeClipboard([]).cb, item, never.factory)!();
    expect(never.calls.filter((c) => c === 'restore')).toHaveLength(5);
  });

  // 第一百零四轮审计:第 5 次写后不再读回比对,还原不完整时无人知晓
  it('第 5 次写后也读回比对;仍不同 → 记下', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const never = fakeNative({ same: [false] });
      await installE2eClipboardGuard({ CONTINUO_E2E: '1' }, fakeClipboard([]).cb, item, never.factory)!();
      expect(never.calls).toEqual(['save', 'same', ...Array<string[]>(5).fill(['restore', 'same']).flat(), 'dispose']);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('still differs after 5 restores'));
    } finally {
      warn.mockRestore();
    }
  });

  // 第一百零四轮审计:指向已删除文件的文件引用写回后被系统丢掉 → 平台层跳过它们(不清空剪贴板),守护记下跳过了什么
  it('平台层跳过了不可还原的类型 → 记下一次', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const n = fakeNative({ same: [false, false, true], skipped: ['public.file-url /gone/a.txt'] });
      await installE2eClipboardGuard({ CONTINUO_E2E: '1' }, fakeClipboard([]).cb, item, n.factory)!();
      expect(n.calls.filter((c) => c === 'restore')).toHaveLength(2);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('cannot be restored'), ['public.file-url /gone/a.txt']);
    } finally {
      warn.mockRestore();
    }
  });

  it('有平台原样存取且没被改过 → 不还原', async () => {
    const f = fakeClipboard([{ 'text/plain': blob('user') }]);
    const n = fakeNative({ same: [true] });
    const restore = installE2eClipboardGuard({ CONTINUO_E2E: '1' }, f.cb, item, n.factory)!;
    await restore();
    expect(n.calls).toEqual(['save', 'same', 'dispose']);
    expect(f.calls).toEqual([]);
  });

  it('平台原样保存失败 → 退回 Electron 快照 / 还原', async () => {
    const f = fakeClipboard([{ 'text/plain': blob('user') }]);
    const n = fakeNative({ saveThrows: true });
    const restore = installE2eClipboardGuard({ CONTINUO_E2E: '1' }, f.cb, item, n.factory)!;
    await Promise.resolve();
    f.set([{ 'text/plain': blob('sentinel') }]);
    await restore();
    expect(n.calls).toEqual(['save', 'dispose']);
    expect(await text(f.content())).toEqual([{ 'text/plain': 'user' }]);
  });

  it('创建平台存取就失败(如建临时目录失败)→ 同样退回 Electron,不抛出', async () => {
    const f = fakeClipboard([{ 'text/plain': blob('user') }]);
    const restore = installE2eClipboardGuard({ CONTINUO_E2E: '1' }, f.cb, item, () => {
      throw new Error('mkdtemp failed');
    })!;
    await Promise.resolve();
    f.set([{ 'text/plain': blob('sentinel') }]);
    await restore();
    expect(await text(f.content())).toEqual([{ 'text/plain': 'user' }]);
  });

  it('非 E2E 不创建平台存取', () => {
    const n = fakeNative();
    let created = false;
    expect(installE2eClipboardGuard({}, fakeClipboard([]).cb, item, () => ((created = true), n.factory()))).toBeNull();
    expect(created).toBe(false);
  });

  it('快照时剪贴板为空 → 退出时清空', async () => {
    const f = fakeClipboard([]);
    const restore = installE2eClipboardGuard({ CONTINUO_E2E: '1' }, f.cb, item)!;
    await Promise.resolve();
    f.set([{ 'text/plain': blob('sentinel') }]);
    await restore();
    expect(f.calls).toEqual(['clear']);
    expect(f.content()).toEqual([]);
  });
});
