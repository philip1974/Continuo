// 组增删时的尺寸(对齐 VSCode workbench.editor.splitSizing 默认 'auto';BDD: src/__tests__/dock-group-sizes/ 5–6):
// - 加组:所在那一排原本等宽(差 ≤ 2px)→ 等分;否则新组与参照组对半分参照组原来的尺寸,其它组不变(SplitView.addView
//   Sizing.Auto → areViewsDistributed ? distribute : split(参照));拆出与该排垂直的新组时参照组原位置一分为二。
// - 删组:那一排原本等宽 → 等分;否则尺寸并给左(上)邻组,第一个则给右(下)邻组(Grid.removeView Sizing.Auto(index === 0 ? 1 :
//   index − 1))。Continuo 的侧栏组(搜索)与编辑器组同在一个网格:邻组是侧栏组时改给另一侧邻组(VSCode 侧栏不在编辑器网格里)。
// - 「等宽」判断与等分只在那一排与增删组同类的组之间(编辑器组 / 终端等其它组;VSCode 编辑器网格里只有编辑器组,终端面板不在
//   其中),其它类尺寸不变:如 [476(编辑器), 476(终端)] ⌘\ → [238, 238, 476]。
// - 移动组(拖 dock tab 到边缘,源组只有它)= 先删后加。
// - 激活的编辑器组被缩到最小(宽或高等于最小值)→ 只在编辑器组之间展开(VSCode doSetGroupActive → doRestoreGroup)。
// dockview 6 加删组固定 Sizing.Distribute(baseComponentGridview doAddGroup / doRemoveGroup),没有公开选项:这里记下每次布局后
// 网格的结构与尺寸,组集合 / 结构变化后(微任务,dockview 本轮增删完成)按上一份记录算出 VSCode 的目标尺寸,经网格分支
// resizeChild 写回(同 group-sizes 的内部结构访问;结构不符 → 不动)。参照组:拆分入口(splitEditor)/ dock 拖放(onWillDrop 的
// 目标组)记下;没有记录 → 新组左(上)侧紧邻的组,没有则右(下)侧。组按对象认:整体换布局(fromJSON,组全是新对象)、
// 同一轮增删多个组、组被隐藏(最大化)时不动。
// Ported from microsoft/vscode (MIT,见 LICENSE-3RD-PARTY.md):src/vs/base/browser/ui/splitview/splitview.ts(Sizing.Auto /
// areViewsDistributed)、src/vs/base/browser/ui/grid/grid.ts(removeView Sizing.Auto)、
// src/vs/workbench/browser/parts/editor/editorPart.ts(doRestoreGroup)。

import type { DockviewApi, DockviewGroupPanel } from 'dockview-react';
import { gridRoot, isBranch, notifyChanged, restoreMinimizedGroup, type BranchLike, type GridNodeLike } from './group-sizes';
import { isSidePanelGroup } from './side-panel';
import { isEditorGroupId } from '../../../electron/shared/editor-group-id';
import { coApp } from '@/plugins/co-app';

interface Leaf {
  /** 组对象的标识(按对象而非组 id:整体换布局 fromJSON 新建的组即使 id 相同也算新组)。 */
  readonly id: string;
  /** 侧栏组(搜索 / 调试)/ 编辑器组 / 其它(终端等)。 */
  readonly kind: Kind;
}
type Kind = 'side' | 'editor' | 'other';
interface Branch {
  orientation: string;
  children: Model[];
  /** 子节点沿本排方向的尺寸;null = 不管(dockview 的分法即目标,如新拆出的垂直分支对半)。 */
  sizes: number[] | null;
}
type Model = Leaf | Branch;

const isModelBranch = (m: Model): m is Branch => 'children' in m;

function allLeaves(m: Model, out: Leaf[] = []): Leaf[] {
  if (isModelBranch(m)) for (const c of m.children) allLeaves(c, out);
  else out.push(m);
  return out;
}
const leaves = (m: Model): string[] => allLeaves(m).map((l) => l.id);
const keyOf = (m: Model): string => leaves(m).sort().join('\n');
/** 结构签名(不含尺寸)。 */
const shapeOf = (m: Model): string => (isModelBranch(m) ? `${m.orientation}(${m.children.map(shapeOf).join(',')})` : m.id);

const tokens = new WeakMap<object, string>();
let nextToken = 0;
function tokenOf(group: object): string {
  let token = tokens.get(group);
  if (token === undefined) {
    nextToken += 1;
    token = `g${nextToken}`;
    tokens.set(group, token);
  }
  return token;
}

/** 网格 → 模型;有隐藏的组(最大化)/ 结构不符 → undefined。 */
function read(node: GridNodeLike): Model | undefined {
  if (!isBranch(node)) {
    const group = node.view as DockviewGroupPanel | undefined;
    if (!group || !Array.isArray(group.panels)) return undefined;
    return { id: tokenOf(group), kind: isSidePanelGroup(group) ? 'side' : isEditorDockGroup(group) ? 'editor' : 'other' };
  }
  const children: Model[] = [];
  const sizes: number[] = [];
  for (let i = 0; i < node.children.length; i += 1) {
    if (!node.isChildVisible(i)) return undefined;
    const child = read(node.children[i]!);
    if (!child) return undefined;
    children.push(child);
    sizes.push(node.getChildSize(i));
  }
  return { orientation: node.orientation ?? '', children, sizes };
}

const clone = (m: Model): Model =>
  isModelBranch(m) ? { orientation: m.orientation, children: m.children.map(clone), sizes: m.sizes && [...m.sizes] } : m;

function pathTo(m: Model, id: string): Array<{ branch: Branch; index: number }> | undefined {
  if (!isModelBranch(m)) return undefined;
  for (let i = 0; i < m.children.length; i += 1) {
    const child = m.children[i]!;
    if (!isModelBranch(child) && child.id === id) return [{ branch: m, index: i }];
    const rest = pathTo(child, id);
    if (rest) return [{ branch: m, index: i }, ...rest];
  }
  return undefined;
}

const distributed = (sizes: readonly number[]): boolean => Math.max(...sizes) - Math.min(...sizes) <= 2;

/** 子树的类别:全是编辑器组 → 'editor';单个侧栏组 → 'side';其它(终端、混放)→ 'other'。 */
const kindOf = (m: Model): Kind =>
  isModelBranch(m) ? (allLeaves(m).every((l) => l.kind === 'editor') ? 'editor' : 'other') : m.kind;

/**
 * 那一排里参与 Auto 分配的子节点下标:与 kind 同类的子节点(VSCode 编辑器网格只有编辑器组,终端面板 / 侧栏不在其中 ——
 * 「是否等宽」与等分只在同类之间算,其它类尺寸不变);没有同类 → 整排。
 */
function sizingMembers(branch: Branch, kind: Kind, exclude?: number): number[] {
  const all = branch.children.map((_, i) => i).filter((i) => i !== exclude);
  const same = all.filter((i) => kindOf(branch.children[i]!) === kind);
  return same.length > 0 ? same : all;
}

/** 删掉组 id(VSCode Sizing.Auto);只剩一个子节点的分支并入上一级(同 dockview / VSCode gridview.removeView)。 */
function removeLeaf(root: Branch, id: string): boolean {
  const path = pathTo(root, id);
  if (!path) return false;
  const { branch, index } = path[path.length - 1]!;
  const sizes = branch.sizes;
  if (sizes) {
    const removed = sizes[index]!;
    const rest = sizingMembers(branch, kindOf(branch.children[index]!), index);
    if (distributed([removed, ...rest.map((i) => sizes[i]!)])) {
      const share = rest.reduce((a, i) => a + sizes[i]!, removed) / rest.length;
      for (const i of rest) sizes[i] = share;
    } else {
      // 左(上)邻,第一个则右(下)邻;左邻是侧栏组 → 右邻
      const left = rest.filter((i) => i < index);
      const right = rest.filter((i) => i > index);
      let ref = left.length > 0 ? left[left.length - 1]! : right[0]!;
      if (kindOf(branch.children[ref]!) === 'side' && left.length > 0 && right.length > 0) ref = right[0]!;
      sizes[ref] = sizes[ref]! + removed;
    }
    sizes.splice(index, 1);
  }
  branch.children.splice(index, 1);
  if (branch.children.length !== 1) return true;
  const only = branch.children[0]!;
  if (path.length === 1) {
    if (isModelBranch(only)) {
      root.children = only.children;
      root.sizes = only.sizes;
      root.orientation = only.orientation;
    }
    return true;
  }
  const { branch: grand, index: at } = path[path.length - 2]!;
  if (isModelBranch(only)) {
    grand.children.splice(at, 1, ...only.children);
    grand.sizes = grand.sizes && only.sizes ? [...grand.sizes.slice(0, at), ...only.sizes, ...grand.sizes.slice(at + 1)] : null;
  } else {
    grand.children[at] = only;
  }
  return true;
}

/** 按真实网格里组 id 的位置把它加进模型(VSCode Sizing.Auto,参照组 ref)。找不到参照 → false(不按 VSCode 调)。 */
function insertLeaf(model: Branch, real: Branch, id: string, hint: string | undefined): boolean {
  const realPath = pathTo(real, id);
  if (!realPath) return false;
  const { branch: rp, index: j } = realPath[realPath.length - 1]!;
  const leafAt = (i: number): string | undefined => {
    const n = rp.children[i];
    return n && !isModelBranch(n) ? n.id : undefined;
  };
  const ref =
    hint !== undefined && (leafAt(j - 1) === hint || leafAt(j + 1) === hint) ? hint : (leafAt(j - 1) ?? leafAt(j + 1));
  if (ref === undefined) return false;
  const after = leafAt(j - 1) === ref;
  const path = pathTo(model, ref);
  if (!path) return false;
  const { branch, index } = path[path.length - 1]!;
  const leaf: Leaf = { id, kind: kindOf(rp.children[j]!) };
  if (branch.orientation !== rp.orientation) {
    branch.children[index] = { orientation: rp.orientation, children: after ? [branch.children[index]!, leaf] : [leaf, branch.children[index]!], sizes: null };
    return true;
  }
  const sizes = branch.sizes;
  if (sizes) {
    const members = sizingMembers(branch, leaf.kind);
    let size: number;
    if (distributed(members.map((i) => sizes[i]!))) {
      size = members.reduce((a, i) => a + sizes[i]!, 0) / (members.length + 1);
      for (const i of members) sizes[i] = size;
    } else {
      size = sizes[index]! / 2;
      sizes[index] = size;
    }
    sizes.splice(after ? index + 1 : index, 0, size);
  }
  branch.children.splice(after ? index + 1 : index, 0, leaf);
  return true;
}

/** 由变化前的模型与变化后的网格算出目标模型;算不出(多个组增删、整体换布局)→ undefined。 */
function target(
  before: Branch,
  after: Branch,
  hint: string | undefined,
  moved: string | undefined,
  active: string | undefined,
): Branch | undefined {
  const was = new Set(leaves(before));
  const now = new Set(leaves(after));
  const removed = [...was].filter((id) => !now.has(id));
  const added = [...now].filter((id) => !was.has(id));
  if (removed.length > 1 || added.length > 1) return undefined;
  // 侧栏组(搜索 / 调试)自带初始宽、关掉时由 side-panel-width 记宽:它自身的增删不按编辑器组规则调(VSCode 侧栏不在编辑器网格里)
  const sides = new Set([...allLeaves(before), ...allLeaves(after)].filter((l) => l.kind === 'side').map((l) => l.id));
  if ([...removed, ...added].some((id) => sides.has(id))) return undefined;
  const model = clone(before) as Branch;
  if (removed.length === 0 && added.length === 0) {
    // 组集合不变、结构变了:移动了一个组(先删后加)。找删掉它后两边结构相同的那个组(同排两组互换时两个都符合:优先被拖的组,
    // 其次移动后成为活动组的)
    const prefer = [moved, active].filter((id): id is string => id !== undefined && was.has(id));
    for (const id of new Set([...prefer, ...was])) {
      const a = clone(before) as Branch;
      const b = clone(after) as Branch;
      removeLeaf(a, id);
      removeLeaf(b, id);
      if (shapeOf(a) !== shapeOf(b)) continue;
      if (sides.has(id)) return undefined;
      removeLeaf(model, id);
      return insertLeaf(model, after, id, hint) ? model : undefined;
    }
    return undefined;
  }
  if (removed[0] !== undefined) removeLeaf(model, removed[0]);
  if (added[0] !== undefined && !insertLeaf(model, after, added[0], hint)) return undefined;
  return model;
}

/** 按目标模型写回网格:子节点(按组集合对应)与目标一致的分支,按目标比例调各子节点尺寸。 */
function apply(node: BranchLike, goal: Map<string, Branch>): boolean {
  let changed = false;
  const self = read(node);
  const want = self && goal.get(keyOf(self));
  if (
    self &&
    isModelBranch(self) &&
    want?.sizes &&
    want.orientation === self.orientation &&
    want.children.length === self.children.length &&
    want.children.every((c, i) => keyOf(c) === keyOf(self.children[i]!))
  ) {
    const total = self.sizes!.reduce((a, b) => a + b, 0);
    const wantTotal = want.sizes.reduce((a, b) => a + b, 0);
    // 累计取整,和不变
    let acc = 0;
    let prev = 0;
    const sizes = want.sizes.map((s) => {
      acc += (s * total) / wantTotal;
      const end = Math.round(acc);
      const size = end - prev;
      prev = end;
      return size;
    });
    if (sizes.some((s, i) => Math.abs(s - self.sizes![i]!) >= 1)) {
      for (let i = 0; i < sizes.length - 1; i += 1) node.resizeChild(i, sizes[i]!);
      changed = true;
    }
  }
  for (const child of node.children) if (isBranch(child) && apply(child, goal)) changed = true;
  return changed;
}

function branchesByKey(m: Model, out = new Map<string, Branch>()): Map<string, Branch> {
  if (!isModelBranch(m)) return out;
  if (!out.has(keyOf(m))) out.set(keyOf(m), m);
  for (const c of m.children) branchesByKey(c, out);
  return out;
}

let splitReference: string | undefined;
let movedGroup: string | undefined;

/**
 * 拆分入口在加组前同步记下参照组(dock 组 id),本轮组增删按它对半分;moved = 被拖动的组(dock 拖放)。没有随之增删组则下一个
 * 任务前作废。
 */
export function noteSplitReference(groupId: string, moved?: string): void {
  splitReference = groupId;
  movedGroup = moved;
  setTimeout(() => {
    if (splitReference !== groupId || movedGroup !== moved) return;
    splitReference = undefined;
    movedGroup = undefined;
  }, 0);
}

/**
 * 编辑器组所在的 dock 组:组内全部面板都是编辑器区面板 —— 编辑器组面板,或注册时明确声明 `editorArea` 的面板(设置页 /
 * 保存冲突对比 / 欢迎页;VSCode 里它们都是编辑器组里的编辑器,只对编辑器组 doRestoreGroup)。第三方插件面板与未注册类型
 * 算「其它」(VSCode 面板区的扩展视图不是编辑器)。按全部面板而非活动 tab 判定:编辑器与终端等视图混放的组算「其它」,
 * 不随活动 tab 变化。
 */
function isEditorDockGroup(group: DockviewGroupPanel): boolean {
  return (
    group.panels.length > 0 &&
    group.panels.every((panel) => {
      const component = panel.view?.contentComponent;
      if (component === undefined) return false;
      return component === 'editor' ? isEditorGroupId(panel.id) : coApp.panels.get(component)?.editorArea === true;
    })
  );
}

export function trackGroupSplitSizing(api: DockviewApi): { dispose: () => void } {
  let last: Branch | undefined;
  let activated: DockviewGroupPanel | undefined;
  let scheduled = false;
  let disposed = false;
  const tokenOfId = (id: string | undefined): string | undefined => {
    const group = id === undefined ? undefined : api.getGroup(id);
    return group ? tokenOf(group) : undefined;
  };
  const snapshot = (): Branch | undefined => {
    const root = gridRoot(api);
    const m = root && read(root);
    return m && isModelBranch(m) ? m : undefined;
  };
  const check = (): void => {
    const hint = splitReference;
    const moved = movedGroup;
    splitReference = undefined;
    movedGroup = undefined;
    const group = activated;
    activated = undefined;
    const root = gridRoot(api);
    const before = last;
    let now = snapshot();
    if (root && before && now && shapeOf(before) !== shapeOf(now)) {
      const goal = target(before, now, tokenOfId(hint), tokenOfId(moved), tokenOfId(api.activeGroup?.id));
      if (goal && apply(root, branchesByKey(goal))) {
        notifyChanged(root);
        now = snapshot();
      }
    }
    // 只对上一份记录里已有的组(整体换布局 / 启动恢复新建的组不展开:VSCode 恢复期间 doRestoreGroup 不生效)
    if (
      group &&
      before &&
      leaves(before).includes(tokenOf(group)) &&
      isEditorDockGroup(group) &&
      api.getGroup(group.id) === group &&
      restoreMinimizedGroup(api, group, isEditorDockGroup)
    ) {
      now = snapshot();
    }
    last = now;
  };
  const schedule = (): void => {
    if (scheduled || disposed) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (!disposed) check();
    });
  };
  const perGroup = new Map<DockviewGroupPanel, { dispose: () => void }>();
  const watch = (group: DockviewGroupPanel): void => {
    if (!perGroup.has(group)) perGroup.set(group, group.api.onDidDimensionsChange(schedule));
  };
  api.groups.forEach(watch);
  const subs = [
    api.onDidLayoutChange(schedule),
    api.onDidAddGroup((group) => {
      watch(group);
      schedule();
    }),
    api.onDidRemoveGroup((group) => {
      perGroup.get(group)?.dispose();
      perGroup.delete(group);
      schedule();
    }),
    api.onDidActiveGroupChange((group) => {
      activated = group;
      schedule();
    }),
    // dock tab 拖到组边缘:目标组即参照组,被拖的组(源组只有这一个面板时整组移动)
    api.onWillDrop((event) => {
      if (event.group) noteSplitReference(event.group.id, event.getData()?.groupId);
    }),
  ];
  last = snapshot();
  return {
    dispose: () => {
      disposed = true;
      subs.forEach((d) => d.dispose());
      perGroup.forEach((d) => d.dispose());
      perGroup.clear();
    },
  };
}
