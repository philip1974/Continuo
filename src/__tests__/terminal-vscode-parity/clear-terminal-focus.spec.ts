// @vitest-environment jsdom
// BDD: terminal-vscode-parity / 2 ⌘K 清屏只在终端获焦时由按键触发(VSCode workbench.action.terminal.clear when: terminalFocus)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/shell/dock/dock-api-ref', async (orig) => ({
  ...(await orig<typeof import('@/shell/dock/dock-api-ref')>()),
  getDockApi: () => ({}),
}));

import TerminalPlugin from '@/core-plugins/TerminalPlugin';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { winningCommandFor } from '@/plugins/command-palette/useCommandHotkeys';
import { terminalYieldedCommandId } from '@/panels/Terminal/terminal-hotkeys';
import { TERMINAL_ATTR } from '@/lib/editor-text-focus';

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

/** ⌘K 派发在 el 上(target = el)。 */
function cmdKOn(el: Element): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', metaKey: true, cancelable: true, bubbles: true });
  el.dispatchEvent(e);
  return e;
}

function append<T extends HTMLElement>(el: T, parent: HTMLElement = document.body): T {
  parent.appendChild(el);
  return el;
}

// 默认键 ⌘K 只在 mac 注册(terminalClearDefaultHotkey(detectPlatform()))
let platform: PropertyDescriptor | undefined;
beforeEach(() => {
  platform = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform');
  Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => 'MacIntel' });
});
afterEach(() => {
  document.body.innerHTML = '';
  if (platform) Object.defineProperty(Navigator.prototype, 'platform', platform);
});

describe('⌘K 清屏只在终端获焦时生效', () => {
  it('TerminalPlugin 注册的 terminal.clear 带 when: terminalFocus', () => {
    expect(registered().find((c) => c.id === 'terminal.clear')).toMatchObject({ when: 'terminalFocus' });
  });

  it('分发表:焦点在终端 xterm 输入框 → ⌘K 归清屏;资源管理器树 / 终端查找框 / body → 不归清屏', () => {
    const commands = registered();
    const host = append(document.createElement('div'));
    host.setAttribute(TERMINAL_ATTR, '');
    const xtermInput = append(document.createElement('textarea'), host);
    // 查找条与 xterm 容器同在面板里,但不在 TERMINAL_ATTR 容器内(同 VSCode terminalFocus 只看 xterm 获焦)
    const findInput = append(document.createElement('input'));
    const tree = append(document.createElement('div'));
    tree.setAttribute('role', 'tree');
    tree.tabIndex = 0;

    expect(winningCommandFor(cmdKOn(xtermInput), commands, 'mac', {})?.id).toBe('terminal.clear');
    for (const el of [tree, findInput, document.body]) {
      expect(winningCommandFor(cmdKOn(el), commands, 'mac', {})?.id).not.toBe('terminal.clear');
    }
  });

  it('终端里 ⌘K 仍让出给清屏(命令未注册时的约定默认键同样带 when)', () => {
    const host = append(document.createElement('div'));
    host.setAttribute(TERMINAL_ATTR, '');
    const xtermInput = append(document.createElement('textarea'), host);
    const noRegistry = { getAll: () => [] };
    expect(terminalYieldedCommandId(cmdKOn(xtermInput), 'mac', {}, noRegistry)).toBe('terminal.clear');
    expect(terminalYieldedCommandId(cmdKOn(document.body), 'mac', {}, noRegistry)).toBeNull();
  });
});
