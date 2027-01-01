// 用户主动打开文件失败的统一提示(Explorer 点击文件 / Quick Open 选中文件 / 编辑器内文件链接共用;此前两处各写一份并已分叉),
// 以及编辑器保存失败提示(同一「动作 文件名：原因」格式)。
import { t } from '@/i18n';
import { localizeErrorByCode } from '@/lib/localize-error';
import { failureOf, type Failure } from '@/lib/failure-of';
import { notify, type NotifyAction } from './notify';
import { notifyNamedFailure } from './notify-thrown-error';
import { promptOpenWithEncoding } from '@/plugins/editor-encoding/store';
import { useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { pathEquals } from '@/lib/path-cross';
import { ERROR_CODES } from '../../electron/shared/error-codes';
import { isTextEncodingId, TEXT_ENCODINGS, type TextEncodingId } from '../../electron/shared/text-encoding';

/** `「打开失败」 <name>：<按 code 本地化的原因>`(冒号随语言),toast 附 code。调用方已自行 console 记录时传 mirror:false。 */
export function notifyOpenFailed(
  name: string,
  failure: Failure,
  opts?: { readonly mirror: false },
): void {
  notify.error(
    fileFailureText(t('quick_open.open_failed'), name, failure),
    opts ? { code: failure.code, mirror: false } : { code: failure.code },
  );
}

/**
 * 还原(从磁盘重新加载、放弃未保存修改)失败:`未能还原「<name>」：<原因>`,同 VSCode genericRevertError「Failed to revert '{0}': {1}」
 *(还原文件命令 / 冲突时「放弃更改并重新加载」/ 冲突比较「使用磁盘版本」共用)。此前只弹原因(如「找不到文件」),看不出是哪个文件。
 * name:同保存失败提示,调用方按 editorTabTitle 取(搜索编辑器「搜索: …」、无标题「Untitled-N」,不露内部标识)。
 */
export function notifyRevertFailed(name: string, failure: Failure): void {
  notifyNamedFailure('panels.editor.revert_failed', { name }, failure);
}

/**
 * 保存失败的统一提示(显式保存 / 关闭时保存 / 覆盖确认后的重试):`「保存失败」 <name>：<原因>`,同 VSCode
 * 「Failed to save 'note.txt': …」—— 此前只弹按 code 本地化的原因(如「文件 I/O 错误」),看不出是哪个文件、什么动作。
 * actions:通知上的按钮(按错误类型给「另存为… / 重试」,见 EditorPanel saveFailureActions)。
 */
export function notifySaveFailed(
  name: string,
  failure: Failure,
  actions?: readonly NotifyAction[],
  /** 给了 → 同一文件只留最新一条保存失败提示(见 saveFailureNotifyKey)。 */
  filePath?: string,
  /** 原因文案的插值参数(如磁盘冲突说明里的保存键 `{hotkey}`)。 */
  reasonParams?: Parameters<typeof localizeErrorByCode>[2],
): void {
  const replace = filePath === undefined ? null : { replaceKey: trackSaveFailureNotice(filePath) };
  notify.error(
    t('common.label_detail', { label: `${t('editor.save_failed')} ${name}`, detail: saveFailureReason(failure, reasonParams) }),
    actions !== undefined && actions.length > 0 ? { code: failure.code, actions, ...replace } : { code: failure.code, ...replace },
  );
}

/**
 * 保存失败提示的 replaceKey:同一文件反复保存失败(⌘S 重试、自动保存)只保留最新一条,不叠成「×2」(VSCode TextFileSaveErrorHandler
 * 每个文件只留最近一次保存错误的通知)。BDD: src/__tests__/save-in-place/save-failure-notice.spec.tsx
 */
export function saveFailureNotifyKey(filePath: string): string {
  return `editor.save-failed:${filePath}`;
}

// 显示过保存失败提示的文件(按 tab 路径)。提示描述的情况不再成立时关掉它(VSCode TextFileSaveErrorHandler 在 onDidSave /
// onDidRevert 时 close 该文件的通知):之后保存成功 / 还原(editor-file-actions、save-as 调 dismissSaveFailureNotice)、
// tab 关闭(含「不保存」关闭 —— VSCode 那是一次还原;Continuo 的「另存为… / 重试」按钮随 tab 关闭失效,不留点了没反应的按钮)。
// 此前只在下一次失败时替换,保存成功后提示仍在、按钮无反应。BDD: src/__tests__/save-in-place/save-failure-notice.spec.tsx
const shownSaveFailures = new Set<string>();
let unsubClosedTabs: (() => void) | null = null;

/** 记下该文件显示了保存失败提示(tab 关闭时关掉它),返回提示的 replaceKey。 */
export function trackSaveFailureNotice(filePath: string): string {
  shownSaveFailures.add(filePath);
  unsubClosedTabs ??= useEditorStore.subscribe((s, prev) => {
    if (s.tabs === prev.tabs) return;
    for (const path of shownSaveFailures) {
      if (!s.tabs.some((tab) => tab.filePath === path)) dismissSaveFailureNotice(path);
    }
  });
  return saveFailureNotifyKey(filePath);
}

/** 关掉该文件的保存失败提示(没有则无操作)。 */
export function dismissSaveFailureNotice(filePath: string): void {
  if (!shownSaveFailures.delete(filePath)) return;
  notify.dismissKey(saveFailureNotifyKey(filePath));
  if (shownSaveFailures.size === 0) {
    unsubClosedTabs?.();
    unsubClosedTabs = null;
  }
}

/**
 * 保存失败的原因:磁盘空间不足明说「磁盘上的原文件未改动」—— 保存报 FS_NO_SPACE 只有两种来路,都不改动原文件:原地写的空间预检拒绝
 *(一个字节不写)、写失败后回滚并读回核对一致;写到 tmp 再 rename 的路径失败时目标不动。没能还原另报 FS_SAVE_ORIGINAL_DAMAGED。
 */
export function saveFailureReason(failure: Failure, params?: Parameters<typeof localizeErrorByCode>[2]): string {
  if (failure.code === ERROR_CODES.FS_NO_SPACE) return t('editor.save_no_space_unchanged');
  // 编码后的内容超过写入上限(errors.FS_FILE_TOO_LARGE 是打开语境「无法打开」)
  if (failure.code === ERROR_CODES.FS_FILE_TOO_LARGE) return t('editor.save_too_large');
  // 保存前读盘比对时磁盘内容已被外部改成按当前编码解不了码的内容(GBK / 所选编码不可逆 / 二进制):这几个码的通用文案是打开语境
  //(「请选择编码后打开」),保存时换成保存语境 —— 磁盘上的版本没被覆盖。
  if (
    failure.code === ERROR_CODES.FS_UNKNOWN_ENCODING ||
    failure.code === ERROR_CODES.FS_DECODE_FAILED ||
    failure.code === ERROR_CODES.FS_NOT_UTF8
  ) {
    return t('editor.save_disk_undecodable');
  }
  // 表示不了的字符:写出实际尝试写入的编码(「通过编码保存」/ 待写编码丢弃后状态栏已回到磁盘编码,通用文案读起来像磁盘编码表示不了)
  const encoding = failure.details?.encoding;
  if (failure.code === ERROR_CODES.FS_UNENCODABLE && isTextEncodingId(encoding)) {
    return t('encoding_picker.unencodable', { encoding: TEXT_ENCODINGS[encoding].labelLong });
  }
  return localizeErrorByCode(failure.code, failure.message, params);
}

/** `<动作> <文件名>：<按 code 本地化的原因>`(冒号随语言)。打开 / 保存 / 自动保存失败共用。 */
export function fileFailureText(action: string, name: string, failure: Failure): string {
  const reason = localizeErrorByCode(failure.code, failure.message);
  return t('common.label_detail', { label: `${action} ${name}`, detail: reason });
}

/**
 * 打开文件并在失败时提示:`ok:false` 结果与 reject 两个分支都走 notifyOpenFailed(此前 Explorer / Quick Open / 编辑器
 * 链接三处各自 try / then-catch,历史上多次只处理了一个分支 —— A127 / A141 / P1-AX)。给 logTag 时由这里记 console
 * 并关闭 toast 的 mirror(避免双写)。不抛;返回是否打开成功(成功后要不要把焦点交给编辑器由调用方定)。
 */
/** 记下此刻的工作区根;返回的函数回答「之后换过文件夹没有」(同一文件夹换写法 —— Windows 大小写 —— 不算,同 setRoot 的判定)。 */
function workspaceLeftSinceNow(): () => boolean {
  const then = useWorkspaceStore.getState().root;
  return () => {
    const now = useWorkspaceStore.getState().root;
    return then === null || now === null ? then !== now : !pathEquals(then, now);
  };
}

type OpenResult = { readonly ok: true } | ({ readonly ok: false } & Failure);

export async function openFileOrNotify(
  open: () => Promise<OpenResult>,
  name: string,
  logTag?: string,
  /**
   * 文件不是 UTF-8(FS_UNKNOWN_ENCODING)时改为弹编码选择器,选定后用 openWithEncoding(encoding) 重新打开(失败照常提示),
   * 不弹「打开失败」;返回 false(这次没打开)。缺省 → 照常提示。BDD: src/__tests__/editor-text-encoding/
   */
  openWithEncoding?: (encoding: TextEncodingId) => Promise<OpenResult>,
): Promise<boolean> {
  let failure: Failure | null = null;
  try {
    const r = await open();
    if (!r.ok) failure = r;
  } catch (err) {
    failure = failureOf(err);
  }
  if (failure === null) return true;
  if (failure.code === ERROR_CODES.FS_UNKNOWN_ENCODING && openWithEncoding !== undefined) {
    // 选择器开着时换了文件夹再选编码:不打开(同「恢复失败」提示;否则旧根的文件开进新工作区)
    const left = workspaceLeftSinceNow();
    promptOpenWithEncoding(name, (encoding) =>
      openFileOrNotify(async () => (left() ? { ok: true } : openWithEncoding(encoding)), name, logTag),
    );
    return false;
  }
  if (logTag === undefined) {
    notifyOpenFailed(name, failure);
    return false;
  }
  console.warn(`[${logTag}] open file failed:`, failure.code, failure.message);
  notifyOpenFailed(name, failure, { mirror: false });
  return false;
}

let restoreFailedSeq = 0;

/**
 * 会话恢复(重启 / 切换文件夹)时 tab 因编码读不出被跳过(上次选定的编码已不可逆 / 不是 UTF-8 且无记录):
 * `「恢复失败」 <name>：<原因>`,附「通过编码重新打开」→ 编码选择器,选定后按该编码打开(失败照常提示)。
 * 不静默改用别的编码打开(可能是错码)。BDD: src/__tests__/editor-text-encoding/(encoding-restart.spec.ts)
 */
export function notifyRestoreEncodingFailed(
  name: string,
  failure: Failure,
  openWithEncoding: (encoding: TextEncodingId) => Promise<OpenResult>,
  /** 文件路径:同一文件再次恢复失败只留最新一条。缺省 = 每次一条。 */
  path?: string,
): void {
  // 文案只含文件名:不同目录下的同名文件会被「同文案合并」成一条 ×2,按钮只剩后一个文件的 → 各用各的 key,一文件一条
  restoreFailedSeq += 1;
  const replaceKey = `restore-encoding-failed:${path ?? `#${restoreFailedSeq}`}`;
  // 提示是粘性的:换了文件夹之后再点(或选择器开着时换了文件夹再选编码)不再打开 —— 那是上一个工作区的恢复
  //(VSCode 换文件夹重载窗口,通知不保留)。否则旧根的文件开进新工作区。
  const left = workspaceLeftSinceNow();
  notify.error(fileFailureText(t('editor.restore_failed'), name, failure), {
    code: failure.code,
    replaceKey,
    actions: [
      {
        label: t('encoding_picker.reopen'),
        run: () => {
          if (left()) return;
          promptOpenWithEncoding(name, (encoding) =>
            openFileOrNotify(async () => (left() ? { ok: true } : openWithEncoding(encoding)), name),
          );
        },
      },
    ],
  });
}
