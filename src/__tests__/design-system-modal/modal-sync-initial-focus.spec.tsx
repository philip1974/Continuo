// @vitest-environment jsdom
// 打开弹窗后紧跟的按键进弹窗、不进后面的编辑器(VSCode QuickInputController.show 同步 inputBox.setFocus())。
// 此前初始焦点在下一帧(rAF):打开命令之后、下一帧之前的按键落进编辑器,直接改动文档(全量 e2e 负载下 ⇧⌘O 后的「S」成了
// 「S# Title」)。这里让 rAF 永不触发(相当于下一帧还没到),按键派发给当时的焦点元素(浏览器即如此)。
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useCallback, useEffect, useState } from 'react';
import { Modal } from '../../design/Modal';

let rafSpy: { mockRestore: () => void } | null = null;
beforeEach(() => {
  rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
});
afterEach(() => {
  cleanup();
  rafSpy?.mockRestore();
});

/** 编辑器(按键写进文档)+ ⌘P 打开的选择器(document 级热键监听,同 usePickerToggleHotkey)。 */
function Workbench({ inlineOnClose = false }: { readonly inlineOnClose?: boolean }) {
  const [open, setOpen] = useState(false);
  const [doc, setDoc] = useState('# Title');
  const [query, setQuery] = useState('');
  const [, force] = useState(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.key === 'p') setOpen(true);
      if (e.key === 'r') force((n) => n + 1); // 打开期间父组件重渲(onClose 换身份)
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const stableClose = useCallback(() => setOpen(false), []);
  const close = inlineOnClose ? () => setOpen(false) : stableClose;
  return (
    <>
      <div
        data-testid="editor"
        // -1:不让「原焦点已移除 → 回到原面板当前行(tabindex=0)」的兜底碰巧找回它,还原只能来自打开时记下的焦点
        tabIndex={-1}
        data-doc={doc}
        onKeyDown={(e) => {
          if (e.key.length === 1 && !e.metaKey) setDoc((d) => e.key + d);
        }}
      />
      <Modal visible={open} onClose={close}>
        <input
          data-testid="picker"
          data-autofocus
          value={query}
          onChange={() => {}}
          onKeyDown={(e) => {
            if (e.key.length === 1) setQuery((q) => q + e.key);
          }}
        />
      </Modal>
    </>
  );
}

/** 按键派发给此刻的焦点元素(act 内:同步更新随之提交,对应浏览器里事件之后的微任务)。 */
function press(key: string, init: KeyboardEventInit = {}): void {
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
  });
}

describe('Modal — 打开后同步移入焦点', () => {
  it('打开命令之后立即键入(下一帧之前):字符进弹窗输入框,编辑器文档不变', () => {
    const { getByTestId } = render(<Workbench />);
    const editor = getByTestId('editor');
    editor.focus();
    press('p', { metaKey: true });
    press('S');
    press('e');
    expect(document.activeElement).toBe(getByTestId('picker'));
    expect((getByTestId('picker') as HTMLInputElement).value).toBe('Se');
    expect(editor.dataset['doc']).toBe('# Title');
  });

  it('同步聚焦前记下的打开前焦点仍是编辑器:Esc 关闭后焦点回到编辑器', () => {
    const { getByTestId, queryByTestId } = render(<Workbench />);
    const editor = getByTestId('editor');
    editor.focus();
    press('p', { metaKey: true });
    press('Escape');
    expect(queryByTestId('picker')).toBeNull();
    expect(document.activeElement).toBe(editor);
  });

  it('从右键菜单打开:同步聚焦后焦点被菜单退场带走、落到 body(无 focusin)→ 下一帧再给初始焦点', () => {
    rafSpy?.mockRestore();
    const frames: FrameRequestCallback[] = [];
    rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    const { getByTestId } = render(<Workbench />);
    getByTestId('editor').focus();
    press('p', { metaKey: true });
    expect(document.activeElement).toBe(getByTestId('picker'));
    act(() => getByTestId('picker').blur()); // 菜单焦点陷阱拉走 → 菜单卸载 → body
    expect(document.activeElement).toBe(document.body);
    act(() => {
      for (const cb of frames.splice(0)) cb(0);
    });
    expect(document.activeElement).toBe(getByTestId('picker'));
  });

  it('焦点还在右键菜单里(菜单焦点陷阱未退场)→ 不同步抢焦点(不与陷阱互抢);菜单卸载后下一帧聚焦弹窗', () => {
    rafSpy?.mockRestore();
    const frames: FrameRequestCallback[] = [];
    rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    const menu = document.body.appendChild(document.createElement('div'));
    menu.setAttribute('role', 'menu');
    const item = menu.appendChild(document.createElement('button'));
    // Radix FocusScope(trapped)同款:焦点离开菜单即拉回
    let pulledBack = 0;
    const trap = (e: FocusEvent) => {
      if (menu.isConnected && !menu.contains(e.target as Node)) {
        pulledBack += 1;
        item.focus();
      }
    };
    document.addEventListener('focusin', trap);
    try {
      const { getByTestId } = render(<Workbench />);
      item.focus();
      press('p', { metaKey: true });
      expect(document.activeElement).toBe(item);
      expect(pulledBack).toBe(0); // 弹窗没在菜单退场前去抢焦点(真机里两边互抢递归到栈溢出)
      menu.remove();
      act(() => {
        for (const cb of frames.splice(0)) cb(0);
      });
      expect(document.activeElement).toBe(getByTestId('picker'));
    } finally {
      document.removeEventListener('focusin', trap);
      menu.remove();
    }
  });

  it('打开期间父组件重渲、onClose 换了身份:焦点留在弹窗里,随后的按键不进编辑器;Esc 仍关闭', () => {
    const { getByTestId, queryByTestId } = render(<Workbench inlineOnClose />);
    const editor = getByTestId('editor');
    editor.focus();
    press('p', { metaKey: true });
    press('r');
    expect(document.activeElement).toBe(getByTestId('picker'));
    press('S');
    expect(editor.dataset['doc']).toBe('# Title');
    press('Escape');
    expect(queryByTestId('picker')).toBeNull();
    expect(document.activeElement).toBe(editor);
  });
});
