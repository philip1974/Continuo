// e2e 专用(仅 CONTINUO_E2E=1):启动时快照系统剪贴板,退出时若被改过就写回,e2e 不在用户剪贴板里留下测试数据。
// 不用内存桩:原生 ⌘C / ⌘X / ⌘V 由 Chromium 直接读写系统剪贴板,无法重定向。BDD: src/__tests__/e2e-clipboard-guard/

/** Electron 45 `clipboard` / `ClipboardItem` 用到的部分(W3C 风格异步 API)。 */
export interface GuardedItem {
  readonly types: readonly string[];
  getType(type: string): Promise<unknown>;
}
export interface GuardedClipboard<I extends GuardedItem> {
  read(): Promise<I[]>;
  write(items: I[]): Promise<void>;
  clear(): void;
}

/** 写不回全部类型时(平台私有格式)退回这些标准类型。 */
const STANDARD_TYPES = ['text/plain', 'text/html', 'text/rtf', 'image/png', 'electron application/bookmark'];

type Entry = Record<string, unknown>;
interface Snapshot {
  readonly entries: Entry[];
  /** 比较用:类型 + 内容字节 / JSON。 */
  readonly key: string;
}

async function snapshot(cb: GuardedClipboard<GuardedItem>): Promise<Snapshot> {
  const entries: Entry[] = [];
  const parts: string[] = [];
  for (const item of await cb.read()) {
    const entry: Entry = {};
    for (const type of item.types) {
      const value = await item.getType(type).catch(() => undefined);
      if (value === undefined) continue;
      entry[type] = value;
      const bytes = value instanceof Blob ? Buffer.from(await value.arrayBuffer()).toString('base64') : JSON.stringify(value);
      parts.push(`${type}\u0000${bytes}`);
    }
    if (Object.keys(entry).length > 0) entries.push(entry);
    parts.push('\u0001');
  }
  return { entries, key: parts.join('\u0002') };
}

/**
 * 非 E2E 返回 null,什么都不做(不读剪贴板)。E2E:立即快照,返回退出时调用的还原函数(没被改过就不写)。
 * makeItem:用一组 类型 → 内容 构造可写回的条目(主进程传 `new ClipboardItem(...)`)。
 */
export function installE2eClipboardGuard<I extends GuardedItem>(
  env: Readonly<Record<string, string | undefined>>,
  cb: GuardedClipboard<I>,
  makeItem: (entry: Entry) => I,
): (() => Promise<void>) | null {
  if (env['CONTINUO_E2E'] !== '1') return null;
  const saved = snapshot(cb);
  return async () => {
    const before = await saved;
    if ((await snapshot(cb)).key === before.key) return;
    if (before.entries.length === 0) {
      cb.clear();
      return;
    }
    // 一次写入,多类型并存(分次写会互相清掉)。
    try {
      await cb.write(before.entries.map(makeItem));
    } catch {
      const standard = before.entries
        .map((e) => Object.fromEntries(Object.entries(e).filter(([t]) => STANDARD_TYPES.includes(t))))
        .filter((e) => Object.keys(e).length > 0);
      if (standard.length > 0) await cb.write(standard.map(makeItem));
      else cb.clear();
    }
  };
}
