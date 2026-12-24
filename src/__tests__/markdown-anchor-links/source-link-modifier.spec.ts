// @vitest-environment jsdom
// BDD: markdown-anchor-links / 源码模式(CodeMirror)单击链接的修饰键按平台区分(VSCode clickLinkGesture:mac 只认 ⌘,其它平台只认 Ctrl)。
// macOS 上 Ctrl+单击是右键(弹菜单),此前 `metaKey || ctrlKey` 让它同时打开链接。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { markdown } from '@codemirror/lang-markdown';
import { markdownLinkClickExtension } from '@/panels/Editor/codemirror-markdown-links';

const realPlatform = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform');
function setPlatform(value: string): void {
  Object.defineProperty(navigator, 'platform', { configurable: true, get: () => value });
}
afterEach(() => {
  delete (navigator as { platform?: string }).platform;
  if (realPlatform) Object.defineProperty(Navigator.prototype, 'platform', realPlatform);
});

function mount() {
  const onLink = vi.fn();
  const doc = 'see [x](https://example.com/a) end\n';
  const parent = document.body.appendChild(document.createElement('div'));
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [markdown(), markdownLinkClickExtension(() => onLink)] }),
    parent,
  });
  // jsdom 无布局:坐标 → 链接地址里的位置
  view.posAtCoords = () => doc.indexOf('example');
  view.coordsAtPos = () => null; // jsdom 无布局:跳过「鼠标是否在文字上」的判断(见 editor-go-to-definition/pos-on-text.spec)
  const press = (mods: MouseEventInit) =>
    view.contentDOM.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ...mods }));
  return { onLink, press, destroy: () => { view.destroy(); parent.remove(); } };
}

describe('源码模式链接激活修饰键', () => {
  it('mac:⌘+单击打开,Ctrl+单击(右键)不打开', () => {
    setPlatform('MacIntel');
    const m = mount();
    m.press({ ctrlKey: true });
    expect(m.onLink).not.toHaveBeenCalled();
    m.press({ metaKey: true });
    expect(m.onLink).toHaveBeenCalledWith('https://example.com/a');
    m.destroy();
  });

  it('其它平台:Ctrl+单击打开,Meta(Win 键)+单击不打开', () => {
    setPlatform('Win32');
    const m = mount();
    m.press({ metaKey: true });
    expect(m.onLink).not.toHaveBeenCalled();
    m.press({ ctrlKey: true });
    expect(m.onLink).toHaveBeenCalledWith('https://example.com/a');
    m.destroy();
  });
});
