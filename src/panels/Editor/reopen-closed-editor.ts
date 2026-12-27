// workbench.action.reopenClosedEditor(⇧⌘T):重新打开最近关闭的编辑器(对齐 VSCode HistoryService.reopenLastClosedEditor)。
// 取栈顶:原编辑器组还在 → 回原组,否则落到活动组(popout 子窗里触发 → 落在该子窗里,见 targetOf);按关闭时的位置插回、
// 激活并聚焦;视图状态经跨重启恢复的回填还原。
// 目标组已打开该文件 / 文件读不到 → 跳过这条取下一条(VSCode 同,不提示)。BDD: src/__tests__/editor-reopen-closed/

import {
  beginUserActivation,
  createTab,
  editorGroupIdsOf,
  getUserActivationGen,
  groupStickyTabsOf,
  groupTabsOf,
  withEncoding,
  useEditorStore,
  type EditorTab,
} from '@/stores/editor.store';
import { leftWorkspaceSince, workspaceRootChangedSince, type EditorFileDeps } from './editor-file-actions';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { editorFileDeps } from './editor-file-deps';
import { findEditorFileTabByPath } from './editor-tab-lookup';
import { seedPersistedEditorViewState } from './editor-view-state-cache';
import { captureEditorFocusIntent, type EditorFocusIntent } from './editor-focus-registry';
import { holdReopeningEditor, popRecentlyClosedEditorBatch, type RecentlyClosedEditor } from './recently-closed-editors';
import type { DockviewGroupPanel } from 'dockview-react';
import { getDockApi } from '@/shell/dock/dock-api-ref';
import { editorGroupInDocument, popoutGroupOfDocument } from '@/shell/dock/group-mru';
import { getCommandDocument } from '@/shell/dock/popout-documents';
import { editorGroupForOpen } from './editor-open-group';
import { tWithFallback } from '@/i18n/translate';
import { nextEditorGroupId } from '../../../electron/shared/editor-group-id';

/** 重新打开栈顶一批已关闭的编辑器(跳过已打开 / 读不到的);重新打开了至少一个 → true,栈里没有可开的 → false。 */
export async function reopenClosedEditor(deps: EditorFileDeps = editorFileDeps): Promise<boolean> {
  // 触发窗口与焦点意图(含来源:插件执行 → 不激活窗口,见 withoutWindowActivation)在第一个 await 前读出(之后不再是热键分发 /
  // 插件执行的同步上下文)
  const doc = getCommandDocument();
  const focusIntent = captureEditorFocusIntent();
  // 一次重新打开栈顶的一整批(同一同步轮内关闭的,如关闭其他 / 全部关闭;VSCode dce300ee2c)。整批都打不开 → 取上一批
  // (打不开的已出栈,不会死循环)。按关闭的倒序插回:每条记录的位置是它关闭那一刻的,倒序逐个插回即复原关闭前的排列
  //(取舍:VSCode 按关闭顺序逐个以记录的 index 打开,同一组里连续关闭的会排反)。激活与焦点给最后关闭的那个(VSCode 按
  // 关闭顺序打开,最后打开的即它),其余只在后台插回。
  // 读盘在途时切换 / 关闭了工作区:已出栈的同批条目里不在新根内的不再打开(setRoot 清栈清不到已出栈的;同 setRoot 的规则,
  // 新根内的照常重开 —— 切到父目录 / 同一目录的另一种写法),并且这次重新打开到本批为止:被挡下的不算「打不开」,不连锁重开上一批。
  // 用户激活:⇧⌘T 只有真的重开出一个 tab 才算一次用户选择(见 claimReopenActivation)—— 按键时只记下当时的代际与先后序号,
  // 不占代际:栈空 / 条目都已打开 / 都读不到(什么都没重开)时,此前在途的打开读完照常激活;读盘期间用户又打开 / 切到别的文件 →
  // 这次重开的(含连锁取的上一批)都只在后台插回。
  const activation: ReopenActivation = { base: getUserActivationGen(), seq: ++reopenSeq };
  const rootAtStart = useWorkspaceStore.getState().root;
  for (let batch = popRecentlyClosedEditorBatch(); batch.length > 0; batch = popRecentlyClosedEditorBatch()) {
    let reopened = false;
    for (const entry of batch.reverse()) {
      if (leftWorkspaceSince(rootAtStart, entry.path)) continue;
      if (await reopenEntry(entry, deps, doc, reopened ? null : focusIntent, rootAtStart, activation)) reopened = true;
    }
    if (reopened || workspaceRootChangedSince(rootAtStart)) return reopened;
  }
  return false;
}

/** 这次 ⇧⌘T 的用户激活代际(第一条真要处理的记录处才开,整次只开一次)。 */
type ReopenActivation = { readonly base: number; readonly seq: number };

let reopenSeq = 0;
/**
 * 由 ⇧⌘T 连续占下的一段用户激活代际:start = 这一段第一次占位那次按键时的代际,end = 最后占下的代际,maxSeq = 占过位的按键里
 * 最晚的序号。end 仍是当前代际 ⇔ 这一段之后没有别的用户选择。
 */
let reopenClaims: { start: number; end: number; maxSeq: number } | null = null;

/**
 * 这次 ⇧⌘T 重开出的 tab 是否该激活:按键之后没有别的用户选择 → 占下一个新代际(此前在途的打开读完只在后台加入)并返回 true。
 * 「没有别的用户选择」= 代际仍是按键时的值,或只被**更早按下**的另一次 ⇧⌘T 占过(两次读盘重叠:后按的那次是更晚的选择,
 * 不论谁先读完)。
 */
function claimReopenActivation(a: ReopenActivation): boolean {
  const cur = getUserActivationGen();
  const c = reopenClaims;
  // 这一段仍是当前、自己的按键落在这一段之内(start <= base:按键之后只有 ⇧⌘T 占过位)、且占过位的都不比自己晚按
  const chained = c !== null && c.end === cur && c.start <= a.base && c.maxSeq <= a.seq;
  if (cur !== a.base && !chained) return false;
  const gen = beginUserActivation();
  reopenClaims = chained ? { start: c.start, end: gen, maxSeq: a.seq } : { start: a.base, end: gen, maxSeq: a.seq };
  return true;
}

/** 目标:已有的编辑器组,或在 popout 子窗的这个 dock 组里 / 主窗('main')新建一个编辑器组。 */
type ReopenTarget = { readonly groupId: string } | { readonly createIn: DockviewGroupPanel | 'main' };

/**
 * 主窗里触发:原组还在 → 原组;否则活动组。popout 子窗里触发(⇧⌘T 在子窗分发;按触发窗口判断,不看全局活动面板 ——
 * 点标题栏切窗口不改活动组)→ 落在该子窗(VSCode:辅助窗口里重开落到该窗口的编辑器组;否则在主窗打开而子窗毫无反馈,
 * renderer 也无激活主窗的通路):原组在该子窗 → 原组;否则子窗里的编辑器组(活动组优先);子窗里没有编辑器组 → 在子窗里
 * 新建一个(同子窗里拆分)。
 */
function targetOf(entry: RecentlyClosedEditor, doc: Document): ReopenTarget {
  const s = useEditorStore.getState();
  const groups = editorGroupIdsOf(s);
  const api = getDockApi();
  const popout = api && doc !== document ? popoutGroupOfDocument(api, doc) : undefined;
  if (api && popout) {
    const here = groups.filter((id) => api.getPanel(id)?.group === popout);
    const pick = [entry.groupId, s.activeGroupId].find((id) => here.includes(id)) ?? here[0];
    return pick !== undefined ? { groupId: pick } : { createIn: popout };
  }
  if (groups.includes(entry.groupId)) return { groupId: entry.groupId };
  // 原组已不在 → 主窗的编辑器组(活动编辑器组可能在子窗:从子窗切回主窗时它仍停在子窗);主窗没有编辑器组而活动编辑器组
  // 在子窗 → 在主窗新建一个(同打开文件,见 editor-open-group;VSCode 主窗总保留一个编辑器组)
  const main = api ? editorGroupInDocument(api, document, s.activeGroupId) : undefined;
  if (main !== undefined) return { groupId: main };
  return api?.getPanel(s.activeGroupId)?.api.location.type === 'popout' ? { createIn: 'main' } : { groupId: s.activeGroupId };
}

function openInTargetGroup(entry: RecentlyClosedEditor, doc: Document): boolean {
  const target = targetOf(entry, doc);
  if (!('groupId' in target)) return false;
  // 与下面找「已在别的组打开」同一口径(mac 上 NFC / NFD 是同一文件):口径不一时,只差规范化形式的已开 tab 被当成重开成功、吃掉这条
  return findEditorFileTabByPath(groupTabsOf(useEditorStore.getState(), target.groupId), entry.path) !== null;
}

/** 在 popout 子窗的 dock 组里新建空编辑器组(同一 dock 组里的另一个面板,同子窗里拆分)/ 在主窗新建;组数已达上限 → null。 */
function createGroupIn(group: DockviewGroupPanel | 'main'): string | null {
  if (group === 'main') return editorGroupForOpen(document) ?? null;
  const api = getDockApi();
  if (!api) return null;
  const s = useEditorStore.getState();
  const id = nextEditorGroupId([...editorGroupIdsOf(s), ...api.panels.map((p) => p.id)]);
  if (!s.splitGroup(s.activeGroupId, id, null)) return null;
  api.addPanel({
    id,
    component: 'editor',
    title: tWithFallback('panels.editor.title', 'Editor'),
    params: { titleKey: 'panels.editor.title' },
    position: { referenceGroup: group },
  });
  return id;
}

async function reopenEntry(
  popped: RecentlyClosedEditor,
  deps: EditorFileDeps,
  doc: Document,
  focusIntent: EditorFocusIntent | null,
  rootAtStart: string | null,
  activation: ReopenActivation,
): Promise<boolean> {
  // 读盘在途时原组被关(组 id 按最小空号复用,之后新拆出的同 id 组是无关的组)→ 落到活动组,同栈里的条目
  const held = holdReopeningEditor(popped);
  try {
    return await reopenHeldEntry(held.current, deps, doc, focusIntent, rootAtStart, activation);
  } finally {
    held.release();
  }
}

async function reopenHeldEntry(
  current: () => RecentlyClosedEditor,
  deps: EditorFileDeps,
  doc: Document,
  /** null = 同批里已重新打开过一个:只在后台插回(不激活、不取焦点、不开新的用户激活代际)。 */
  focusIntent: EditorFocusIntent | null,
  rootAtStart: string | null,
  activation: ReopenActivation,
): Promise<boolean> {
  let entry = current();
  if (openInTargetGroup(entry, doc)) return false;
  const store = useEditorStore;
  // 文档已在别的组打开 → 在目标组再打开它(共享同一文档,不重新读盘)
  let tab: EditorTab | null = findEditorFileTabByPath(store.getState().tabs, entry.path);
  if (!tab) {
    let r;
    try {
      r = await (entry.encoding === undefined
        ? deps.fs.readFile(entry.path)
        : deps.fs.readFile(entry.path, { encoding: entry.encoding }));
    } catch {
      return false;
    }
    if (!r.ok) return false;
    entry = current();
    // 读盘在途时切换 / 关闭了工作区(同 openTabWith):不在新工作区里建出旧根文件的标签
    if (leftWorkspaceSince(rootAtStart, r.pathOnDisk ?? entry.path)) return false;
    // 关闭后外部只改了大小写(大小写不敏感的卷上旧拼写照样读得到):按磁盘上的拼写复检 / 建 tab(同 openFileByPath 的 pathOnDisk),
    // 否则同一文件开出两个 tab(a.ts 与已开的 A.ts)、或 tab 名与磁盘 / 资源管理器对不上
    const onDisk = r.pathOnDisk ?? entry.path;
    if (openInTargetGroup(entry, doc) || (onDisk !== entry.path && openInTargetGroup({ ...entry, path: onDisk }, doc))) return false;
    tab = findEditorFileTabByPath(store.getState().tabs, entry.path) ?? findEditorFileTabByPath(store.getState().tabs, onDisk);
    if (!tab) {
      const created = createTab(onDisk, r.data, r.realPath, r.encoding);
      tab = entry.encoding === undefined ? created : withEncoding(created, created.encoding ?? 'utf8', true);
    }
  }
  const id = tab.id;
  const target = targetOf(entry, doc);
  const latest = focusIntent !== null && claimReopenActivation(activation);
  // 读盘期间用户已切走(只在后台插回)→ 不为此新建组(会抢激活),落到活动组
  const created = 'groupId' in target || !latest ? null : createGroupIn(target.createIn);
  const groupId = 'groupId' in target ? target.groupId : (created ?? useEditorStore.getState().activeGroupId);
  // 关闭时的视图状态回填到重新打开它的组(视图状态按组 + 文件,不影响该文件在别的组里的视图;BDD: src/__tests__/editor-view-state-groups/)
  if (entry.viewState) seedPersistedEditorViewState(id, entry.viewState, groupId);
  const where = { groupId, index: entry.index };
  store.getState().openTab(tab, latest ? where : { ...where, activate: false, requestFocus: false });
  // openTab 可能拒开(tab 数 / 路径长度上限)
  if (!groupTabsOf(store.getState(), groupId).some((t) => t.id === id)) return false;
  // 关闭时固定 → 仍固定(VSCode doReopenLastClosedEditor 以 sticky 打开):原位置在目标组固定区内 → 插回该位置,
  // 否则落在固定区末尾(VSCode 此时去掉 index)。openTab 已把它排在固定区之后。
  if (entry.sticky === true) {
    const s = store.getState();
    if (entry.index < groupStickyTabsOf(s, groupId).length) s.moveTab(id, groupId, groupId, entry.index);
    else s.pinEditor(id, groupId);
  }
  if (latest) focusIntent?.focus(id, groupId);
  return true;
}
