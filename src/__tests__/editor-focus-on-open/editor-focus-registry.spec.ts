// @vitest-environment jsdom
// 「打开后把焦点交给编辑器」请求的兑现时机(见同目录 README.md)。
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ announcing: null as Document | null }));
// 有焦点的窗口(popout 子窗获焦时是子窗文档)
vi.mock('@/shell/dock/popout-documents', async (orig) => ({
  ...(await orig<object>()),
  getAnnouncingDocument: () => h.announcing ?? document,
}));

import {
  captureEditorFocusIntent,
  focusMountedEditor,
  registerEditorFocus,
  requestEditorFocus,
} from '../../panels/Editor/editor-focus-registry';
import { createTab, useEditorStore } from '../../stores/editor.store';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

describe('编辑器焦点请求', () => {
  it('视图已就绪 → 下一帧聚焦(晚于 Modal 关闭还焦点 / 旧编辑器卸载)', async () => {
    const focus = vi.fn();
    cleanups.push(registerEditorFocus('/a.ts', focus));
    requestEditorFocus('/a.ts');
    expect(focus).not.toHaveBeenCalled();
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('视图尚未挂载(读盘 / 引擎 chunk 加载中)→ 挂载后聚焦一次', async () => {
    requestEditorFocus('/b.ts');
    await nextFrame();
    const focus = vi.fn();
    cleanups.push(registerEditorFocus('/b.ts', focus));
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(1);
    // 请求已兑现:之后的重挂载不再抢焦点
    const again = vi.fn();
    cleanups.push(registerEditorFocus('/b.ts', again));
    await nextFrame();
    expect(again).not.toHaveBeenCalled();
  });

  it('只兑现给被请求的 tab;更新的请求取代旧请求', async () => {
    requestEditorFocus('/c.ts');
    requestEditorFocus('/d.ts');
    const c = vi.fn();
    const d = vi.fn();
    cleanups.push(registerEditorFocus('/c.ts', c));
    cleanups.push(registerEditorFocus('/d.ts', d));
    await nextFrame();
    expect(c).not.toHaveBeenCalled();
    expect(d).toHaveBeenCalledTimes(1);
  });

  // 第 132 轮:请求时视图已挂载、兑现前 tab 被关掉(确认框「不保存」后关闭所有编辑器)→ 请求作废;此前它作为待兑现请求留到 5 秒,
  // 期间资源管理器单击预览同一文件(VSCode preserveFocus)时焦点被抢进编辑器。
  describe('请求的 tab 在兑现前被关掉', () => {
    const R = '/r.ts';
    afterEach(() => useEditorStore.setState({ tabs: [], activeTabId: null }));

    it('视图随 tab 关闭卸载 → 请求作废,之后重新打开同一文件(新视图登记)不抢焦点', async () => {
      useEditorStore.setState({ tabs: [createTab(R, 'x')], activeTabId: R });
      const old = vi.fn();
      const off = registerEditorFocus(R, old);
      requestEditorFocus(R);
      useEditorStore.setState({ tabs: [], activeTabId: null });
      off();
      await nextFrame();
      expect(old).not.toHaveBeenCalled();

      useEditorStore.setState({ tabs: [createTab(R, 'x')], activeTabId: R });
      const reopened = vi.fn();
      cleanups.push(registerEditorFocus(R, reopened));
      await nextFrame();
      expect(reopened).not.toHaveBeenCalled();
    });

    it('tab 仍开着、视图换了一个(Markdown 切换模式重挂载)→ 照常聚焦新视图', async () => {
      useEditorStore.setState({ tabs: [createTab(R, 'x')], activeTabId: R });
      const old = vi.fn();
      const off = registerEditorFocus(R, old);
      requestEditorFocus(R);
      off();
      await nextFrame();
      const next = vi.fn();
      cleanups.push(registerEditorFocus(R, next));
      await nextFrame();
      expect(old).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  describe('focusMountedEditor:只在该 tab 此刻有挂载的视图时请求(确认框关闭后交还焦点)', () => {
    const M = '/m.ts';
    afterEach(() => useEditorStore.setState({ tabs: [], activeTabId: null }));

    it('视图仍在 → 下一帧聚焦它', async () => {
      const view = vi.fn();
      cleanups.push(registerEditorFocus(M, view));
      focusMountedEditor(M);
      await nextFrame();
      expect(view).toHaveBeenCalledTimes(1);
    });

    // 第 133 轮:同一提交里「仍然切换」到编辑模式,旧 CodeEditor 随后注销、Milkdown 异步登记 → 由新视图兑现
    it('兑现前该视图卸载但 tab 仍开着(换引擎重挂载)→ 之后登记的新视图获焦', async () => {
      useEditorStore.setState({ tabs: [createTab(M, 'x')], activeTabId: M });
      const view = vi.fn();
      const off = registerEditorFocus(M, view);
      focusMountedEditor(M);
      off();
      await nextFrame();
      const later = vi.fn();
      cleanups.push(registerEditorFocus(M, later));
      await nextFrame();
      expect(view).not.toHaveBeenCalled();
      expect(later).toHaveBeenCalledTimes(1);
    });

    it('兑现前 tab 随确认被关掉 → 作废,之后重新打开同一文件(新视图登记)不聚焦', async () => {
      useEditorStore.setState({ tabs: [createTab(M, 'x')], activeTabId: M });
      const view = vi.fn();
      const off = registerEditorFocus(M, view);
      focusMountedEditor(M);
      useEditorStore.setState({ tabs: [], activeTabId: null });
      off();
      await nextFrame();
      useEditorStore.setState({ tabs: [createTab(M, 'x')], activeTabId: M });
      const reopened = vi.fn();
      cleanups.push(registerEditorFocus(M, reopened));
      await nextFrame();
      expect(view).not.toHaveBeenCalled();
      expect(reopened).not.toHaveBeenCalled();
    });

    // 第 133 轮:确认后活动 tab 换成另一个(关闭流程已为它请求聚焦),它的视图还没登记 → 不作废那个请求
    it('请求时没有已挂载的视图 → 不请求(之后登记的视图不因它聚焦),也不作废更早的待兑现请求', async () => {
      requestEditorFocus('/older.ts');
      focusMountedEditor(M);
      await nextFrame();
      const later = vi.fn();
      const older = vi.fn();
      cleanups.push(registerEditorFocus(M, later));
      cleanups.push(registerEditorFocus('/older.ts', older));
      await nextFrame();
      expect(later).not.toHaveBeenCalled();
      expect(older).toHaveBeenCalledTimes(1);
    });

    it('更新的请求取代它', async () => {
      const view = vi.fn();
      const other = vi.fn();
      cleanups.push(registerEditorFocus(M, view));
      cleanups.push(registerEditorFocus('/other.ts', other));
      focusMountedEditor(M);
      requestEditorFocus('/other.ts');
      await nextFrame();
      expect(view).not.toHaveBeenCalled();
      expect(other).toHaveBeenCalledTimes(1);
    });
  });

  describe('视图挂载前焦点被用户移走(VSCode editorPanes shouldRestoreFocus)', () => {
    function mount(html: string): HTMLElement {
      const host = document.createElement('div');
      host.innerHTML = html;
      document.body.appendChild(host);
      cleanups.push(() => host.remove());
      return host;
    }
    async function settle(tabId: string, groupId?: string): Promise<ReturnType<typeof vi.fn>> {
      await nextFrame();
      const focus = vi.fn();
      cleanups.push(registerEditorFocus(tabId, focus, groupId));
      await nextFrame();
      return focus;
    }

    it('移到别处的输入框(如 ⇧⌘F 搜索框)→ 视图登记时不再抢焦点', async () => {
      const host = mount('<div role="tree" tabindex="0"></div><input aria-label="搜索">');
      host.querySelector<HTMLElement>('[role=tree]')!.focus();
      requestEditorFocus('/f.ts');
      host.querySelector('input')!.focus();
      expect(await settle('/f.ts')).not.toHaveBeenCalled();
    });

    it('视图已就绪、下一帧兑现前焦点已被移到别处的输入框(主线程繁忙时先处理了按键)→ 同样不抢', async () => {
      const host = mount('<button>x</button><input aria-label="搜索">');
      const focus = vi.fn();
      cleanups.push(registerEditorFocus('/m.ts', focus));
      host.querySelector('button')!.focus();
      requestEditorFocus('/m.ts');
      host.querySelector('input')!.focus();
      await nextFrame();
      expect(focus).not.toHaveBeenCalled();
    });

    it('移到别处的 textarea / contenteditable(另一个编辑器组的编辑区)→ 同样不抢', async () => {
      const host = mount(
        '<button>x</button><textarea></textarea>' +
          '<div data-editor-panel-root="" data-editor-group-id="g2"><div contenteditable="true" tabindex="-1"></div></div>',
      );
      host.querySelector('button')!.focus();
      requestEditorFocus('/g.ts', 'g1');
      host.querySelector('textarea')!.focus();
      expect(await settle('/g.ts', 'g1')).not.toHaveBeenCalled();
      requestEditorFocus('/g2.ts', 'g1');
      host.querySelector<HTMLElement>('[contenteditable]')!.focus();
      expect(await settle('/g2.ts', 'g1')).not.toHaveBeenCalled();
    });

    it('移到的不是可输入元素(按钮 / 树行)、焦点丢到 body、或仍是请求时的元素 → 照常聚焦', async () => {
      const host = mount('<input aria-label="q"><button>x</button>');
      const input = host.querySelector('input')!;
      input.focus();
      requestEditorFocus('/h.ts');
      host.querySelector('button')!.focus();
      expect(await settle('/h.ts')).toHaveBeenCalledTimes(1);

      requestEditorFocus('/i.ts');
      (document.activeElement as HTMLElement).blur();
      expect(await settle('/i.ts')).toHaveBeenCalledTimes(1);

      input.focus();
      requestEditorFocus('/j.ts');
      expect(await settle('/j.ts')).toHaveBeenCalledTimes(1);
    });

    it('移到本编辑器组内的输入框(组内查找框等)→ 照常聚焦', async () => {
      const host = mount('<button>x</button><div data-editor-panel-root="" data-editor-group-id="g1"><input></div>');
      host.querySelector('button')!.focus();
      requestEditorFocus('/k.ts', 'g1');
      host.querySelector('input')!.focus();
      expect(await settle('/k.ts', 'g1')).toHaveBeenCalledTimes(1);
    });

    it('请求时焦点在对话框里、对话框随后关闭(命令面板关闭、Modal 把焦点还给打开前的输入框)→ 不算用户移走,照常聚焦', async () => {
      const host = mount('<input aria-label="之前的输入框"><div class="wm-modal-content"><input aria-label="命令面板"></div>');
      const before = host.querySelector<HTMLInputElement>('[aria-label="之前的输入框"]')!;
      host.querySelector<HTMLInputElement>('[aria-label="命令面板"]')!.focus();
      requestEditorFocus('/l.ts');
      host.querySelector('.wm-modal-content')!.remove();
      before.focus();
      expect(await settle('/l.ts')).toHaveBeenCalledTimes(1);
    });

    it('请求时的焦点元素(点链接所在的旧编辑器)随打开卸载后,焦点被用户移到别处的输入框 → 不抢', async () => {
      const host = mount(
        '<div data-editor-panel-root="" data-editor-group-id="g1"><div contenteditable="true" tabindex="-1"></div></div>' +
          '<input aria-label="搜索">',
      );
      const old = host.querySelector<HTMLElement>('[contenteditable]')!;
      old.focus();
      requestEditorFocus('/n.ts', 'g1');
      old.remove();
      host.querySelector('input')!.focus();
      expect(await settle('/n.ts', 'g1')).not.toHaveBeenCalled();
    });
  });

  // 打开入口在用户操作那一刻(打开 / 读盘的 await 之前)记下焦点意图(VSCode doOpenEditor 在 await doSetInput 前 getActiveElement)
  describe('captureEditorFocusIntent:操作那一刻记,打开 / 读盘之后兑现', () => {
    function mount(html: string): HTMLElement {
      const host = document.createElement('div');
      host.innerHTML = html;
      document.body.appendChild(host);
      cleanups.push(() => host.remove());
      return host;
    }

    it('读盘期间焦点被用户移到别处的输入框(⇧⌘F)→ 打开后 focus() 不抢回;shouldFocus 为 false', async () => {
      const host = mount('<div role="tree" tabindex="0"></div><input aria-label="搜索">');
      host.querySelector<HTMLElement>('[role=tree]')!.focus();
      const intent = captureEditorFocusIntent();
      // ……await 读盘期间
      host.querySelector('input')!.focus();
      expect(intent.shouldFocus('g1')).toBe(false);
      const focus = vi.fn();
      cleanups.push(registerEditorFocus('/o.ts', focus, 'g1'));
      intent.focus('/o.ts', 'g1');
      await nextFrame();
      expect(focus).not.toHaveBeenCalled();
    });

    it('期间焦点没动 → 照常聚焦;shouldFocus 为 true', async () => {
      const host = mount('<div role="tree" tabindex="0"></div>');
      host.querySelector<HTMLElement>('[role=tree]')!.focus();
      const intent = captureEditorFocusIntent();
      expect(intent.shouldFocus('g1')).toBe(true);
      const focus = vi.fn();
      cleanups.push(registerEditorFocus('/p.ts', focus, 'g1'));
      intent.focus('/p.ts', 'g1');
      await nextFrame();
      expect(focus).toHaveBeenCalledTimes(1);
    });
  });

  // popout:请求时记主窗的焦点元素;打开时把目标组所在的子窗拉到前台,子窗里原先的焦点元素(如终端 textarea)成为活动元素
  describe('目标编辑器组在 popout 子窗', () => {
    afterEach(() => {
      h.announcing = null;
    });

    function popout(html: string): Document {
      const frame = document.createElement('iframe');
      document.body.appendChild(frame);
      cleanups.push(() => frame.remove());
      const doc = frame.contentDocument!;
      doc.body.innerHTML = html;
      return doc;
    }

    it('子窗被程序拉到前台、其活动元素是子窗终端的输入区 → 不算用户移走,照常聚焦', async () => {
      const row = document.createElement('div');
      row.tabIndex = 0;
      document.body.appendChild(row);
      cleanups.push(() => row.remove());
      row.focus();
      const child = popout('<textarea aria-label="终端"></textarea><div data-editor-panel-root="" data-editor-group-id="g2"></div>');
      const intent = captureEditorFocusIntent();
      child.querySelector('textarea')!.focus();
      h.announcing = child;
      expect(intent.shouldFocus('g2')).toBe(true);
      const focus = vi.fn();
      cleanups.push(registerEditorFocus('/q.ts', focus, 'g2'));
      intent.focus('/q.ts', 'g2');
      await nextFrame();
      expect(focus).toHaveBeenCalledTimes(1);
    });

    it('目标组在主窗,用户期间切到另一个子窗的输入框 → 不抢', () => {
      const row = document.createElement('div');
      row.tabIndex = 0;
      document.body.appendChild(row);
      cleanups.push(() => row.remove());
      row.focus();
      const child = popout('<textarea aria-label="终端"></textarea>');
      const intent = captureEditorFocusIntent();
      child.querySelector('textarea')!.focus();
      h.announcing = child;
      expect(intent.shouldFocus('g1')).toBe(false);
    });
  });

  it('注销后的视图不再被聚焦', async () => {
    const focus = vi.fn();
    const unregister = registerEditorFocus('/e.ts', focus);
    requestEditorFocus('/e.ts');
    unregister();
    await nextFrame();
    expect(focus).not.toHaveBeenCalled();
  });
});
