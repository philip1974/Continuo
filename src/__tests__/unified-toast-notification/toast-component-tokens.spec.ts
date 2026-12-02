// topic-15 unified-toast-notification: Toast component design-token-only static guards. BDD 先行,源实现 Op3-Op11 落地后才会通过。

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');

function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), 'utf-8');
}

describe('unified-toast-notification: Toast token usage', () => {
  it('T11 Toast.tsx className does not use default Tailwind colors or hex literals', () => {
    const body = read('src/notifications/Toast.tsx');
    const forbidden = [
      /bg-neutral-/,
      /text-neutral-/,
      /border-neutral-/,
      /ring-sky-/,
      /bg-sky-/,
      /text-sky-/,
      /border-sky-/,
      /bg-\[#/,
      /text-\[#/,
      /border-\[#/,
      /#[0-9a-fA-F]{3,8}/,
    ];
    for (const re of forbidden) {
      expect(body, `forbidden token ${re}`).not.toMatch(re);
    }
  });

  it('T11b Toast.css uses CSS variables/currentColor/transparent instead of naked colors', () => {
    const body = read('src/notifications/Toast.css');
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect(body).not.toMatch(/\brgba?\(/);
    expect(body).not.toMatch(/bg-neutral-|text-sky-|border-neutral-/);
    expect(body).toMatch(/var\(--md-/);
  });

  // 窄窗口(主窗最小 400px):toast 宽度不超过视口减左右各 12px,左边与右边距一致,不贴窗口左边。
  it('T11c .toast max-width 受视口约束:min(420px, calc(100vw - 24px))', () => {
    const body = read('src/notifications/Toast.css');
    const rule = /\.toast\s*\{([^}]*)\}/.exec(body)?.[1] ?? '';
    expect(rule).toMatch(/max-width:\s*min\(420px,\s*calc\(100vw - 24px\)\)/);
    expect(read('src/notifications/ToastViewport.css')).toMatch(/right:\s*12px/);
  });

  it('T11d .toast min-width 也受视口约束(缩放后的最小窗口不伸出左缘):min(280px, calc(100vw - 24px))', () => {
    const rule = /\.toast\s*\{([^}]*)\}/.exec(read('src/notifications/Toast.css'))?.[1] ?? '';
    expect(rule).toMatch(/min-width:\s*min\(280px,\s*calc\(100vw - 24px\)\)/);
    expect(rule).not.toMatch(/min-width:\s*280px/);
  });

  it('T32 单条 toast 高不过 --toast-max-height,正文区拉伸后滚动(× 与按钮行留在 toast 里)', () => {
    const css = read('src/notifications/Toast.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = (sel: string) => new RegExp(`${sel.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    expect(rule('.toast')).toMatch(/max-height:\s*var\(--toast-max-height/);
    expect(rule('.toast__body')).toMatch(/overflow-y:\s*auto/);
    expect(rule('.toast__body')).toMatch(/min-height:\s*0/);
    expect(rule('.toast__body')).toMatch(/align-self:\s*stretch/);
    expect(rule('.toast__main')).toMatch(/min-height:\s*0/);
    expect(read('src/notifications/ToastViewport.css')).toMatch(/\.toast\[data-overflow-hidden\]\s*\{\s*display:\s*none/);
  });

  // 多行正文(批量拖入失败明细「失败 2 个：\n  a.txt: 原因\n  b.txt: 原因」)按行显示,不挤成一行;行内空白仍折叠。
  it('T12b .toast__message white-space: pre-line(正文里的换行保留)', () => {
    const css = read('src/notifications/Toast.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = /\.toast__message\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/white-space:\s*pre-line/);
  });
});
