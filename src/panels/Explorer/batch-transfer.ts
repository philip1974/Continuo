// Explorer 批量移动/复制 + 外部文件 drop 的单一实现(重构)。
//
// FolderTree 有三个「把一批路径移动/复制进同一目录」的入口:拖到具体 row(onDropItems)、拖到空白
// (root-drop)、粘贴(onPaste,cut=move / copy)。此前三处各自内联同一段循环 + try/catch/finally,
// 每个修复都要逐处传播且反复漏一处:P2-BB(部分成功刷新漏 root-drop)、R7(剪贴板 prune 漏 onPaste)、
// A134/A135/A136(IPC reject 无反馈逐个补)。收口后契约只有一处:
//   - 只处理最外层路径(outermostPaths:父目录与其子项同批时剔除子项,否则重复复制子树 / 移动拆散
//     层级或中途 FS_NOT_FOUND)。
//   - 目标名整批只探测一次;逐项顺序执行,某项失败即中止其余项。
//   - 某项失败也刷新目标目录(move 另刷新其源父目录):失败可能已部分写入(跨盘 move 已复制但源
//     未删净、递归 cp 中途失败),不刷新则已落盘的内容在树上不可见。
//   - 无论中途失败 / 抛异常,已成功项涉及的目录都刷新 —— 否则已移走的文件在树上凭空消失
//     (源没刷=还显示,目标没刷=不显示)而其 editor tab 路径已改 → 树/tab/磁盘三者不一致。
//   - move 已移走的源旧路径回报给调用方(剪贴板 prune:避免幻影 cut 灰显 + 失效 Paste)。
//   - 目标名探测 / fs 调用 reject 走 onException(调用点是 fire-and-forget async,无 catch 即
//     unhandled rejection 且无 toast/live region 反馈)。
//   - move 不自动改名:与目标目录已有项同名 → confirmOverwrite 问替换 / 取消,替换则目标先进废纸篓再按原名移动;copy 仍改名 ` copy`。
//   - 目标与源的相对位置判定在这里,不靠调用方传参(此前只有拖动有 canDrop + skipSameParent,粘贴两道都漏):
//     move 源已在目标目录 → 跳过(no-op,不改名成 ` copy`);move 目标是源本身或在其子树内 → 整批不动,
//     报 FS_MOVE_INTO_SELF;copy 目标是源本身或在其子树内 → 改投源的父目录(生成 `A copy`,VSCode 同款)。
//
// BDD: src/__tests__/explorer-batch-transfer/

import type { FsApi } from '@/lib/fs/api';
import type { Platform } from '@/plugins/command-palette/format-hotkey';
import { notify } from '@/notifications/notify';
import { pendingSavesUnder } from '@/panels/Editor/editor-file-actions';
import { t } from '@/i18n';
import { localizeErrorByCode } from '@/lib/localize-error';
import { isMacRuntime, joinPath, pathEquals } from '@/lib/path-cross';
import { ERROR_CODES } from '@shared/error-codes';
import {
  basenamePreserveTrailing,
  dirname,
  isDestInsideSource,
  outermostPaths,
  sameNameKey,
} from './path-utils';
import {
  findDropConflicts,
  partitionDropItems,
  performDrop,
} from './drop-handlers';
import { notifyNamedFailure, notifyThrownError } from '@/notifications/notify-thrown-error';

// 批量 drop 失败明细:每行 `  name: 本地化原因`(notify 多行正文,Toast.css pre-line 按行显示)。错误码不进正文
//(unified-toast-notification T12),由调用方经 { code } 放进 title / data-code。
interface DropFailureLine {
  readonly name: string;
  readonly code: string;
  readonly message: string;
}

export function formatDropFailureLines(failed: readonly DropFailureLine[]): string {
  let out = '';
  for (let i = 0; i < failed.length; i += 1) {
    const f = failed[i]!;
    if (i > 0) out += '\n';
    out += `  ${f.name}: ${localizeErrorByCode(f.code, f.message)}`;
  }
  return out;
}

/** 失败明细的错误码去重(按出现顺序)以「, 」相连:一条通知只有一个 code 字段。 */
function dropFailureCodes(failed: readonly DropFailureLine[]): string {
  return [...new Set(failed.map((f) => f.code))].join(', ');
}

export type BatchTransferKind = 'move' | 'copy';

/** 本批次的唯一名 picker:重名时按 VSCode incrementFileName 改名,isFolder = 源是文件夹(不拆扩展名)。 */
/** reserve = false:只探测 —— 原名被占时不预留算出的候选名(移动按原名替换,用不到那个 ` copy` 名)。 */
export type DestNamePicker = (name: string, isFolder?: boolean, reserve?: boolean) => string;

export interface BatchTransferDeps {
  /** trash:move 替换同名目标前把它移到废纸篓。 */
  fs: Pick<FsApi, 'move' | 'copy' | 'trash'> & Partial<Pick<FsApi, 'stat'>>;
  /** listDir 一次目标目录后返回本批次的唯一名 picker(见 FolderTree.makeUniqueDestPicker)。 */
  makeUniqueDestPicker: (destDir: string) => Promise<DestNamePicker>;
  /** 源是不是文件夹(copy / move 同批同名改名用:文件夹不拆扩展名,VSCode findValidPasteFileTarget isDirectory);缺省按文件。 */
  isDirectory?: (path: string) => Promise<boolean>;
  /** 刷新某目录的树节点(invalidateChildrenIds)。 */
  refreshDir: (dir: string) => void;
  /**
   * 同名目标已进废纸篓的路径(在移入之前调用):原来那一项的展开状态与已缓存的子树作废 —— 目标目录的列表不变,refreshDir(dir)
   * 看不出;移入的可能是文件、移动也可能失败,不能再读它。移入成功后 onMoved 会把移入项的展开状态带过来。
   */
  refreshReplaced: (path: string) => void;
  /** move 成功一项:调用方做「路径已移走」清理(editor tab / 展开集合 / 剪贴板,见 path-gone-cleanup)。 */
  onMoved: (src: string, dest: string) => void;
  /**
   * move 的源已在目标目录、不动(剪切后粘贴回原目录 / 拖回原父目录):调用方据此把它剪出剪贴板 —— 不是失败,没有可重试的
   *(VSCode pasteFileHandler 剪切粘贴后清剪切状态)。
   */
  onStayed?: (src: string) => void;
  /** copy 成功一项(撤销栈记录新建项,见 file-undo.ts)。 */
  onCopied?: (src: string, dest: string) => void;
  /** 某项 fs 返回 ok:false(其后各项不再尝试)。 */
  /** replacedInTrash:本项「替换」已把同名目标移进废纸篓、随后移入失败 —— 目标位置空了,提示要说明它的去向。 */
  onItemFailed: (src: string, code: string, message: string, replacedInTrash?: boolean) => void;
  /** 目标名探测 / fs 调用抛出。 */
  onException: (err: unknown) => void;
  /**
   * move 执行前:这些移动会顶掉目标路径上有未保存修改的编辑器时确认(见 editor.store unsavedTabsReplacedByMoves);
   * false = 整批不动。BDD: src/__tests__/explorer-move-over-unsaved/
   */
  confirmMoveOverUnsaved: (moves: readonly { readonly from: string; readonly to: string }[]) => Promise<boolean>;
  /** move 与目标目录已有项同名时问是否替换(与外部文件拖入同一个确认框;不提供跳过,canSkip 恒 false)。 */
  confirmOverwrite: ConfirmOverwrite;
  /**
   * 确认(替换同名 / 顶掉未保存编辑器)都通过、开始实际写盘时调用一次(进度条从这里算起,VSCode 确认后才 withProgress);
   * 整批 no-op / 取消 / 写盘前出错不调。
   */
  onWorkStart?: () => void;
  /** 当前工作区根:源就是根时不改投其父目录(那在工作区之外,副本会静默落到树外)。 */
  root?: string;
  /**
   * destDir 取自焦点所在的文件(⌘V 时焦点在文件上 → 其所在目录):目标等于某个源时不改投源的父目录,按「粘贴到自身内部」报错
   * (VSCode pasteFileHandler:焦点项在被粘贴项内部且不等于它 → fileIsAncestor;只有焦点正好是被粘贴的文件夹才改投)。
   */
  destFromChildFile?: boolean;
}

/**
 * 拖动移动实际会动的源(最外层、且不已在 destDir 里):空 → 整批是 no-op(拖到原父目录),确认框不弹;
 * 非空 → 确认框列出的名字。与 transferEntriesInto 的同父跳过同一判定(pathEquals(dirname(src), destDir))。
 */
export function sourcesToMove(srcs: readonly string[], destDir: string): string[] {
  return outermostPaths(srcs).filter((src) => !pathEquals(dirname(src), destDir));
}

/**
 * 树内拖放是复制还是移动(VSCode explorerViewer isCopy):mac 按住 ⌥、其它平台按住 Ctrl 松手 = 复制(不弹移动确认、同名自动
 * 改名「x copy.ts」、可拖到原父目录生成副本);否则移动。拖动经过时光标同此判定(dropEffect copy / move)。
 */
export function isCopyDragEvent(e: { readonly altKey: boolean; readonly ctrlKey: boolean }, platform: Platform): boolean {
  return platform === 'mac' ? e.altKey : e.ctrlKey;
}

export async function transferEntriesInto(
  kind: BatchTransferKind,
  srcs: readonly string[],
  destDir: string,
  deps: BatchTransferDeps,
): Promise<void> {
  // 结束时要刷新的目录:实际写入的目标目录(粘贴到源自身时改投其父目录)+ move 的源父目录。
  const toRefresh = new Set<string>();
  try {
    // 对齐 VSCode(explorer paste):目标就是源本身 → 改投源的父目录(copy 生成 `A copy`;move 于是落回原父目录 → no-op)。
    // 先剔后代再判同父跳过:祖先因已在目标目录被跳过时,其后代也不该被单独移出来。
    // move 已在(实际)目标目录 → no-op(拖到原父目录 / 剪切后粘贴回原目录;不跳过则 picker 见同名改成 ` copy`)。
    // 源就是工作区根(切换 root 后剪贴板仍持有旧 root 下的该目录):父目录在工作区外 → 不改投,按「粘贴到自身」报错
    //(VSCode 中 root 元素无 parent,同样失败而不写到外面)。
    const redirectable = (src: string): boolean =>
      pathEquals(src, destDir) && !deps.destFromChildFile && !(deps.root !== undefined && pathEquals(src, deps.root));
    const stayed: string[] = [];
    const items = outermostPaths(srcs)
      .map((src) => ({ src, dir: redirectable(src) ? dirname(src) : destDir }))
      .filter(({ src, dir }) => {
        const stays = kind === 'move' && pathEquals(dirname(src), dir);
        if (stays) stayed.push(src);
        return !stays;
      });
    // 目标严格在源内部(粘贴到自身的子文件夹):VSCode 报「要粘贴的文件是目标文件夹的上级」。move 底层 rename 报 EINVAL、
    // copy 的 fs.cp 报 ERR_FS_CP_EINVAL,都会被映射成误导的「文件 I/O 错误」。整批先判,不做半截。
    const bad = items.find(({ src, dir }) => isDestInsideSource(src, dir));
    if (bad !== undefined) {
      deps.onItemFailed(bad.src, ERROR_CODES.FS_MOVE_INTO_SELF, t('errors.FS_MOVE_INTO_SELF'));
      return;
    }
    for (const src of stayed) deps.onStayed?.(src);
    // 目标名每个目标目录只探测一次(listDir 快照)。
    const pickers = new Map<string, DestNamePicker>();
    const pickerFor = async (dir: string): Promise<DestNamePicker> => {
      let pick = pickers.get(dir);
      if (!pick) {
        pick = await deps.makeUniqueDestPicker(dir);
        pickers.set(dir, pick);
      }
      return pick;
    };
    // dest = dir + src basename。copy 已存在则自动改名(` copy` / ` copy 2`…,picker 负责)。
    // move 不改名(VSCode doHandleExplorerDropOnMove / 剪切粘贴):与目标目录已有项同名 → 原名,整批问一次是否替换
    //(getMultipleFilesOverwriteConfirm,替换 / 取消);picker 返回的不是原名即「已占用」。例外:同批前面已有同名源移入
    //(不能顶掉同批刚移入的)→ 仍取 picker 的不重名名字;同名项正是本项或同批另一项源的上级(/r/A/A → /r;/r/0lib/A 与
    // /r/A/f.ts 同移到 /r)→ 不提供替换(那个源会随它进废纸篓,随后移错 / 找不到;VSCode 同样拒绝「文件会替换包含它的
    // 文件夹」),按原名交给 fs 报已存在。
    // 整批先定名,再确认替换、会顶掉的未保存编辑器。
    const planned: { src: string; dir: string; dest: string; name: string; replace: boolean }[] = [];
    const stat = deps.fs.stat;
    // 两个目录是同一个(跟随符号链接比 dev + ino;比目录而不是比同名项:别处同名的硬链接与源同 inode,但不是同一处)
    const sameDir = async (a: string, b: string): Promise<boolean> => {
      if (stat === undefined) return false;
      const [x, y] = await Promise.all([stat(a), stat(b)]);
      return x.ok && y.ok && x.data.ino === y.data.ino && x.data.dev === y.data.dev && x.data.ino !== 0;
    };
    // 已在目标处、跳过的源(目标文件夹是指向其所在目录的符号链接,`current -> releases/v2`):同名项即源自身 —— 替换会先把源自身
    // 移进废纸篓、随后移动报不存在(VSCode 同样只按路径比较,覆盖时永久删除)。整批先登记(按目标路径):它仍占着这个名字,同批
    // 无论排在它前后的同名项都按「同批源已占用」处理(不提供替换,同直接拖到真实目录)
    const staying = new Set<string>();
    const stayingSources = new Set<string>();
    if (kind === 'move') {
      for (const { src, dir } of items) {
        if (!(await sameDir(dirname(src), dir))) continue;
        staying.add(src);
        deps.onStayed?.(src);
        stayingSources.add(sameNameKey(joinPath(dir, basenamePreserveTrailing(src))));
      }
    }
    // macOS(默认卷大小写 / 规范化都不敏感):`/r/Button/button → /r` 的同名项 `button` 即源的上级 `Button` → 折叠后再比
    //(Windows 的大小写已由 isSameOrInsidePath 折叠、NTFS 区分规范化;Linux 原串 —— 同 VSCode extUri)
    const ancestorKey = isMacRuntime() ? sameNameKey : (p: string): string => p;
    const containsSomeSource = (dest: string): boolean =>
      stayingSources.has(sameNameKey(dest)) ||
      srcs.some((src) => isDestInsideSource(ancestorKey(dest), ancestorKey(src)));
    const batchNames = new Map<string, Set<string>>();
    const batchDests = new Map<string, Set<string>>();
    for (const { src, dir } of items) {
      if (staying.has(src)) continue;
      const name = basenamePreserveTrailing(src);
      const pick = await pickerFor(dir);
      let seen = batchNames.get(dir);
      if (!seen) batchNames.set(dir, (seen = new Set()));
      const key = sameNameKey(name);
      // 文件夹副本不拆扩展名:copy 与 move 的同批同名改名(取 picker 名字的分支)才需要;其余 move 按原名,不读源目录。
      const renames = kind === 'copy' || seen.has(key);
      const isFolder = renames && deps.isDirectory !== undefined && (await deps.isDirectory(src));
      // 移动(非同批同名)只探测原名是否被占:预留了候选名的话,同批后面真叫 `x copy.ts` 的源被判成已占用、确认框多列一项
      const picked = pick(name, isFolder, renames);
      let assigned = batchDests.get(dir);
      if (!assigned) batchDests.set(dir, (assigned = new Set()));
      let dest = picked;
      let replace = false;
      if (kind === 'move' && !seen.has(key) && basenamePreserveTrailing(picked) !== name) {
        if (assigned.has(key)) {
          // 占着原名的是同批前面一项改名后的落点(另一目录的 x.ts 得了 `x copy.ts`,后面来了真叫 `x copy.ts` 的):不顶掉它,换个名字
          // 这一项要改名了:文件夹不拆扩展名(上面的 isFolder 只在 renames 时查)
          dest = pick(name, deps.isDirectory !== undefined && (await deps.isDirectory(src)));
        } else {
          dest = joinPath(dir, name);
          replace = !containsSomeSource(dest);
        }
      }
      planned.push({ src, dir, dest, name, replace });
      assigned.add(sameNameKey(basenamePreserveTrailing(dest)));
      seen.add(key);
    }
    const replacing = planned.filter((p) => p.replace).map((p) => p.name);
    // 移动 / 复制前同批某个源已不在(被外部删除 / 改名,或连按两次粘贴时前一次已移走):先报找不到并中止,不问替换 / 顶掉未保存编辑器
    // 这些执行不了的问题,也不先复制前面的项留下半截粘贴(VSCode pasteFileHandler 剪切与复制同一路径:先 stat 全部源,任一不在整批报错,
    // 之后才做任何确认)
    for (const { src } of planned) {
      const st = await deps.fs.stat?.(src, { noFollow: true });
      if (st !== undefined && !st.ok) {
        toRefresh.add(dirname(src));
        deps.onItemFailed(src, st.code, st.message);
        return;
      }
    }
    if (replacing.length > 0 && (await deps.confirmOverwrite(replacing, false)) !== 'replace') return;
    if (kind === 'move' && !(await deps.confirmMoveOverUnsaved(planned.map(({ src, dest }) => ({ from: src, to: dest }))))) return;
    if (planned.length > 0) deps.onWorkStart?.();
    for (const { src, dir, dest, replace } of planned) {
      // 移动:其下已打开文件正在保存 → 等写完再动盘(先于替换时把目标移到废纸篓;见 pendingSavesUnder)
      const saving = kind === 'move' ? pendingSavesUnder([src]) : undefined;
      if (saving) await saving;
      // 被替换的目标先移到废纸篓(VSCode 覆盖移动是永久删除;这里可从废纸篓找回)。失败(如该卷无废纸篓)→ 该项失败、
      // 中止其余项,不改为永久删除;已不存在(期间被删)照常移动。
      let replacedInTrash = false;
      if (replace) {
        toRefresh.add(dir);
        // 源在确认框开着时被外部删除 / 探测不到:不动目标(否则目标白白进废纸篓,随后移动失败)。VSCode 同样先校验源。
        // 不跟随符号链接:悬空链接本身可以移动(同 file-undo 的 probe)。
        const st = await deps.fs.stat?.(src, { noFollow: true });
        if (st !== undefined && !st.ok) {
          toRefresh.add(dirname(src));
          deps.onItemFailed(src, st.code, st.message);
          return;
        }
        const tr = await deps.fs.trash(dest);
        if (!tr.ok && tr.code !== ERROR_CODES.FS_NOT_FOUND) {
          deps.onItemFailed(src, tr.code, tr.message);
          return;
        }
        replacedInTrash = tr.ok;
        // 在移入之前交出去:移入成功后由 onMoved 把移入项的展开状态带到这里,不能再被作废。
        deps.refreshReplaced(dest);
      }
      const r = kind === 'move' ? await deps.fs.move(src, dest) : await deps.fs.copy(src, dest);
      // 失败项可能已部分落盘 → 照样刷新目标 / 源父目录,但不算移走(不 onMoved)。
      toRefresh.add(dir);
      if (kind === 'move') toRefresh.add(dirname(src));
      if (!r.ok) {
        if (replacedInTrash) deps.onItemFailed(src, r.code, r.message, true);
        else deps.onItemFailed(src, r.code, r.message);
        return;
      }
      if (kind === 'move') deps.onMoved(src, dest);
      else deps.onCopied?.(src, dest);
    }
  } catch (err) {
    deps.onException(err);
  } finally {
    for (const d of toRefresh) deps.refreshDir(d);
  }
}

/** 外部 drop 遇同名文件时用户的选择:全部替换 / 跳过同名项(只写其余)/ 整批取消。 */
export type OverwriteChoice = 'replace' | 'skip' | 'cancel';

/**
 * 询问是否替换同名文件(VSCode getMultipleFilesOverwriteConfirm)。names:冲突的拖入文件名;
 * canSkip:还有不冲突的项(否则「跳过」与「取消」等价,不提供)。
 */
export type ConfirmOverwrite = (names: readonly string[], canSkip: boolean) => Promise<OverwriteChoice>;

/**
 * 外部 OS 文件 drop 进 destDir(row 级与空白/root 级共用)。调用点是 fire-and-forget async:
 * performDrop 恒返 DropResult(A137),但 partitionDropItems / refreshDir 仍可能抛 → 统一 catch
 * 后 notify(A150/A151),不产生 unhandled rejection。仅在有问题时提示;成功由 fs.watch 自动刷新树。
 *
 * 同名(误操作防护,对齐 VSCode ExternalFileImport):写入前 listDir 目标目录一次,与已有文件同名(sameNameKey 折叠)
 * → confirmOverwrite 列出名字问替换 / 跳过 / 取消;与已有文件夹同名 → 不提供替换(文件替换不了文件夹),该项归失败。
 * 目标目录读不到 → 无法判断是否会覆盖,整批不写(fail-closed)。
 * onCreated:写入的全是新文件(无同名,或选了「跳过」)时回报写入路径(撤销栈记录);选「替换」不回报 ——
 * 被替换的原文件无法恢复,撤销只会删掉新文件。
 * openFile:按同名选择过滤后只导入一项、且是文件并写入成功 → 打开它(VSCode ExternalFileImport:explorer.autoOpenDroppedFile
 * 默认开,resourcesFiltered.length === 1 且不是文件夹 → openEditor pinned,不 preserveFocus);文件夹或多项不打开。
 */
export async function dropForeignFilesInto(
  items: DataTransferItemList,
  destDir: string,
  fs: Pick<FsApi, 'listDir' | 'writeBinary'>,
  refreshDir: (dir: string) => void,
  confirmOverwrite: ConfirmOverwrite,
  onCreated?: (paths: string[]) => void,
  openFile?: (path: string) => void,
): Promise<void> {
  try {
    const { files, skippedDirs } = partitionDropItems(items);
    if (files.length === 0 && skippedDirs.length === 0) return;
    let toWrite: readonly File[] = files;
    let replacing = false;
    const folderFailures: DropFailureLine[] = [];
    if (files.length > 0) {
      // exclude: [] —— 判同名按磁盘上的真实子项:默认排除表(.git / Thumbs.db / .DS_Store …)隐藏的同名文件也要确认,否则拖入的同名
      // 文件不经确认覆盖它(VSCode ExternalFileImport 同)
      const listing = await fs.listDir(destDir, { withStats: false, exclude: [] });
      if (!listing.ok) {
        // 带目标文件夹名(同资源管理器读目录失败的句式),只给原因看不出是放进哪个文件夹失败
        notifyNamedFailure('panels.explorer.load_failed_named', { name: basenamePreserveTrailing(destDir) }, listing);
        return;
      }
      const { replaceable, folders } = findDropConflicts(files, listing.data);
      const folderKeys = new Set(folders.map(sameNameKey));
      const replaceKeys = new Set(replaceable.map(sameNameKey));
      if (folderKeys.size > 0) {
        toWrite = files.filter((f) => {
          if (!folderKeys.has(sameNameKey(f.name))) return true;
          folderFailures.push({ name: f.name, code: ERROR_CODES.FS_EEXIST, message: t('errors.FS_EEXIST') });
          return false;
        });
      }
      if (replaceKeys.size > 0) {
        const canSkip = toWrite.some((f) => !replaceKeys.has(sameNameKey(f.name)));
        const choice = await confirmOverwrite(replaceable, canSkip);
        if (choice === 'cancel') return;
        if (choice === 'skip') toWrite = toWrite.filter((f) => !replaceKeys.has(sameNameKey(f.name)));
        else replacing = true;
      }
    }
    const r = await performDrop(toWrite, destDir, fs);
    refreshDir(destDir);
    if (!replacing && r.written.length > 0) onCreated?.([...new Set(r.written)]);
    const imported = toWrite.length + skippedDirs.length + folderFailures.length;
    if (imported === 1 && r.written.length === 1) openFile?.(r.written[0]!);
    if (skippedDirs.length > 0) {
      notify.error(t('errors.folder.skipped_dirs', { count: skippedDirs.length }));
    }
    const failed = folderFailures.length > 0 ? [...folderFailures, ...r.failed] : r.failed;
    if (failed.length > 0) {
      notify.error(
        t('errors.folder.batch_failed', { count: failed.length }) + '\n' + formatDropFailureLines(failed),
        { code: dropFailureCodes(failed) },
      );
    }
  } catch (err) {
    notifyThrownError(err);
  }
}
