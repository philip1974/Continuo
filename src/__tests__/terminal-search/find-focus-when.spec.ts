// @vitest-environment jsdom
// BDD: terminal-search / S1d ⌘F 只在焦点在终端面板内(终端正文或其查找条)时由按键打开终端查找
//(VSCode workbench.action.terminal.focusFind when: or(terminalFindFocus, terminalFocusInAny))
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/shell/dock/dock-api-ref', async (orig) => ({
  ...(await orig<typeof import('@/shell/dock/dock-api-ref')>()),
  getDockApi: () => ({}),
}));

import TerminalPlugin from '@/core-plugins/TerminalPlugin';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { winningCommandFor } from '@/plugins/command-palette/useCommandHotkeys';
import { isTerminalSearchHotkey } from '@/panels/Terminal/terminal-hotkeys';
import { TERMINAL_ATTR, TERMINAL_VIEW_ATTR, whenCoveredBy, whenOverlaps } from '@/lib/editor-text-focus';

function registered(): CommandSpec[] {
  const commands: CommandSpec[] = [];
  const app = {
    panels: { register: vi.fn(() => ({ dispose: vi.fn() })) },
    commands: {
      register: vi.fn((spec: CommandSpec) => {
        commands.push(spec);
        return { dispose: vi.fn() };
      }),
    },
  };
  new TerminalPlugin(app as never, { id: 'core.terminal', name: 'Terminal', version: '1.0.0' }).onload();
  return commands;
}

function cmdFOn(el: Element): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', metaKey: true, cancelable: true, bubbles: true });
  el.dispatchEvent(e);
  return e;
}

function append<T extends HTMLElement>(el: T, parent: HTMLElement = document.body): T {
  parent.appendChild(el);
  return el;
}

/** 终端面板(TerminalPanelView 根带 TERMINAL_VIEW_ATTR):xterm 容器(TERMINAL_ATTR)+ 查找条输入框。 */
function terminalView(): { xtermInput: HTMLElement; findInput: HTMLElement } {
  const view = append(document.createElement('div'));
  view.setAttribute(TERMINAL_VIEW_ATTR, '');
  const host = append(document.createElement('div'), view);
  host.setAttribute(TERMINAL_ATTR, '');
  return { xtermInput: append(document.createElement('textarea'), host), findInput: append(document.createElement('input'), view) };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('S1d ⌘F 只在终端面板内由按键打开终端查找', () => {
  it('TerminalPlugin 注册的 terminal.search.toggle 带 when: terminalViewFocus', () => {
    expect(registered().find((c) => c.id === 'terminal.search.toggle')).toMatchObject({ when: 'terminalViewFocus' });
  });

  it('分发表:终端正文 / 终端查找框 → ⌘F 归终端查找;资源管理器树 / 搜索视图输入框 / 设置页 / body → 不归', () => {
    const commands = registered();
    const { xtermInput, findInput } = terminalView();
    const tree = append(document.createElement('div'));
    tree.setAttribute('role', 'tree');
    tree.tabIndex = 0;
    const searchViewInput = append(document.createElement('input'));
    const settings = append(document.createElement('div'));
    const settingsInput = append(document.createElement('input'), settings);

    expect(winningCommandFor(cmdFOn(xtermInput), commands, 'mac', {})?.id).toBe('terminal.search.toggle');
    expect(winningCommandFor(cmdFOn(findInput), commands, 'mac', {})?.id).toBe('terminal.search.toggle');
    for (const el of [tree, searchViewInput, settingsInput, document.body]) {
      expect(winningCommandFor(cmdFOn(el), commands, 'mac', {})?.id).not.toBe('terminal.search.toggle');
    }
  });

  it('终端正文里 ⌘F 仍由终端拦下打开查找(命令未注册时的约定默认键同样带 when)', () => {
    const { xtermInput } = terminalView();
    const noRegistry = { getAll: () => [] };
    expect(isTerminalSearchHotkey(cmdFOn(xtermInput), 'mac', {}, noRegistry)).toBe(true);
    expect(isTerminalSearchHotkey(cmdFOn(document.body), 'mac', {}, noRegistry)).toBe(false);
  });

  it('条件关系:终端类条件都落在 terminalViewFocus 之内;与编辑器条件互斥', () => {
    expect(whenCoveredBy('terminalFocus', 'terminalViewFocus')).toBe(true);
    expect(whenCoveredBy('terminalTextSelectedFocus', 'terminalViewFocus')).toBe(true);
    expect(whenCoveredBy('terminalViewFocus', 'terminalFocus')).toBe(false);
    expect(whenCoveredBy('terminalViewFocus', '!editorFocus')).toBe(true);
    expect(whenOverlaps('terminalViewFocus', 'terminalFocus')).toBe(true);
    expect(whenOverlaps('terminalViewFocus', 'editorFocus')).toBe(false);
  });
});
