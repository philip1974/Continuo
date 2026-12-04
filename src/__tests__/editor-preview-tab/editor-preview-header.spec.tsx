// @vitest-environment jsdom
// BDD:预览 tab 的显示 —— 标题斜体、双击转常驻、可访问名称追加「，预览」。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EditorHeader } from '../../panels/Editor/EditorHeader';
import { createTab, groupPreviewTabIdOf, useEditorStore } from '../../stores/editor.store';
import { osVariantKey, setLocale, t } from '../../i18n';
import { coApp } from '../../plugins/co-app';
import { EditorActionRegistry } from '../../plugins/registries/EditorActionRegistry';
import { closeActiveGroupEditors } from '../../panels/Editor/editor-commands';

const A = '/w/a.ts';
const B = '/w/b.ts';

beforeEach(() => {
  (coApp as { editorActions: EditorActionRegistry }).editorActions = new EditorActionRegistry();
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    tabMru: new Map(),
    previewTabs: new Map(),
    mode: 'source',
  });
  const st = useEditorStore.getState();
  st.openTab(createTab(A, ''));
  st.openTab(createTab(B, ''), { preview: true });
});

afterEach(() => cleanup());

const tabEl = (name: string | RegExp) => screen.getByRole('tab', { name });
// 界面语言随环境(三语都认)
const PREVIEW_B = /^b\.ts(, preview|，预览|, 미리보기)$/;

describe('预览 tab 的显示', () => {
  it('预览 tab 标题斜体,常驻 tab 不是', () => {
    render(<EditorHeader onCloseRequest={vi.fn()} />);
    expect(tabEl(PREVIEW_B).querySelector('.italic')?.textContent).toBe('b.ts');
    expect(tabEl('a.ts').querySelector('.italic')).toBeNull();
  });

  it('同名文件的区分描述:预览 tab 的也斜体(VSCode .monaco-icon-label.italic 名称与描述都斜体),常驻 tab 的不是', () => {
    act(() => {
      const st = useEditorStore.getState();
      st.closeTab(B);
      st.openTab(createTab('/w/x/b.ts', ''));
      st.openTab(createTab('/w/y/b.ts', ''), { preview: true });
    });
    render(<EditorHeader onCloseRequest={vi.fn()} />);
    const [pinned, preview] = screen.getAllByTestId('tab-description');
    expect(pinned!.classList.contains('italic')).toBe(false);
    expect(preview!.classList.contains('italic')).toBe(true);
  });

  it('可访问名称:预览 tab 追加「，预览」(VSCode computeEditorAriaLabel),常驻 tab 就是文件名;转常驻后后缀去掉', () => {
    render(<EditorHeader onCloseRequest={vi.fn()} />);
    expect(tabEl('a.ts')).toBeTruthy();
    expect(tabEl(PREVIEW_B)).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'b.ts' })).toBeNull();
    act(() => useEditorStore.getState().keepTab(B));
    expect(tabEl('b.ts')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: PREVIEW_B })).toBeNull();
  });

  it('双击预览 tab → 转常驻,斜体消失;双击常驻 tab 不改预览状态(改为切换组大小,见 dock-group-sizes)', () => {
    render(<EditorHeader onCloseRequest={vi.fn()} />);
    const before = useEditorStore.getState().previewTabs;
    fireEvent.doubleClick(tabEl('a.ts'));
    expect(useEditorStore.getState().previewTabs).toBe(before);
    fireEvent.doubleClick(tabEl(PREVIEW_B));
    expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor')).toBeUndefined();
    expect(tabEl('b.ts').querySelector('.italic')).toBeNull();
  });

  // VSCode editorTabsControl.getHoverTitle:非固定(预览)tab 悬停 = 标题 + 「(preview)」;常驻 tab 只有路径。
  // 「(预览)」在 git 状态段之前(VSCode 先拼 preview,ResourceLabel 再追加装饰提示)。
  it('悬停提示:预览 tab 路径后附「（预览）」,常驻 tab 只有路径;转常驻后去掉', () => {
    setLocale('zh');
    try {
      render(<EditorHeader onCloseRequest={vi.fn()} />);
      expect(tabEl(PREVIEW_B).getAttribute('title')).toBe('/w/b.ts（预览）');
      expect(tabEl('a.ts').getAttribute('title')).toBe('/w/a.ts');
      act(() => useEditorStore.getState().keepTab(B));
      expect(tabEl('b.ts').getAttribute('title')).toBe('/w/b.ts');
    } finally {
      setLocale('en');
    }
  });

  // 读屏不重复「预览」:名称已有「，预览」,悬停提示的「（预览）」不进可访问描述(VSCode tab 悬停是自定义 hover,
  // 不作描述)。描述由 aria-description 给出(优先于 title),内容是不带预览后缀的悬停文本;常驻 tab 与悬停一致。
  it('可访问描述:预览 tab 描述是不带「（预览）」的路径,常驻 tab 描述同悬停;脏 tab 仍由 aria-describedby 读未保存', () => {
    setLocale('zh');
    try {
      render(<EditorHeader onCloseRequest={vi.fn()} />);
      expect(tabEl(PREVIEW_B).getAttribute('aria-description')).toBe('/w/b.ts');
      expect(tabEl('a.ts').getAttribute('aria-description')).toBe('/w/a.ts');
      act(() => useEditorStore.getState().updateContent(A, 'x'));
      const dirty = tabEl('a.ts');
      const descId = dirty.getAttribute('aria-describedby');
      expect(descId).toBeTruthy();
      expect(document.getElementById(descId!)?.getAttribute('aria-label')).toBe(t('panels.editor.unsaved_indicator'));
    } finally {
      setLocale('en');
    }
  });

  // 第 193 轮:无标题 tab 没有路径,悬停就是名称;描述若取悬停文本会把标题读两遍(VSCode 无标题 tab 无描述)。显式给空的
  // aria-description,Chromium 不再回退到 title 作描述(e2e 用 CDP 无障碍树确认)。
  it('无标题 tab:悬停仍是名称,可访问描述为空(aria-description="",不回退到 title)', () => {
    setLocale('zh');
    try {
      act(() => useEditorStore.getState().openTab(createTab('untitled:Untitled-1', '')));
      render(<EditorHeader onCloseRequest={vi.fn()} />);
      const name = t('editor.untitled_name', { n: 1 });
      const tab = tabEl(name);
      expect(tab.getAttribute('title')).toBe(name);
      expect(tab.getAttribute('aria-description')).toBe('');
      expect(tabEl('a.ts').getAttribute('aria-description')).toBe('/w/a.ts');
    } finally {
      setLocale('en');
    }
  });

  it('编辑预览 tab(变脏)→ 斜体消失', () => {
    render(<EditorHeader onCloseRequest={vi.fn()} />);
    act(() => useEditorStore.getState().updateContent(B, 'x'));
    expect(tabEl('b.ts').querySelector('.italic')).toBeNull();
  });
});

describe('预览 tab 右键「保持打开」(VSCode EditorTitleContext 3_preview keepEditor)', () => {
  const items = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'));
  const labelOf = (el: HTMLElement): string => el.querySelector('.wm-menu-item__content')?.textContent ?? '';
  beforeEach(() => setLocale('zh'));
  afterEach(() => setLocale('en'));

  it('预览 tab 右键:「在 Finder 中显示」之后、「固定」之前是「保持打开」(VSCode 3_preview 组在 2_files 之后;无键位:⌘K Enter 是和弦);点击 → 转常驻', async () => {
    render(<EditorHeader onCloseRequest={vi.fn()} onCloseTabsRequest={vi.fn()} />);
    fireEvent.contextMenu(tabEl(/^b\.ts，预览$/));
    const labels = items().map(labelOf);
    const keepOpen = t('shell.tab.ctx.keep_open');
    expect(keepOpen).toBe('保持打开');
    expect(labels.indexOf(keepOpen)).toBe(labels.indexOf(t(osVariantKey('panels.explorer.ctx.reveal_in_finder'))) + 1);
    expect(labels.indexOf(t('shell.tab.ctx.pin'))).toBe(labels.indexOf(keepOpen) + 1);
    const item = items().find((el) => labelOf(el) === keepOpen)!;
    expect(item.querySelector('.wm-menu-item__shortcut')).toBeNull();
    fireEvent.click(item);
    // 菜单项在菜单关闭、焦点还原后才执行(Radix 在 setTimeout 里还原,见 TabContextMenu)
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor')).toBeUndefined();
  });

  // VSCode editorCommands:closeOtherEditors 关闭前 pinEditor(留下的编辑器);closeEditorsToTheRight 关闭前 pinEditor(组的活动编辑器)
  const clickItem = async (key: string) => {
    fireEvent.click(items().find((el) => labelOf(el) === t(key))!);
    await act(() => new Promise((r) => setTimeout(r, 0)));
  };

  it('预览 tab 右键「关闭其他」→ 留下的预览 tab 转常驻(确认框取消也不回退)', async () => {
    const close = vi.fn();
    render(<EditorHeader onCloseRequest={vi.fn()} onCloseTabsRequest={close} />);
    fireEvent.contextMenu(tabEl(/^b\.ts，预览$/));
    await clickItem('shell.tab.ctx.close_others');
    expect(close).toHaveBeenCalledWith([A]);
    expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor')).toBeUndefined();
  });

  it('活动的是常驻 tab 时右键非活动的预览 tab「关闭其他」→ 转常驻的是被右键的预览 tab(留下的那个),不是组的活动 tab', async () => {
    act(() => useEditorStore.getState().switchTab(A, { groupId: 'editor' }));
    expect(useEditorStore.getState().groups[0]!.activeTabId).not.toBe(B);
    expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor')).toBe(B);
    const close = vi.fn();
    render(<EditorHeader onCloseRequest={vi.fn()} onCloseTabsRequest={close} />);
    fireEvent.contextMenu(tabEl(/^b\.ts，预览$/));
    await clickItem('shell.tab.ctx.close_others');
    expect(close).toHaveBeenCalledWith([A]);
    expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor')).toBeUndefined();
  });

  it('右键别的 tab「关闭右侧」→ 组的活动 tab(预览)转常驻;「关闭已保存」「全部关闭」不转', async () => {
    const C = '/w/c.ts';
    const D = '/w/d.ts';
    act(() => {
      const st = useEditorStore.getState();
      st.openTab(createTab(C, ''));
      st.openTab(createTab(D, ''));
      st.switchTab(B, { groupId: 'editor' });
    });
    const close = vi.fn();
    render(<EditorHeader onCloseRequest={vi.fn()} onCloseTabsRequest={close} />);
    for (const key of ['shell.tab.ctx.close_saved', 'shell.tab.ctx.close_all']) {
      fireEvent.contextMenu(tabEl(/^b\.ts，预览$/));
      await clickItem(key);
      expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor')).toBe(B);
    }
    fireEvent.contextMenu(tabEl('c.ts'));
    await clickItem('shell.tab.ctx.close_right');
    expect(close).toHaveBeenLastCalledWith([D]);
    expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor')).toBeUndefined();
  });

  it('命令「关闭组中的其他编辑器」/「关闭右侧编辑器」同样先把活动的预览 tab 转常驻', () => {
    for (const kind of ['others', 'right'] as const) {
      act(() => useEditorStore.getState().restorePreviewTab('editor', B));
      expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor')).toBe(B);
      closeActiveGroupEditors(kind);
      expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor')).toBeUndefined();
    }
  });

  it('常驻 tab 右键没有「保持打开」', () => {
    render(<EditorHeader onCloseRequest={vi.fn()} onCloseTabsRequest={vi.fn()} />);
    fireEvent.contextMenu(tabEl('a.ts'));
    expect(items().map(labelOf)).not.toContain(t('shell.tab.ctx.keep_open'));
  });
});
