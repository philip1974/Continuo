// @vitest-environment jsdom
// BDD:带严重度的操作结果:界面静态显示 + 经常驻播报区播报。见同目录 README。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { ResultMessage } from '../../lib/result-message';
import { announcedTexts as announced, resetAnnouncer } from '../_helpers/announced';

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

beforeEach(() => resetAnnouncer());
afterEach(() => cleanup());

describe('ResultMessage', () => {
  it('失败 → assertive 播报;成功 → polite 播报;界面文本与 className 原样、本身不是 live region', () => {
    const { container, rerender } = render(
      <ResultMessage msg={{ text: 'boom', isError: true }} className="mt-2 text-xs" />,
    );
    expect(container.textContent).toBe('boom');
    expect((container.firstElementChild as HTMLElement).className).toBe('mt-2 text-xs');
    expect(container.querySelector('[role],[aria-live]')).toBeNull();
    expect(announced('assertive')).toEqual(['boom']);
    rerender(<ResultMessage msg={{ text: 'ok', isError: false }} className="mt-2 text-xs" />);
    expect(container.textContent).toBe('ok');
    expect(announced('polite')).toEqual(['ok']);
  });

  // 第一百三十五轮:此前重挂的历史消息不带 role,挂载期间换成新消息时同一次提交里加上 role=status 并换文字 —— 礼貌型 live region
  // 与内容同时出现,多数读屏不播报。改为 VSCode 做法:播报写进内容变化前就已存在的常驻播报区。
  it('播报区在内容变化前已存在;重挂的历史消息不重复播报,之后的新成功消息照常播报', () => {
    const polite = document.querySelector('[data-live-announcer] [aria-live="polite"]');
    expect(polite).not.toBeNull();
    const done = { text: 'installed', isError: false };
    const first = render(<ResultMessage msg={done} className="x" />);
    expect(announced('polite')).toEqual(['installed']);
    first.unmount();

    const again = render(<ResultMessage msg={done} className="x" />);
    expect(again.container.textContent).toBe('installed');
    expect(announced('polite')).toEqual(['installed']);
    again.rerender(<ResultMessage msg={{ text: 'updated', isError: false }} className="x" />);
    // 同一个常驻节点(不是随内容新挂的 live region)
    expect(document.querySelector('[data-live-announcer] [aria-live="polite"]')).toBe(polite);
    expect(announced('polite')).toEqual(['installed', 'updated']);
    // 新对象哪怕文本相同也再播报
    again.rerender(<ResultMessage msg={{ text: 'updated', isError: false }} className="x" />);
    expect(announced('polite')).toEqual(['installed', 'updated', 'updated']);
  });

  it('同一条消息在挂载期间重渲染 → 不重复播报', () => {
    const msg = { text: 'ok', isError: false };
    const { container, rerender } = render(<ResultMessage msg={msg} className="x" />);
    rerender(<ResultMessage msg={msg} className="y" />);
    expect(container.textContent).toBe('ok');
    expect(announced('polite')).toEqual(['ok']);
  });

  it('msg 为 null → 不渲染、不播报', () => {
    const { container } = render(<ResultMessage msg={null} className="x" />);
    expect(container.innerHTML).toBe('');
    expect(announced('polite')).toEqual([]);
    expect(announced('assertive')).toEqual([]);
  });
});

describe('接线守卫', () => {
  it.each(['plugins/settings/PluginsTabContent.tsx', 'marketplace/MarketplaceTab.tsx'])('%s', (rel) => {
    const src = readFileSync(path.join(SRC_ROOT, rel), 'utf-8');
    expect(src).toContain('<ResultMessage');
    expect(src).not.toContain("isError ? 'alert' : 'status'");
  });
});
