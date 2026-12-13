// @vitest-environment jsdom
// 第 139 轮:agent 终端弹出到 popout 子窗后,授权弹窗只在主窗(子窗不挂弹窗、不能批准);主窗被子窗盖住时用户看不到。
// 授权弹窗显示期间,在本窗口的每个 popout 子窗里显示非模态提示条 + 「转到主窗口」按钮(用户点击 → 激活主窗);提示条里没有
// 任何批准 / 拒绝控件。见同目录 README「popout 提示条」。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { _resetAgentAuthForTest, useAgentAuthStore } from '../../stores/agent-auth.store';
import { getLocale, setLocale, type Locale } from '../../i18n';

const h = vi.hoisted(() => ({ docs: [] as Document[], subs: new Set<() => void>() }));
vi.mock('../../shell/dock/popout-documents', () => ({
  getPopoutDocuments: () => h.docs,
  subscribePopoutDocuments: (cb: () => void) => {
    h.subs.add(cb);
    return () => h.subs.delete(cb);
  },
}));

const announceMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/announce', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/announce')>()),
  announce: announceMock,
}));

import { AgentAuthPopoutHint } from '../../shell/AgentAuthPopoutHint';

const focus = vi.fn(() => Promise.resolve({ ok: true }));
let locale: Locale;

beforeEach(() => {
  _resetLmApiForTest();
  _resetAgentAuthForTest();
  Object.defineProperty(window, 'api', { value: { window: { focus } }, writable: true, configurable: true });
  captureLmApi();
  locale = getLocale();
  setLocale('zh');
  h.docs = [];
  focus.mockClear();
  announceMock.mockClear();
});

afterEach(() => {
  cleanup();
  setLocale(locale);
  delete (window as { api?: unknown }).api;
});

function popoutDoc(): Document {
  const doc = document.implementation.createHTMLDocument('popout');
  h.docs = [...h.docs, doc];
  act(() => {
    for (const cb of h.subs) cb();
  });
  return doc;
}

const hintIn = (doc: Document): HTMLElement | null => doc.querySelector('[data-agent-auth-popout-hint]');

describe('授权弹窗显示期间 popout 子窗里的提示条', () => {
  it('有待应答的授权请求 → 每个子窗显示「请在主窗口中确认」提示条(非模态),经该子窗常驻播报区播一次,主窗文档里没有', () => {
    render(<AgentAuthPopoutHint />);
    const a = popoutDoc();
    const b = popoutDoc();
    expect(hintIn(a)).toBeNull();
    expect(announceMock).not.toHaveBeenCalled();

    act(() => void useAgentAuthStore.getState().ensure({ requestId: 'r1', method: 'terminal.create_session' }));

    // 提示条与内容同次出现,自身作 live region 多数读屏不播 → 经各子窗的常驻播报区(announce)播报,提示条不带 live 属性
    expect(announceMock.mock.calls).toEqual([
      ['Agent 正在请求授权，请在主窗口中确认。', { politeness: 'polite', doc: a }],
      ['Agent 正在请求授权，请在主窗口中确认。', { politeness: 'polite', doc: b }],
    ]);
    for (const doc of [a, b]) {
      const hint = hintIn(doc)!;
      expect(hint.matches('[role], [aria-live]')).toBe(false);
      expect(hint.textContent).toContain('Agent 正在请求授权，请在主窗口中确认。');
      // 子窗不得直接批准:只有「转到主窗口」一个按钮
      expect([...hint.querySelectorAll('button')].map((x) => x.textContent)).toEqual(['转到主窗口']);
    }
    expect(hintIn(document)).toBeNull();
  });

  it('点「转到主窗口」→ 经 main 激活主窗(window:focus,不带 popoutName)', () => {
    render(<AgentAuthPopoutHint />);
    const doc = popoutDoc();
    act(() => void useAgentAuthStore.getState().ensure({ requestId: 'r1', method: 'debug.launch' }));
    // 子窗文档没有 defaultView(fireEvent 需要),直接派发原生点击
    act(() => hintIn(doc)!.querySelector('button')!.click());
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus.mock.calls[0]).toEqual([]);
  });

  it('收回排在前面的子窗:其余子窗的提示条不重挂(节点不变 → 不再播报、按钮上的焦点不丢)', () => {
    render(<AgentAuthPopoutHint />);
    const a = popoutDoc();
    const b = popoutDoc();
    act(() => void useAgentAuthStore.getState().ensure({ requestId: 'r1', method: 'terminal.create_session' }));
    const before = hintIn(b)!;
    const button = before.querySelector('button');
    announceMock.mockClear();

    h.docs = [b];
    act(() => {
      for (const cb of h.subs) cb();
    });

    expect(hintIn(a)).toBeNull();
    expect(hintIn(b)).toBe(before);
    expect(before.querySelector('button')).toBe(button);
    expect(announceMock).not.toHaveBeenCalled();
  });

  it('请求结算(应答 / 取消)后提示条消失;没有子窗时不渲染', () => {
    render(<AgentAuthPopoutHint />);
    act(() => void useAgentAuthStore.getState().ensure({ requestId: 'r1', method: 'terminal.create_session' }));
    expect(document.querySelector('[data-agent-auth-popout-hint]')).toBeNull();
    const doc = popoutDoc();
    expect(hintIn(doc)).not.toBeNull();
    act(() => useAgentAuthStore.getState().cancel('r1'));
    expect(hintIn(doc)).toBeNull();
  });
});
