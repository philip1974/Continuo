// 另存为(VSCode workbench.action.files.saveAs,⇧⌘S / Ctrl+Shift+S;无标题文件的 ⌘S 同样走这里)。
// 1. 编辑器里尚未上抛的输入先写回 store;
// 2. 主进程弹原生保存对话框(fs:show-save-dialog,只返回路径;覆盖已有文件由系统对话框确认)。默认位置:已有文件 = 它自己的路径;
//    无标题文件 = 最近活动(有路径的)文件所在目录 → 工作区根 → 主目录下按首行推断的名字(VSCode suggestSavePath →
//    defaultFilePath,见 lib/dialog-default-path);
// 3. 选定路径写盘仍走 fs:write-file(原地写 / 符号链接写穿 / 插件打开路径守卫同普通保存;不比对磁盘 —— 覆盖已经确认过);
// 4. 成功 → 原 tab 换到新路径(retargetTab:不留两个 tab,同位置,视图状态 / 撤销历史随迁;多组时只换发起组的,原文件在别的组照旧
//    打开并还原成磁盘版本,无标题文件各组都换 —— VSCode editorService.save / textFileService.doSaveAs;已开着的目标 tab 关闭 —— 有未保存
//    修改也关:VSCode textFileService.doSaveAsTextFile 同样用源内容替换已开目标模型的内容,不另行提示),
//    基线 = 写入的内容(写盘期间继续输入仍脏)。导航历史:已有文件的条目不改(原文件仍在,后退回到它;VSCode historyService 只在
//    移动 / 删除时改写),无标题文件的条目改指新路径。原文件不动。
//    编码沿用 tab 当前的(UTF-16 LE / BE / UTF-8 BOM 带 BOM,GBK 等按该编码;行尾就在内容里,原样写),新路径的 tab 保留这个编码;
//    文本含该编码表示不了的字符 → FS_UNENCODABLE(编码后超过写入上限 → FS_FILE_TOO_LARGE),不写、tab 不变;选的是原路径且用的是
//    「通过编码保存」待写的编码 → 丢弃待写编码
//    (同普通保存)。
// 选同一路径 = 普通保存(跳过磁盘比对)。取消 → data: null,什么都不改。失败 → 原样返回,tab 不变。
// 图片 tab(content 是 stat 指纹,不是文件内容;见 editor-image holdsImageFingerprint):按字节把原文件复制到选定路径(覆盖已确认的
// 目标),选的是原路径 → 什么都不做;成功后同样换到新路径并按新路径重新读盘(VSCode saveMediaFileAs 复制后打开目标)。目标已开着且
// 有未保存修改 → 保留它(只复制了磁盘文件),由它替换图片 tab。
// 同一 tab 的另存为与保存共用 saveFile 的串行链之外的单飞闸:对话框开着时再按 ⇧⌘S 不叠第二个对话框。
// BDD: src/__tests__/editor-save-as/
import type { IpcResult } from '@/lib/fs/types';
import type { FsFileStat, FsReadFileResult } from '../../../electron/shared/fs-channels';
import type { FsApi } from '@/lib/fs/api';
import { sameFileOnDisk } from './same-file-on-disk';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import { errorCodeOf, errorMessage } from '../../../electron/shared/error-message';
import { backslashIsSeparator, joinPath, lastSeparatorIndex, pathEquals } from '@/lib/path-cross';
import { useEditorStore } from '@/stores/editor.store';
import { defaultFilePath } from '@/lib/dialog-default-path';
import { findEditorFileTabById, findEditorFileTabByPath } from './editor-tab-lookup';
import { flushEditorWriteBacks } from './editor-writeback-registry';
import { recordSavedDiskStat } from './saved-disk-stat';
import { retargetNavigationHistory } from './navigation-history';
import { isUntitledPath, suggestedUntitledFileName } from './untitled';
import { failsForChosenEncoding, readEncodingOf, saveEncodingOf, withUnencodableEncoding } from './editor-encoding';
import { holdsImageFingerprint } from './editor-image';
import { holdAutoSave } from './autosave-hold';
import { dismissSaveFailureNotice } from '@/notifications/notify-open-failed';
import type { TextEncodingId } from '../../../electron/shared/text-encoding';
import type { EditorTab } from '@/stores/editor.store';
import { moveSaveChain, onSaveChainMove, runInSaveChain } from './save-chain';

export interface SaveAsDeps {
  readonly showSaveDialog: (defaultPath: string) => Promise<IpcResult<string | null>>;
  readonly writeFile: (
    path: string,
    content: string,
    opts?: { readonly encoding: TextEncodingId },
  ) => Promise<IpcResult<FsFileStat | undefined>>;
  /** 图片 tab:按字节复制文件,覆盖已有目标。 */
  readonly copyFile: (src: string, dest: string) => Promise<IpcResult<void>>;
  /** 图片 tab 复制后按目标路径读盘(位图 → stat 指纹,其它 → 文本;见 readEditorFile)。 */
  readonly readFile: (path: string) => Promise<FsReadFileResult>;
  /** 还原原文件的 tab(重读磁盘、丢弃未保存的修改;见 editor-file-actions revertFile)。 */
  readonly revert?: (tabId: string) => Promise<unknown>;
  /** 改名(同目录;newName 为新文件名):目标与原文件是同一文件、只差文件名大小写时用(见 sameFileSpelling)。 */
  readonly rename?: (path: string, newName: string) => Promise<IpcResult<string>>;
  /** 判两条路径是否同一资源(dev + ino,且目标拼写不在磁盘上;见 sameFileOnDisk)。 */
  readonly stat?: FsApi['stat'];
  readonly listDir?: FsApi['listDir'];
}

/**
 * 目标与原文件只差大小写(目录段或文件名)且磁盘上是同一个文件(大小写不敏感的卷:macOS / Windows 默认)→ 原文件应改成的文件名
 *(文件名只差大小写)或 null(只有目录段不同:原地保存即可);不是同一文件(大小写敏感的卷上是两个文件 / 目标不存在)→ undefined,
 * 照常另存为。同一文件原地写不改名:此前磁盘仍是原名、tab 却换成新名。VSCode textFileService.saveAs:同一身份且拼写不同 →
 * 改名到目标再保存。按 dev + ino 判,不按平台猜(macOS 也可以是大小写敏感的 APFS)。
 */
async function sameFileSpelling(source: string, target: string, deps: SaveAsDeps): Promise<string | null | undefined> {
  if (source === target || deps.stat === undefined) return undefined;
  const fold = (p: string) => (backslashIsSeparator(p) ? p.replace(/\\/g, '/') : p).toLowerCase();
  if (fold(source) !== fold(target)) return undefined;
  // 目标拼写原样在磁盘上(大小写敏感的卷上 Foo.txt 与 foo.txt 互为硬链接)是另一个资源,照常另存为
  if (deps.listDir === undefined || !(await sameFileOnDisk(deps.stat, deps.listDir, target, source))) return undefined;
  const sourceLeaf = source.slice(lastSeparatorIndex(source) + 1);
  const targetLeaf = target.slice(lastSeparatorIndex(target) + 1);
  return sourceLeaf === targetLeaf ? null : targetLeaf;
}

/** 同一文件改名为 leaf(失败 → null,照旧用原路径)。 */
async function renameLeaf(source: string, leaf: string, deps: SaveAsDeps): Promise<string | null> {
  try {
    const r = await deps.rename?.(source, leaf);
    return r?.ok === true ? source.slice(0, lastSeparatorIndex(source) + 1) + leaf : null;
  } catch {
    return null;
  }
}

/** data = 保存到的路径;null = 用户取消。 */
export type SaveAsResult = IpcResult<string | null>;

const inFlight = new Set<string>();

const failure = (err: unknown): SaveAsResult => ({ ok: false, code: errorCodeOf(err), message: errorMessage(err) });

/** 另存为对话框的默认位置(见文件头);dir = 无标题文件的默认目录(null → 主目录)。 */
export function saveAsDefaultPath(filePath: string, content: string, dir: string | null): string {
  if (!isUntitledPath(filePath)) return filePath;
  const name = suggestedUntitledFileName(filePath, content);
  return dir === null ? name : joinPath(dir, name);
}

/** groupId:发起另存为的编辑器组(给出且不是无标题文件 → 只换该组的 tab,见 saveTabAsNow);省略 → 各组都换。 */
export async function saveTabAs(tabId: string, deps: SaveAsDeps, groupId?: string): Promise<SaveAsResult> {
  if (inFlight.has(tabId)) return { ok: true, data: null };
  inFlight.add(tabId);
  const stopWatch = isUntitledPath(tabId) ? watchUntitledClosed(tabId) : undefined;
  try {
    return await saveTabAsNow(tabId, deps, groupId);
  } finally {
    stopWatch?.();
    inFlight.delete(tabId);
  }
}

// 另存为进行中、期间被关过的无标题文件(编号随后可能被 ⌘N 复用:按 id 查到的是另一个新建的无标题 tab,不是这次另存为的源;
// VSCode 按编辑器输入对象替换,关掉后新建的同名输入是另一个对象)
const closedUntitled = new Set<string>();

function watchUntitledClosed(tabId: string): () => void {
  closedUntitled.delete(tabId);
  const unsubscribe = useEditorStore.subscribe((s) => {
    if (!findEditorFileTabById(s.tabs, tabId)) closedUntitled.add(tabId);
  });
  return () => {
    unsubscribe();
    closedUntitled.delete(tabId);
  };
}

/** 这次另存为的源 tab 此刻的状态;已关(无标题文件关过即算,见 closedUntitled)→ undefined。 */
function sourceTabOf(tabId: string): EditorTab | undefined {
  if (closedUntitled.has(tabId)) return undefined;
  return findEditorFileTabById(useEditorStore.getState().tabs, tabId) ?? undefined;
}

async function saveTabAsNow(tabId: string, deps: SaveAsDeps, groupId: string | undefined): Promise<SaveAsResult> {
  flushEditorWriteBacks([tabId]);
  const store = useEditorStore;
  const before = findEditorFileTabById(store.getState().tabs, tabId);
  if (!before) return { ok: false, code: 'TAB_NOT_FOUND', message: `tab not found: ${tabId}` };
  let picked: string | null;
  try {
    const r = await deps.showSaveDialog(
      saveAsDefaultPath(before.filePath, before.content, defaultFilePath()),
    );
    if (!r.ok) return r;
    picked = r.data;
  } catch (err) {
    return failure(err);
  }
  if (picked === null) return { ok: true, data: null };
  // 对话框期间(非模态平台)的输入同样写回;tab 已被关 → 不写
  flushEditorWriteBacks([tabId]);
  const tab = sourceTabOf(tabId);
  if (!tab) return { ok: false, code: 'TAB_NOT_FOUND', message: `tab not found: ${tabId}` };
  // 同一文件只差大小写:写原路径,写好后再改文件名(先改名再写,写失败时磁盘已改名、tab 还是旧名)
  const spelling = isUntitledPath(tabId) ? undefined : await sameFileSpelling(tabId, picked, deps);
  if (spelling !== undefined) picked = tabId;
  const samePath = !isUntitledPath(tabId) && pathEquals(tabId, picked);
  // 按打开文件同一口径找目标(平台感知:大小写不敏感卷上 A.ts 就是已开着的 a.ts;VSCode 按资源身份找目标工作副本)
  let targetTab = samePath || spelling !== undefined ? null : findEditorFileTabByPath(store.getState().tabs, picked);
  // 大小写不敏感的卷上只差大小写的已打开文件(macOS 上 pathEquals 区分大小写,按 dev + ino 认同一文件,同 sameFileSpelling)
  if (!samePath && spelling === undefined && targetTab === null) {
    for (const t of store.getState().tabs) {
      if (t.id === tabId || isUntitledPath(t.id)) continue;
      if ((await sameFileSpelling(t.id, picked, deps)) === undefined) continue;
      targetTab = findEditorFileTabById(store.getState().tabs, t.id);
      break;
    }
  }
  if (holdsImageFingerprint(tab)) {
    // 目标已打开(含只差大小写的同一文件)→ 按它的路径复制,换到它那里,同一文件不开出两个 tab
    // 目标已打开(含只差大小写的同一文件)→ 复制到它那里(复制期间它在保存链里只改了大小写 → 换到新名字,见 copyImageTabTo)
    if (spelling === undefined) {
      return copyImageTabTo(tab.id, tab.filePath, targetTab?.id ?? picked, deps);
    }
    // 只改大小写的改名排进自己的保存链,换名后链随之移到新 id(排在后面、按旧 id 发起的轮到时拿到新 id)
    return runInSaveChain(tabId, async (currentId): Promise<SaveAsResult> => {
      const renamedTo = spelling === null ? null : await renameLeaf(currentId, spelling, deps);
      if (renamedTo !== null && findEditorFileTabById(store.getState().tabs, currentId)) {
        store.getState().retargetTab(currentId, renamedTo);
        moveSaveChain(currentId, renamedTo);
      }
      return { ok: true, data: renamedTo ?? currentId };
    });
  }
  // 选原路径 = 普通保存:写盘进同一 tab 的保存串行链(VSCode textFileService.saveAs 源与目标相同 → save,经工作副本的
  // saveSequentializer):此前在途的 ⌘S / 自动保存先落盘,不在另存为之后才完成、把磁盘盖回旧内容
  // 目标是另一个已打开的文件 → 写盘排进它的链(VSCode doSaveAsTextFile:目标 model 已存在 → targetModel.save(),经它的
  // saveSequentializer),它在途的保存先落盘,不在另存为之后才完成、把另存为写进去的内容盖回旧内容
  const targetOpen = targetTab !== null;
  if (!samePath && !targetOpen) {
    // 写盘也按目标路径排进保存链:写盘途中用户打开目标文件再 ⌘S,那次保存排在另存为之后(VSCode doSaveAsTextFile 先解析出目标的
    // 工作副本、经它的 saveSequentializer 保存,之后打开的编辑器是同一个工作副本),不与另存为并发写同一文件
    let tail: Promise<void> | undefined;
    const w = await runInSaveChain(picked, async (): Promise<SaveAsResult> => {
      // 上面按 dev + ino 查目标时可能等过盘:写此刻的内容
      flushEditorWriteBacks([tabId]);
      const cur = sourceTabOf(tabId);
      if (!cur) return { ok: false, code: 'TAB_NOT_FOUND', message: `tab not found: ${tabId}` };
      return writeChosenPath(tabId, cur, before.filePath, picked, spelling, groupId, deps, (t) => (tail = t));
    });
    await tail;
    if (w.ok && w.data !== null) await adoptSupersededDeletedTabs(w.data, deps);
    return w;
  }
  const chosen = targetTab?.id ?? picked;
  let tail: Promise<void> | undefined;
  // 选原路径 → 排进源文档的链;目标已打开 → 排进目标文档的链(链里改过名的,轮到时拿到它此刻的 id)
  const r = await runInSaveChain(samePath ? tabId : chosen, async (currentId): Promise<SaveAsResult> => {
    const sourceId = samePath ? currentId : tabId;
    // 目标已打开:写它此刻的路径(排队期间它在链里只改了文件名大小写 → 新名字;VSCode 按资源身份找到目标工作副本)
    const dest = samePath ? sourceId : currentId;
    flushEditorWriteBacks([sourceId]);
    const now = sourceTabOf(sourceId);
    // 排在目标链里等它在途的保存期间源 tab 被关 / 改名(关闭与改名只等源自己的链):仍按发起时的内容写目标
    //(VSCode doSaveAsTextFile 先把源内容交给目标 model 再 targetModel.save(),之后关源编辑器不影响)
    if (!now && !samePath) return writeChosenPath(tabId, tab, before.filePath, dest, spelling, groupId, deps);
    if (!now) return { ok: false, code: 'TAB_NOT_FOUND', message: `tab not found: ${sourceId}` };
    return writeChosenPath(sourceId, now, before.filePath, dest, spelling, groupId, deps, (t) => (tail = t));
  });
  await tail;
  return r;
}

/**
 * 写出的文件与一个已打开、已被外部删除的 tab 只差大小写且现在是同一文件(大小写不敏感的卷:写盘前它不在盘上,按 dev + ino 认不出)→
 * 那个 tab 就是这次另存为的目标(VSCode 按忽略大小写的资源身份找到它的 model、换成源内容;Win32 上 pathEquals 已认出,走目标已打开
 * 的分支):换到写出的文件、显示写入的内容(各组同位置,固定等状态随之),同一文件只留一个 tab;否则之后在它里面 ⌘S 会把刚写入的盖掉。
 */
async function adoptSupersededDeletedTabs(written: string, deps: SaveAsDeps): Promise<void> {
  const store = useEditorStore;
  for (const t of store.getState().tabs) {
    if (t.id === written || t.orphaned !== true || isUntitledPath(t.id)) continue;
    if ((await sameFileSpelling(written, t.id, deps)) === undefined) continue;
    // 写出的 tab 里未上抛的输入(Milkdown 等)先写回,下面按最新的脏标记取舍
    flushEditorWriteBacks([written]);
    const now = findEditorFileTabById(store.getState().tabs, t.id);
    if (now?.orphaned !== true || !findEditorFileTabById(store.getState().tabs, written)) continue;
    // 与写出的 tab 同在一组:关掉被取代的,写出的留在原位、保持它的固定等状态(VSCode replaceEditors 按源编辑器的位置与固定
    // 状态打开替换者)
    // 单组模式组记录的 tabIds 不使用(按 tabs 物化):两者都在这一组
    const { groups } = store.getState();
    // 被替换而非用户关闭:不记入最近关闭(否则 ⇧⌘T 按旧拼写复活出同一文件的第二个 tab)
    if (groups.length <= 1) store.getState().closeTab(t.id, undefined, { remember: false });
    else
      for (const g of groups)
        if (g.tabIds.includes(t.id) && g.tabIds.includes(written)) store.getState().closeTab(t.id, g.id, { remember: false });
    // 只在别的组里的:换到写出的文件
    if (!findEditorFileTabById(store.getState().tabs, t.id)) continue;
    const result = findEditorFileTabById(store.getState().tabs, written);
    if (!result) continue;
    // 写出的 tab 在等盘期间又被输入:由它(连同未保存的输入)替换被取代的 tab,不丢输入
    if (result.dirty) {
      store.getState().retargetTab(t.id, written, { keepDirtyTarget: true });
      continue;
    }
    const { content, savedGen } = result;
    store.getState().retargetTab(t.id, written);
    store.getState().reloadFromDisk(written, content, undefined, { discardChanges: true });
    store.getState().markSaved(written, content, savedGen);
  }
}

async function writeChosenPath(
  tabId: string,
  tab: EditorTab,
  beforePath: string,
  picked: string,
  spelling: string | null | undefined,
  groupId: string | undefined,
  deps: SaveAsDeps,
  defer?: (tail: Promise<void>) => void,
): Promise<SaveAsResult> {
  const store = useEditorStore;
  const content = tab.content;
  // utf8 不带 encoding(写入载荷与普通保存同口径,见 saveFileNow);「通过编码保存」等覆盖确认的编码优先
  const encoding = saveEncodingOf(tab);
  let w: IpcResult<FsFileStat | undefined>;
  try {
    w = await (encoding === 'utf8' ? deps.writeFile(picked, content) : deps.writeFile(picked, content, { encoding }));
  } catch (err) {
    return failure(err);
  }
  // 选的就是原路径(大小写不敏感平台上大小写不同也算)→ 原 tab 不换 id
  const samePath = !isUntitledPath(tabId) && pathEquals(tabId, picked);
  if (!w.ok) {
    if (!failsForChosenEncoding(w.code)) return w;
    // 同普通保存(saveFileNow):原路径上待写编码表示不了内容 / 编码后超过写入上限 → 丢弃它,否则之后 ⌘S / 自动保存一直按它写、反复失败;
    // 表示不了时失败结果带上尝试写入的编码(提示写出它)
    if (samePath && tab.pendingEncoding !== undefined) store.getState().dropPendingEncoding(tabId);
    if (w.code !== ERROR_CODES.FS_UNENCODABLE) return w;
    return withUnencodableEncoding(w, encoding);
  }
  // 同一文件只差文件名大小写:写好后改名(失败 → 留在原名,tab 不换名)
  const renamedTo = typeof spelling === 'string' ? await renameLeaf(tabId, spelling, deps) : null;
  const renamed = renamedTo !== null;
  // 写盘期间 / 排队期间源 tab 被关 → 文件已写好,不再建 tab(VSCode 同:关掉的编辑器不复活);目标已开着 → 它换成写入的内容、
  // 基线同步(VSCode doSaveAsTextFile 把源内容交给目标 model 再保存),否则目标 tab 显示旧内容却是干净的,之后保存误报磁盘已更改
  if (!sourceTabOf(tabId)) {
    if (!pathEquals(tabId, picked) && findEditorFileTabById(store.getState().tabs, picked)) {
      store.getState().reloadFromDisk(picked, content, undefined, { discardChanges: true });
      store.getState().markSaved(picked, content, recordSavedDiskStat(picked, w.data));
      dismissSaveFailureNotice(picked);
    }
    return { ok: true, data: renamedTo ?? picked };
  }
  const target = renamedTo ?? (samePath ? tabId : picked);
  // 只换发起组的 tab(VSCode editorService.save:非无标题文件 targetGroups = [groupId];无标题文件各组都换)
  // 改了名 = 同一文件换了名字:所有组都换(同资源管理器改名),原文件不还原
  const onlyGroup = groupId !== undefined && !isUntitledPath(tabId) && !renamed ? groupId : undefined;
  // 原文件还开在别的组、随后要还原为磁盘内容:从换路径到还原结束暂停它的自动保存 —— 发起组的 tab 换了路径,该组旧 scheduler 的
  // 「切走 flush」会对原文件再发起一次保存(与还原的读盘竞态:未保存内容被写进原文件,或对已还原的干净 tab 多写一次)。
  const releaseOriginal = target !== tabId && !renamed && onlyGroup !== undefined ? holdAutoSave([beforePath]) : undefined;
  let tail: Promise<void> | undefined;
  try {
    if (target !== tabId) {
      // 导航历史只为无标题文件改写(它没有磁盘文件可回);已有文件的条目照旧指向原文件(VSCode historyService 文件条目只随
      // 移动 / 删除改写,另存为不改;发起组换到新文件 = 换编辑器,新记一条,后退回到原文件)
      if (isUntitledPath(tabId)) retargetNavigationHistory(tabId, target);
      store.getState().retargetTab(tabId, target, onlyGroup === undefined ? undefined : { groupId: onlyGroup });
      // 同一文件换了名字:之后按新 id 发起的保存排进同一条链,链里排在后面、按旧 id 发起的轮到时拿到新 id
      if (renamed) moveSaveChain(tabId, target);
    }
    const savedGen = recordSavedDiskStat(target, w.data);
    store.getState().markSaved(target, content, savedGen);
    if (tab.pendingEncoding !== undefined) store.getState().setEncoding(target, encoding);
    // 原文件的保存失败提示随之失效(其「另存为… / 重试」指向的 tab 已换到新路径)
    dismissSaveFailureNotice(beforePath);
    dismissSaveFailureNotice(target);
    // 原文件还在别的组打开 → 还原成磁盘版本(VSCode textFileService.doSaveAs 成功后 revert(source);内容已写进新文件,不丢)。
    // 还原失败(如原文件已不在)→ 保持原样,不影响另存为的结果(VSCode 同样只记日志)
    if (target !== tabId && !renamed && findEditorFileTabById(store.getState().tabs, tabId)) {
      tail = (async () => {
        try {
          await deps.revert?.(tabId);
        } catch {
          // 同上
        }
      })().finally(() => releaseOriginal?.());
    }
  } finally {
    if (tail === undefined) releaseOriginal?.();
  }
  // 还原要等该 tab 在途的保存(revertFile pendingSavesOf)—— 在保存串行链里时交给调用方在链外等,不在链里等自己
  if (tail !== undefined) {
    if (defer) defer(tail);
    else await tail;
  }
  return { ok: true, data: target };
}

/**
 * 图片 tab 的另存为:按字节复制原文件(tab.content 只是 stat 指纹,不能写盘)。
 * Ported from microsoft/vscode src/vs/workbench/contrib/mediaPreview/browser/mediaPreviewSaveAs.ts(`saveMediaFileAs`:
 * 目标即原文件 → 不复制;否则 `fileService.copy(resource, target, true)`,覆盖已由保存对话框确认)。
 * 成功后 tab 换到目标路径并按目标路径重新读盘(VSCode 打开目标;位图 → 新文件的指纹,扩展名不是位图 → 按文本读,读不成
 *(如二进制)由视图显示原因,见 EditorTab.contentKind、ImageViewer)。目标已开着且有未保存修改 → 它不被替换(VSCode 复制只改磁盘)。
 */
async function copyImageTabTo(tabId: string, filePath: string, picked: string, deps: SaveAsDeps): Promise<SaveAsResult> {
  if (!isUntitledPath(tabId) && pathEquals(tabId, picked)) return { ok: true, data: tabId };
  // 立即复制(VSCode mediaPreview saveAs 直接复制、不排队);复制期间已打开的目标在保存链里只改了文件名大小写(同一文件)→ 之后换到
  // 它的新名字,同一文件不开出两个 tab
  let target = picked;
  const off = onSaveChainMove((from, to) => {
    if (from === target) target = to;
  });
  try {
    const c = await deps.copyFile(filePath, picked);
    if (!c.ok) return c;
  } catch (err) {
    return failure(err);
  } finally {
    off();
  }
  // 跟随到的新名字须与写出的仍是同一文件(复制期间它被删、复制按原拼写新建了文件 → 用写出的路径)
  if (target !== picked && (await sameFileSpelling(target, picked, deps)) === undefined) target = picked;
  return afterImageCopied(tabId, filePath, target, deps);
}

async function afterImageCopied(tabId: string, filePath: string, picked: string, deps: SaveAsDeps): Promise<SaveAsResult> {
  const store = useEditorStore;
  // 复制期间 tab 被关 → 文件已复制好,不再建 tab
  if (!findEditorFileTabById(store.getState().tabs, tabId)) return { ok: true, data: picked };
  // 导航历史不改写(原图片仍在,同文本文件另存为)
  // 目标已开着且有未保存修改:只复制了磁盘文件,不替换它的内容(VSCode 不动目标的脏文本模型,之后保存按「磁盘已变」确认),由它替换图片 tab
  store.getState().retargetTab(tabId, picked, { keepDirtyTarget: true });
  dismissSaveFailureNotice(filePath);
  dismissSaveFailureNotice(picked);
  try {
    const r = await deps.readFile(picked);
    if (r.ok) {
      store.getState().reloadFromDisk(picked, r.data, r.realPath, { encoding: readEncodingOf(r), resetContentKind: true });
    }
  } catch {
    // 读不到:tab 保留复制前的内容类别,外部同步再按磁盘刷新
  }
  return { ok: true, data: picked };
}
