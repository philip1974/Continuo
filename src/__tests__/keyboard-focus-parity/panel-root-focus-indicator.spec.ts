// BDD:只经脚本聚焦的面板根落点(空编辑器组、输出面板、主窗空态、欢迎页、资源管理器空态)键盘获焦时有可见焦点指示:
// focus-visible 内描边 1px --md-focus-ring(VSCode focusBorder;四套主题各有值),鼠标点击不显示。见同目录 README 第 9 条。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const RING = [
  'focus-visible:outline-solid',
  'focus-visible:outline-1',
  'focus-visible:-outline-offset-1',
  'focus-visible:outline-focus-ring',
];

/** 文件里带 marker 的那个 JSX 元素的 className。 */
function classNameNear(file: string, marker: string, nth = 0): string {
  const s = src(file);
  let at = -1;
  for (let i = 0; i <= nth; i += 1) at = s.indexOf(marker, at + 1);
  expect(at, `${file}: ${marker}`).toBeGreaterThanOrEqual(0);
  const m = /className="([^"]*)"/.exec(s.slice(at, at + 1200));
  return m![1]!;
}

describe('面板根落点的焦点指示', () => {
  it.each([
    ['src/panels/Editor/EditorPanel.tsx', 'data-editor-panel-root=""', 0],
    ['src/panels/Output.tsx', 'data-panel-focus-root=""', 0],
    ['src/panels/Output.tsx', 'data-panel-focus-root=""', 1],
    ['src/shell/dock/EmptyState.tsx', 'data-dock-empty=""', 0],
    ['src/panels/Welcome/WelcomePage.tsx', 'data-welcome-page=""', 0],
    ['src/panels/Explorer/FolderTree.tsx', 'ref={emptyStateRef}', 0],
  ] as const)('%s(%s #%i)', (file, marker, nth) => {
    const cls = classNameNear(file, marker, nth).split(/\s+/);
    for (const c of RING) expect(cls, c).toContain(c);
  });

  it('--md-focus-ring 在四套主题(light / dark / hc-dark / hc-light)都有值', () => {
    const tokens = src('src/styles/design-tokens.css');
    expect(tokens.match(/--md-focus-ring:\s*#[0-9a-f]{6}/gi)?.length).toBe(4);
    expect(src('src/styles/theme.css')).toContain('--color-focus-ring: var(--md-focus-ring)');
  });
});
