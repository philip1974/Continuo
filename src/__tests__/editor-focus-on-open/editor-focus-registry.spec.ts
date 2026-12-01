// @vitest-environment jsdom
// 「打开后把焦点交给编辑器」请求的兑现时机(见同目录 README.md)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  registerEditorFocus,
  requestEditorFocus,
} from '../../panels/Editor/editor-focus-registry';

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

    it('请求时的焦点元素随后被移除(Quick Open 关闭、把焦点还给打开前的输入框)→ 不算用户移走,照常聚焦', async () => {
      const host = mount('<input aria-label="之前的输入框"><input aria-label="Quick Open">');
      const [before, picker] = [...host.querySelectorAll('input')];
      picker!.focus();
      requestEditorFocus('/l.ts');
      picker!.remove();
      before!.focus();
      expect(await settle('/l.ts')).toHaveBeenCalledTimes(1);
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
