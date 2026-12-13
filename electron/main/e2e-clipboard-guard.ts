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

/** 写不回全部类型、或写回后读回与快照不同时(平台私有格式)退回这些标准类型。 */
const STANDARD_TYPES = ['text/plain', 'text/html', 'text/rtf', 'text/uri-list', 'image/png', 'electron application/bookmark'];
/** Electron 读出的平台原始格式(macOS 的 NSFilenamesPboardType / dyn.* 等)。 */
const RAW_PREFIX = 'electron application/osclipboard;';

/**
 * 写回的一组类型:有平台原始格式时不写由它派生的 `text/uri-list` —— macOS 上原始格式(如 NSFilenamesPboardType)写回时
 * 系统再派生出文件 URL,两样都写,Finder 复制的文件引用读回成两份。
 */
function restorable(entry: Entry): Entry {
  if (!Object.keys(entry).some((t) => t.startsWith(RAW_PREFIX))) return entry;
  return Object.fromEntries(Object.entries(entry).filter(([t]) => t !== 'text/uri-list'));
}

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
    const typed: string[] = [];
    for (const type of item.types) {
      const value = await item.getType(type).catch(() => undefined);
      if (value === undefined) continue;
      entry[type] = value;
      const bytes = value instanceof Blob ? Buffer.from(await value.arrayBuffer()).toString('base64') : JSON.stringify(value);
      typed.push(`${type}\u0000${bytes}`);
    }
    if (Object.keys(entry).length > 0) entries.push(entry);
    // 按类型排序后比较:写回后平台列出类型的先后可能不同
    parts.push(...typed.sort(), '\u0001');
  }
  return { entries, key: parts.join('\u0002') };
}

const MAX_NATIVE_RESTORES = 5;

/** 平台层原样存取(每个条目、每个类型的原始字节);macOS 见 e2e-clipboard-mac.ts。 */
export interface NativeClipboardStore {
  /** 同步保存当前剪贴板;失败抛错。 */
  save(): void;
  /** 当前剪贴板与保存的是否一致(条目数、各条目类型、字节;不可还原的类型不计)。 */
  same(): Promise<boolean>;
  /** 写回;返回跳过的不可还原类型(如指向已删除文件的文件引用)。 */
  restore(): Promise<readonly string[]>;
  dispose(): void;
}

/**
 * 非 E2E 返回 null,什么都不做(不读剪贴板)。E2E:立即快照,返回退出时调用的还原函数(没被改过就不写)。
 * makeItem:用一组 类型 → 内容 构造可写回的条目(主进程传 `new ClipboardItem(...)`)。
 * native:平台层原样存取。有就只用它 —— 经 Electron 写回会改变条目 / 类型(macOS 上单张 PNG 变成两条、HTML 被 Chromium
 * 加 `<meta charset>`、文本 + 文件 + PNG 的图片丢失),而 `clipboard.read()` 只返回第一条,比对看不出;保存失败才退回 Electron。
 */
export function installE2eClipboardGuard<I extends GuardedItem>(
  env: Readonly<Record<string, string | undefined>>,
  cb: GuardedClipboard<I>,
  makeItem: (entry: Entry) => I,
  native?: () => NativeClipboardStore,
): (() => Promise<void>) | null {
  if (env['CONTINUO_E2E'] !== '1') return null;
  if (native) {
    let store: NativeClipboardStore | undefined;
    try {
      const s = (store = native());
      s.save();
      return async () => {
        try {
          // 平台写入偶发丢类型 / 条目(实测 macOS 含 public.file-url 的剪贴板,另一进程读回时一到三成少一个文件 URL,直接用
          // AppKit 写也一样)→ 每次写后读回比对(含最后一次),不同再写,至多 5 次;仍不同 / 有跳过的类型就记下
          if (await s.same()) return;
          for (let attempt = 1; attempt <= MAX_NATIVE_RESTORES; attempt++) {
            const skipped = await s.restore();
            if (attempt === 1 && skipped.length > 0) console.warn('[e2e-clipboard] skipped types that cannot be restored:', skipped);
            if (await s.same()) return;
          }
          console.warn(`[e2e-clipboard] clipboard still differs after ${MAX_NATIVE_RESTORES} restores`);
        } finally {
          s.dispose();
        }
      };
    } catch {
      store?.dispose();
    }
  }
  const saved = snapshot(cb);
  return async () => {
    const before = await saved;
    if ((await snapshot(cb)).key === before.key) return;
    if (before.entries.length === 0) {
      cb.clear();
      return;
    }
    // 一次写入,多类型并存(分次写会互相清掉)。写不进、或读回与快照不同(平台把原始格式换算成别的类型)→ 只写标准类型
    try {
      await cb.write(before.entries.map((e) => makeItem(restorable(e))));
      if ((await snapshot(cb)).key === before.key) return;
    } catch {
      // 退回标准类型
    }
    const standard = before.entries
      .map((e) => Object.fromEntries(Object.entries(e).filter(([t]) => STANDARD_TYPES.includes(t))))
      .filter((e) => Object.keys(e).length > 0);
    if (standard.length > 0) await cb.write(standard.map(makeItem));
    else cb.clear();
  };
}
