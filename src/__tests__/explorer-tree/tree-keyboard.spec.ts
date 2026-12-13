// @vitest-environment jsdom
// 文件树键盘操作的纯逻辑(tree-keyboard.ts):键位匹配(平台感知)与键入跳转查找。
import { describe, expect, it, vi } from 'vitest';
import type { ItemInstance, TreeInstance } from '@headless-tree/core';
import type { FileEntry } from '../../lib/fs/types';
import {
  expandMultiSelection,
  findTypeAheadIndex,
  focusFallbackIndex,
  goneTreeIds,
  handleTreeKeyDown,
  isBlankTreeAreaTarget,
  isRowControlTarget,
  isRowFullyVisible,
  matchTreeKeyCommand,
  pageFocusTarget,
  rangeSelectionOnClick,
  repairSelectionAnchor,
  selectAllTargets,
  type PageView,
  type TreeKeyContext,
} from '../../panels/Explorer/tree-keyboard';

const ev = (init: Partial<KeyboardEvent>): KeyboardEvent =>
  ({ key: '', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...init }) as KeyboardEvent;

describe('isBlankTreeAreaTarget(行下方空白)', () => {
  it('只看滚动容器内:容器本身 / 树容器是空白;行、行内按钮 / 输入框不是;祖先 aside role="none" 不算行', () => {
    document.body.innerHTML =
      '<aside role="none"><div id="scroll"><div role="tree"><div role="treeitem"><span>a</span><button>x</button><input></div></div></div></aside>';
    const scroll = document.getElementById('scroll')!;
    expect(isBlankTreeAreaTarget(scroll, scroll)).toBe(true);
    expect(isBlankTreeAreaTarget(scroll.querySelector('[role="tree"]'), scroll)).toBe(true);
    expect(isBlankTreeAreaTarget(scroll.querySelector('span'), scroll)).toBe(false);
    expect(isBlankTreeAreaTarget(scroll.querySelector('button'), scroll)).toBe(false);
    expect(isBlankTreeAreaTarget(scroll.querySelector('input'), scroll)).toBe(false);
    // 容器外(portal 里的菜单项经 React 树冒泡上来)不算空白
    const menuItem = document.createElement('div');
    menuItem.setAttribute('role', 'menuitem');
    document.body.appendChild(menuItem);
    expect(isBlankTreeAreaTarget(menuItem, scroll)).toBe(false);
    document.body.innerHTML = '';
  });
});

describe('matchTreeKeyCommand', () => {
  it('Enter → open;带修饰键的 Enter 不算', () => {
    expect(matchTreeKeyCommand(ev({ key: 'Enter' }), 'mac')).toBe('open');
    expect(matchTreeKeyCommand(ev({ key: 'Enter', metaKey: true }), 'mac')).toBeNull();
  });

  it('Delete 两平台都删;⌘⌫ 只在 mac 删;裸 Backspace 不删', () => {
    expect(matchTreeKeyCommand(ev({ key: 'Delete' }), 'other')).toBe('trash');
    expect(matchTreeKeyCommand(ev({ key: 'Delete' }), 'mac')).toBe('trash');
    expect(matchTreeKeyCommand(ev({ key: 'Backspace', metaKey: true }), 'mac')).toBe('trash');
    expect(matchTreeKeyCommand(ev({ key: 'Backspace', metaKey: true }), 'other')).toBeNull();
    expect(matchTreeKeyCommand(ev({ key: 'Backspace' }), 'mac')).toBeNull();
  });

  it('mod 键按平台:mac ⌘C / 其它 Ctrl+C;mac 上 Ctrl+C 不算复制', () => {
    expect(matchTreeKeyCommand(ev({ key: 'c', metaKey: true }), 'mac')).toBe('copy');
    expect(matchTreeKeyCommand(ev({ key: 'c', ctrlKey: true }), 'mac')).toBeNull();
    expect(matchTreeKeyCommand(ev({ key: 'c', ctrlKey: true }), 'other')).toBe('copy');
    expect(matchTreeKeyCommand(ev({ key: 'x', ctrlKey: true }), 'other')).toBe('cut');
    expect(matchTreeKeyCommand(ev({ key: 'v', ctrlKey: true }), 'other')).toBe('paste');
    expect(matchTreeKeyCommand(ev({ key: 'v', ctrlKey: true, shiftKey: true }), 'other')).toBeNull();
  });
});

describe('matchTreeKeyCommand · 全选 / 查找', () => {
  it('全选:mac ⌘A,其它 Ctrl+A(VSCode list.selectAll);mac 上 ⌃A 不算', () => {
    expect(matchTreeKeyCommand(ev({ key: 'a', code: 'KeyA', metaKey: true }), 'mac')).toBe('selectAll');
    expect(matchTreeKeyCommand(ev({ key: 'a', code: 'KeyA', ctrlKey: true }), 'mac')).toBeNull();
    expect(matchTreeKeyCommand(ev({ key: 'a', code: 'KeyA', ctrlKey: true }), 'other')).toBe('selectAll');
  });

  it('查找:mac ⌥⌘F,其它 Ctrl+Alt+F(VSCode list.find)', () => {
    expect(matchTreeKeyCommand(ev({ key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true }), 'mac')).toBe('find');
    expect(matchTreeKeyCommand(ev({ key: 'f', code: 'KeyF', ctrlKey: true, altKey: true }), 'other')).toBe('find');
    expect(matchTreeKeyCommand(ev({ key: 'f', code: 'KeyF', metaKey: true }), 'mac')).toBeNull();
  });
});

describe('selectAllTargets(VSCode list.selectAll 的树分支)', () => {
  const items = ['/w/a', '/w/a/x.ts', '/w/a/y.ts', '/w/b.ts', '/w/c.ts'].map(
    (id) => ({ getId: () => id }) as unknown as ItemInstance<FileEntry>,
  );

  it('焦点项在根下:选中全部显示中的行', () => {
    expect(selectAllTargets(items, '/w/b.ts', ['/w/b.ts'], '/w')).toEqual(['/w/a', '/w/a/x.ts', '/w/a/y.ts', '/w/b.ts', '/w/c.ts']);
  });

  it('焦点项在子目录里:先选它的兄弟;再按一次加上父目录;再按扩大到上一级', () => {
    const first = selectAllTargets(items, '/w/a/x.ts', ['/w/a/x.ts'], '/w');
    expect(first).toEqual(['/w/a/x.ts', '/w/a/y.ts']);
    const second = selectAllTargets(items, '/w/a/x.ts', first, '/w');
    expect(second).toEqual(['/w/a', '/w/a/x.ts', '/w/a/y.ts']);
    const third = selectAllTargets(items, '/w/a/x.ts', second, '/w');
    expect(third).toEqual(['/w/a', '/w/a/x.ts', '/w/a/y.ts', '/w/b.ts', '/w/c.ts']);
  });

  it('焦点项不在选中里 → 以焦点项为起点;没有焦点也没有选中 → 全部', () => {
    expect(selectAllTargets(items, '/w/a/y.ts', ['/w/b.ts'], '/w')).toEqual(['/w/a/x.ts', '/w/a/y.ts']);
    expect(selectAllTargets(items, undefined, [], '/w')).toHaveLength(5);
  });

  it('只选显示中的行:选中集合里看不见的项不计入', () => {
    expect(selectAllTargets(items, '/w/a/x.ts', ['/w/a/x.ts', '/w/a/hidden'], '/w')).toEqual(['/w/a/x.ts', '/w/a/y.ts']);
  });
});

describe('findTypeAheadIndex', () => {
  const names = ['alpha', 'Beta.ts', 'bravo.ts', 'charlie.ts'];

  it('首字符(delta 1)从下一项开始找(不分大小写),到尾环绕', () => {
    expect(findTypeAheadIndex(names, 0, 'b', 1)).toBe(1);
    expect(findTypeAheadIndex(names, 1, 'b', 1)).toBe(2);
    expect(findTypeAheadIndex(names, 2, 'b', 1)).toBe(1);
    expect(findTypeAheadIndex(names, 3, 'a', 1)).toBe(0);
  });

  it('后续字符(delta 0)从当前项开始按完整前缀匹配(当前项仍匹配则留在原地)', () => {
    expect(findTypeAheadIndex(names, 1, 'be')).toBe(1);
    expect(findTypeAheadIndex(names, 1, 'br')).toBe(2);
  });

  it('同一字母重复(bb)不循环:按完整前缀 bb 匹配(VSCode TypeNavigationController)', () => {
    const bs = ['b1.ts', 'b2.ts', 'bb.ts'];
    expect(findTypeAheadIndex(bs, 0, 'bb')).toBe(2);
    expect(findTypeAheadIndex(names, 1, 'bb')).toBe(-1);
  });

  it('handleTreeKeyDown 键入 b b → bb.ts(第一个 b 落 b1.ts,第二个按前缀 bb 跳过 b2.ts)', () => {
    const ids = ['/w/b1.ts', '/w/b2.ts', '/w/bb.ts'];
    let focusedId = '/w/b1.ts';
    const items = ids.map(
      (id) =>
        ({
          getId: () => id,
          getItemData: () => ({ path: id, name: id.split('/').pop()!, isDirectory: false }),
          isFolder: () => false,
          setFocused: () => {
            focusedId = id;
          },
        }) as unknown as ItemInstance<FileEntry>,
    );
    const tree = {
      isRenamingItem: () => false,
      getDataRef: () => ({ current: {} }),
      getFocusedItem: () => items.find((it) => it.getId() === focusedId),
      getState: () => ({ focusedItem: focusedId, selectedItems: [] }),
      updateDomFocus: () => {},
    } as unknown as TreeInstance<FileEntry>;
    const previewFile = vi.fn();
    const ctx: TreeKeyContext = {
      tree,
      items,
      actions: { onTrash: vi.fn(), onCopy: vi.fn(), onCut: vi.fn(), onPaste: vi.fn(), onOpenToSide: vi.fn(), onFindInFolder: vi.fn() },
      openFile: vi.fn(),
      rootPath: '/w',
      platform: 'mac',
      typeAhead: { query: '', at: 0 },
      now: () => 1000,
      previewFile,
    };
    const press = (key: string) => handleTreeKeyDown(new KeyboardEvent('keydown', { key, cancelable: true }), ctx);
    // 焦点在 bb.ts:首个 b 从下一项(环绕)起 → b1.ts;第二个 b 从 b1.ts 起按前缀 bb → bb.ts(不循环到 b2.ts)
    focusedId = '/w/bb.ts';
    press('b');
    expect(focusedId).toBe('/w/b1.ts');
    press('b');
    expect(focusedId).toBe('/w/bb.ts');
    // 键入中途的空格不并入前缀:预览打开焦点项(VSCode mightProducePrintableCharacter 不含空格)
    expect(press(' ')).toBe(true);
    expect(previewFile).toHaveBeenCalledWith('/w/bb.ts');
    expect(ctx.typeAhead.query).toBe('bb');
  });

  it('无匹配 / 空列表 / 空前缀 → -1', () => {
    expect(findTypeAheadIndex(names, 0, 'z')).toBe(-1);
    expect(findTypeAheadIndex([], 0, 'a')).toBe(-1);
    expect(findTypeAheadIndex(names, 0, '')).toBe(-1);
  });
});

describe('isRowFullyVisible(VSCode List.getRelativeTop !== null)', () => {
  const sizes = [28, 28, 28, 28, 28];
  it('行完整在可视区内 → true(含恰好贴上 / 下沿)', () => {
    expect(isRowFullyVisible(sizes, 0, 0, 56)).toBe(true);
    expect(isRowFullyVisible(sizes, 1, 0, 56)).toBe(true);
    expect(isRowFullyVisible(sizes, 2, 28, 56)).toBe(true);
  });
  it('行在可视区之外或只露出一部分 → false', () => {
    expect(isRowFullyVisible(sizes, 2, 0, 56)).toBe(false);
    expect(isRowFullyVisible(sizes, 0, 1, 56)).toBe(false);
    expect(isRowFullyVisible(sizes, 2, 0, 70)).toBe(false);
    expect(isRowFullyVisible(sizes, 4, 0, 0)).toBe(false);
  });
});

describe('handleTreeKeyDown · 删除防误触', () => {
  const fakeItem = (id: string) =>
    ({
      getId: () => id,
      isFolder: () => false,
      getItemData: () => ({ path: id, name: id.split('/').pop()!, isDirectory: false }),
      setFocused: vi.fn(),
    }) as unknown as ItemInstance<FileEntry>;
  const makeCtx = (
    focused: ItemInstance<FileEntry>,
    items: ItemInstance<FileEntry>[],
    selectedItems: string[] = [focused.getId()],
  ) => {
    const tree = {
      isRenamingItem: () => false,
      getDataRef: () => ({ current: {} }),
      getFocusedItem: () => focused,
      getState: () => ({ selectedItems }),
      setSelectedItems: vi.fn(),
      updateDomFocus: vi.fn(),
    } as unknown as TreeInstance<FileEntry>;
    const actions = { onTrash: vi.fn(), onCopy: vi.fn(), onCut: vi.fn(), onPaste: vi.fn() };
    const ctx: TreeKeyContext = {
      tree,
      items,
      actions,
      openFile: vi.fn(),
      rootPath: '/work',
      platform: 'other',
      typeAhead: { query: '', at: 0 },
    };
    return { ctx, actions };
  };
  const keyEv = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { cancelable: true, ...init });

  it('焦点项不在渲染列表(如被过滤的隐藏文件)→ Delete / 复制 / 剪切 / 粘贴都不执行', () => {
    const hidden = fakeItem('/work/.env');
    const { ctx, actions } = makeCtx(hidden, [fakeItem('/work/a.ts')]);
    handleTreeKeyDown(keyEv({ key: 'Delete' }), ctx);
    handleTreeKeyDown(keyEv({ key: 'c', ctrlKey: true }), ctx);
    handleTreeKeyDown(keyEv({ key: 'x', ctrlKey: true }), ctx);
    handleTreeKeyDown(keyEv({ key: 'v', ctrlKey: true }), ctx);
    expect(actions.onTrash).not.toHaveBeenCalled();
    expect(actions.onCopy).not.toHaveBeenCalled();
    expect(actions.onCut).not.toHaveBeenCalled();
    expect(actions.onPaste).not.toHaveBeenCalled();
  });

  it('选中集合里有不在渲染列表的项(如刚隐藏的 .env)→ Delete / 复制 / 剪切只作用于可见的选中项', () => {
    const a = fakeItem('/work/a.ts');
    const b = fakeItem('/work/b.ts');
    const { ctx, actions } = makeCtx(a, [a, b], ['/work/.env', '/work/a.ts', '/work/b.ts']);
    handleTreeKeyDown(keyEv({ key: 'Delete' }), ctx);
    handleTreeKeyDown(keyEv({ key: 'c', ctrlKey: true }), ctx);
    handleTreeKeyDown(keyEv({ key: 'x', ctrlKey: true }), ctx);
    expect(actions.onTrash.mock.calls[0]![0]).toEqual(['/work/a.ts', '/work/b.ts']);
    expect(actions.onCopy.mock.calls[0]![0]).toEqual(['/work/a.ts', '/work/b.ts']);
    expect(actions.onCut.mock.calls[0]![0]).toEqual(['/work/a.ts', '/work/b.ts']);
  });

  it('按住 Delete 的自动重复(e.repeat)不再删;首次按下照常', () => {
    const a = fakeItem('/work/a.ts');
    const { ctx, actions } = makeCtx(a, [a, fakeItem('/work/b.ts')]);
    handleTreeKeyDown(keyEv({ key: 'Delete', repeat: true }), ctx);
    expect(actions.onTrash).not.toHaveBeenCalled();
    handleTreeKeyDown(keyEv({ key: 'Delete' }), ctx);
    expect(actions.onTrash).toHaveBeenCalledTimes(1);
    expect(actions.onTrash.mock.calls[0]![0]).toEqual(['/work/a.ts']);
  });

  it('选中 > 1 而焦点项不在其中(⌘ 单击取消选中后)→ Delete / 复制 / 剪切 / 在侧边打开作用于选中集;焦点项留在原处', () => {
    const a = fakeItem('/work/a.ts');
    const b = fakeItem('/work/b.ts');
    const c = fakeItem('/work/c.ts');
    const { ctx, actions } = makeCtx(c, [a, b, c], ['/work/a.ts', '/work/b.ts']);
    const onOpenToSide = vi.fn();
    const withSide: TreeKeyContext = { ...ctx, actions: { ...actions, onOpenToSide } };
    handleTreeKeyDown(keyEv({ key: 'Delete' }), withSide);
    handleTreeKeyDown(keyEv({ key: 'c', ctrlKey: true }), withSide);
    handleTreeKeyDown(keyEv({ key: 'x', ctrlKey: true }), withSide);
    handleTreeKeyDown(keyEv({ key: 'Enter', ctrlKey: true }), withSide);
    expect(actions.onTrash.mock.calls[0]![0]).toEqual(['/work/a.ts', '/work/b.ts']);
    expect(actions.onCopy.mock.calls[0]![0]).toEqual(['/work/a.ts', '/work/b.ts']);
    expect(actions.onCut.mock.calls[0]![0]).toEqual(['/work/a.ts', '/work/b.ts']);
    expect(onOpenToSide.mock.calls[0]![0]).toEqual(['/work/a.ts', '/work/b.ts']);
    (actions.onTrash.mock.calls[0]![1] as () => void)();
    expect(c.setFocused).toHaveBeenCalled();
  });

  it('选中只有一项且不是焦点项 → 作用于焦点项(VSCode getContext(true))', () => {
    const a = fakeItem('/work/a.ts');
    const c = fakeItem('/work/c.ts');
    const { ctx, actions } = makeCtx(c, [a, c], ['/work/a.ts']);
    handleTreeKeyDown(keyEv({ key: 'c', ctrlKey: true }), ctx);
    expect(actions.onCopy.mock.calls[0]![0]).toEqual(['/work/c.ts']);
  });

  it('多选 Enter → openFiles 打开全部选中文件(不改选中);单选 → openFile 焦点项', () => {
    const a = fakeItem('/work/a.ts');
    const b = fakeItem('/work/b.ts');
    const multi = makeCtx(b, [a, b], ['/work/a.ts', '/work/b.ts']);
    const openFiles = vi.fn();
    handleTreeKeyDown(keyEv({ key: 'Enter' }), { ...multi.ctx, openFiles });
    expect(openFiles).toHaveBeenCalledWith(['/work/a.ts', '/work/b.ts']);
    expect(multi.ctx.openFile).not.toHaveBeenCalled();
    expect(multi.ctx.tree.setSelectedItems).not.toHaveBeenCalled();
    const single = makeCtx(b, [a, b]);
    handleTreeKeyDown(keyEv({ key: 'Enter' }), { ...single.ctx, openFiles });
    expect(single.ctx.openFile).toHaveBeenCalledWith('/work/b.ts');
    expect(openFiles).toHaveBeenCalledTimes(1);
  });

  it('确认前不移动焦点 / 选中:焦点落点只在 onTrash 的确认回调里执行', () => {
    const a = fakeItem('/work/a.ts');
    const b = fakeItem('/work/b.ts');
    const { ctx, actions } = makeCtx(a, [a, b]);
    handleTreeKeyDown(keyEv({ key: 'Delete' }), ctx);
    expect(b.setFocused).not.toHaveBeenCalled();
    const onConfirmed = actions.onTrash.mock.calls[0]![1] as () => void;
    onConfirmed();
    expect(b.setFocused).toHaveBeenCalled();
  });
});

// VSCode listWidget focusNextPage / focusPreviousPage。视图:20 行 × 22px,可视高度 110(恰好 5 行)。
describe('pageFocusTarget(PageDown / PageUp 落点)', () => {
  const view = (scrollTop: number, extra: Partial<PageView> = {}): PageView => ({
    sizes: Array.from({ length: 20 }, () => 22),
    scrollTop,
    viewportHeight: 110,
    isFocusable: () => true,
    ...extra,
  });

  it('PageDown:焦点不在可视区末行 → 先到末行(不滚);已在末行 → 向下滚一整页再到新一页的末行', () => {
    expect(pageFocusTarget(view(0), 0, 1)).toEqual({ index: 4, scrollTop: 0 });
    expect(pageFocusTarget(view(0), undefined, 1)).toEqual({ index: 4, scrollTop: 0 });
    expect(pageFocusTarget(view(0), 4, 1)).toEqual({ index: 9, scrollTop: 110 });
  });

  it('PageDown 到底:滚不动且焦点已在末行 → null;最后一页不足一页 → 滚到底并落在末项', () => {
    const bottom = 20 * 22 - 110;
    expect(pageFocusTarget(view(bottom), 19, 1)).toBeNull();
    expect(pageFocusTarget(view(bottom - 22), 18, 1)).toEqual({ index: 19, scrollTop: bottom });
  });

  it('PageUp:焦点不在首个完整可见行 → 先到它;已在 → 向上滚一页再到新一页的首行;到顶 → null', () => {
    expect(pageFocusTarget(view(220), 14, -1)).toEqual({ index: 10, scrollTop: 220 });
    expect(pageFocusTarget(view(220), 10, -1)).toEqual({ index: 5, scrollTop: 110 });
    // 半行可见(scrollTop 不是行高整数倍)→ 首个完整可见行
    expect(pageFocusTarget(view(230), 14, -1)).toEqual({ index: 11, scrollTop: 230 });
    expect(pageFocusTarget(view(0), 0, -1)).toBeNull();
  });

  it('焦点在可视区之外(滚轮滚走)→ 按当前可视区计算', () => {
    // 焦点在上方(第 0 行),可视区 [10, 15) → PageDown 到可视区末行
    expect(pageFocusTarget(view(220), 0, 1)).toEqual({ index: 14, scrollTop: 220 });
    // 焦点在下方(第 19 行),可视区 [0, 5) → PageDown 滚一页,落在新一页末行
    expect(pageFocusTarget(view(0), 19, 1)).toEqual({ index: 9, scrollTop: 110 });
  });

  it('落点是不可聚焦行(读取失败行)→ 就近找可聚焦行;空列表 → null', () => {
    expect(pageFocusTarget(view(0, { isFocusable: (i) => i !== 4 }), 0, 1)).toEqual({ index: 3, scrollTop: 0 });
    // 就近找到的正是焦点本身 → 继续翻页(不卡住)
    expect(pageFocusTarget(view(0, { isFocusable: (i) => i !== 4 }), 3, 1)).toEqual({ index: 9, scrollTop: 110 });
    expect(pageFocusTarget(view(220, { isFocusable: (i) => i !== 10 }), 14, -1)).toEqual({ index: 11, scrollTop: 220 });
    expect(pageFocusTarget({ sizes: [], scrollTop: 0, viewportHeight: 100, isFocusable: () => true }, undefined, 1)).toBeNull();
  });

  it('可聚焦行稀疏(查找命中 > 1 时只落命中项):不往回落到焦点之前,一直翻到下一个可聚焦行;之后再没有 → null', () => {
    const sparse = (top: number) => view(top, { isFocusable: (i) => i === 1 || i === 13 });
    // 焦点 1,可视区 [0, 5):第一页里焦点之后没有 → 翻两页落到 13(不回落到 1)
    expect(pageFocusTarget(sparse(0), 1, 1)).toEqual({ index: 13, scrollTop: 220 });
    expect(pageFocusTarget(sparse(220), 13, -1)).toEqual({ index: 1, scrollTop: 0 });
    // 13 之后再没有可聚焦行 → 不动
    expect(pageFocusTarget(sparse(220), 13, 1)).toBeNull();
  });

  it('一路找不到可落行:每行最多检查常数次(只扫新进入视口的行,不重扫前面几页)', () => {
    const n = 6000;
    for (const [scrollTop, focused, direction] of [
      [0, 1, 1],
      [0, undefined, 1],
      [(n - 5) * 22, n - 2, -1],
      [(n - 5) * 22, undefined, -1],
    ] as const) {
      let calls = 0;
      const v: PageView = {
        sizes: Array.from({ length: n }, () => 22),
        scrollTop,
        viewportHeight: 110,
        isFocusable: (i) => {
          calls++;
          return i === focused;
        },
      };
      expect(pageFocusTarget(v, focused, direction)).toBeNull();
      expect(calls).toBeLessThanOrEqual(2 * n);
    }
  });
});

// VSCode listWidget MouseController.changeSelection:锚点不在列表里 → 焦点,焦点也没有 → 被点行
describe('repairSelectionAnchor(Shift+单击前修正锚点)', () => {
  const fake = (anchor: string | null, focused: string | null) => {
    const data: { selectUpToAnchorId?: string | null } = { selectUpToAnchorId: anchor };
    const tree = { getDataRef: () => ({ current: data }), getState: () => ({ focusedItem: focused }) };
    return { tree: tree as unknown as TreeInstance<FileEntry>, data };
  };
  const shown = (ids: string[]) => (id: string) => ids.includes(id);

  it('锚点在显示中的行 → 不动', () => {
    const { tree, data } = fake('/w/a', '/w/b');
    repairSelectionAnchor(tree, shown(['/w/a', '/w/b', '/w/c']), '/w/c');
    expect(data.selectUpToAnchorId).toBe('/w/a');
  });

  it('锚点不在显示中的行(或没有锚点)→ 焦点项;焦点项也不在 → 被点行', () => {
    const a = fake('/w/gone', '/w/b');
    repairSelectionAnchor(a.tree, shown(['/w/b', '/w/c']), '/w/c');
    expect(a.data.selectUpToAnchorId).toBe('/w/b');
    const b = fake(null, '/w/b');
    repairSelectionAnchor(b.tree, shown(['/w/b', '/w/c']), '/w/c');
    expect(b.data.selectUpToAnchorId).toBe('/w/b');
    const c = fake('/w/x/hidden', '/w/x/hidden');
    repairSelectionAnchor(c.tree, shown(['/w/b', '/w/c']), '/w/c');
    expect(c.data.selectUpToAnchorId).toBe('/w/c');
  });
});

// VSCode listWidget MouseController.changeSelection 范围分支(Shift / ⌘⇧ 单击同一规则)
describe('rangeSelectionOnClick(Shift+单击后的选中集)', () => {
  const ids = ['s', 'a', 'b', 'r', 'x', 'y'];

  it('范围 ∪ 原选中里锚点所在连续段以外的项', () => {
    // 选中 a、r(锚点 r)→ Shift 点 b:范围 [b, r] ∪ {a}
    expect(rangeSelectionOnClick(ids, ['a', 'r'], 'r', 'b')).toEqual(['a', 'b', 'r']);
    // 选中 a、b、r、y(锚点 a,连续段 a..r)→ Shift 点 s:范围 [s, a] ∪ {y}(连续段 a..r 被范围替换)
    expect(rangeSelectionOnClick(ids, ['a', 'b', 'r', 'y'], 'a', 's')).toEqual(['s', 'a', 'y']);
  });

  it('锚点不在原选中(⌘ 单击取消了它):连续段仍从锚点算起,相邻的已选项一并被替换', () => {
    // 选中 b、y,锚点 a(未选)→ 连续段 a..b;Shift 点 x → 范围 [a, x] ∪ {y}
    expect(rangeSelectionOnClick(ids, ['b', 'y'], 'a', 'x')).toEqual(['a', 'b', 'r', 'x', 'y']);
    // Shift 点 s → 范围 [s, a] ∪ {y}(b 在锚点连续段里,被替换掉)
    expect(rangeSelectionOnClick(ids, ['b', 'y'], 'a', 's')).toEqual(['s', 'a', 'y']);
  });

  it('不可选的行(null)不进选中;不在显示中的已选项丢弃;锚点不在显示中 → 以被点行为锚点', () => {
    expect(rangeSelectionOnClick(['a', null, 'b', 'c'], ['a'], 'a', 'c')).toEqual(['a', 'b', 'c']);
    expect(rangeSelectionOnClick(ids, ['hidden', 'y'], 'gone', 'b')).toEqual(['b', 'y']);
  });
});

// VSCode listCommands expandMultiSelection 树分支(含 microsoft/vscode#352020)
describe('expandMultiSelection(⇧↑ / ⇧↓ 后的选中集)', () => {
  it('原焦点未选中(↓ 把焦点移出了选区)→ 以原焦点为起点开新选区,原选中丢弃', () => {
    expect(expandMultiSelection(['src'], 'a', 'b')).toEqual(['a', 'b']);
    expect(expandMultiSelection([], 'a', 'b')).toEqual(['a', 'b']);
  });

  it('原焦点已选中:新焦点也已选中 → 取消原焦点(收缩);否则加选新焦点', () => {
    expect(expandMultiSelection(['a', 'b'], 'b', 'c')).toEqual(['a', 'b', 'c']);
    expect(expandMultiSelection(['a', 'b', 'c'], 'c', 'b')).toEqual(['a', 'b']);
  });

  it('没有原焦点 → 加选新焦点', () => {
    expect(expandMultiSelection(['x'], undefined, 'b')).toEqual(['x', 'b']);
  });
});

describe('isRowControlTarget(行内可编辑元素 / 按钮上的指针事件不归树)', () => {
  it('input / textarea / contenteditable / 按钮及其子元素 → true;行本身与普通文字 → false', () => {
    const row = document.createElement('div');
    row.setAttribute('role', 'treeitem');
    const input = document.createElement('input');
    const span = document.createElement('span');
    const button = document.createElement('button');
    const icon = document.createElement('span');
    button.appendChild(icon);
    row.append(input, span, button);
    expect(isRowControlTarget(input)).toBe(true);
    expect(isRowControlTarget(document.createElement('textarea'))).toBe(true);
    expect(isRowControlTarget(icon)).toBe(true);
    expect(isRowControlTarget(row)).toBe(false);
    expect(isRowControlTarget(span)).toBe(false);
    expect(isRowControlTarget(null)).toBe(false);
  });
});

describe('goneTreeIds(外部删除 / 改名后从选中集剔除的项)', () => {
  const children = {
    '/w': ['/w/a', '/w/b.ts'],
    '/w/a': ['/w/a/x.ts'],
  };
  it('父目录已加载的列表里没有 → 已消失;其子孙随之消失', () => {
    expect([...goneTreeIds(['/w/b.ts', '/w/c.ts', '/w/a/x.ts', '/w/a/y.ts'], children, '/w')].sort()).toEqual([
      '/w/a/y.ts',
      '/w/c.ts',
    ]);
    expect([...goneTreeIds(['/w/a/x.ts', '/w/a'], { '/w': ['/w/b.ts'], '/w/a': ['/w/a/x.ts'] }, '/w')].sort()).toEqual([
      '/w/a',
      '/w/a/x.ts',
    ]);
  });
  it('父目录未加载 / 正在重新读取(列表缺失)→ 这一级不判断,看上一级', () => {
    expect([...goneTreeIds(['/w/a/x.ts', '/w/z/q.ts'], { '/w': ['/w/a'] }, '/w')]).toEqual(['/w/z/q.ts']);
    expect(goneTreeIds(['/w/a/x.ts'], {}, '/w').size).toBe(0);
  });
});

describe('focusFallbackIndex(焦点项不再显示时的去处)', () => {
  const ids = ['/w/a', '/w/a/x.ts', '/w/b.ts', null, '/w/c.ts'];
  it('最近的显示中祖先目录优先', () => {
    expect(focusFallbackIndex(ids, '/w/a/deep/y.ts', 4, '/w')).toBe(0);
    expect(focusFallbackIndex(ids, '/w/a/gone.ts', 2, '/w')).toBe(0);
  });
  it('无祖先(在根下)→ 原下标处的行;越界取末行;不可聚焦行跳过(先向后再向前)', () => {
    expect(focusFallbackIndex(ids, '/w/gone.ts', 2, '/w')).toBe(2);
    expect(focusFallbackIndex(ids, '/w/gone.ts', 9, '/w')).toBe(4);
    expect(focusFallbackIndex(ids, '/w/gone.ts', 3, '/w')).toBe(4);
    expect(focusFallbackIndex(['/w/a', null], '/w/gone.ts', 1, '/w')).toBe(0);
  });
  it('无可聚焦行 → -1', () => {
    expect(focusFallbackIndex([null], '/w/gone.ts', 0, '/w')).toBe(-1);
  });
});
