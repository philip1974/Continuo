// BDD: e2e-clipboard-guard —— 仅 CONTINUO_E2E 下启动快照系统剪贴板、退出时被改过就写回(README)。
import { describe, expect, it } from 'vitest';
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
