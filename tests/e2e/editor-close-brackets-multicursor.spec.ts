// 多光标输入右引号跳过各自自动补上的那个(VSCode autoClosingOvertype 按光标判定;第九十八轮审计 B 组)。
// 打包产物经构建期补丁 scripts/vite-codemirror-close-brackets.ts。BDD: src/__tests__/editor-close-brackets-multicursor/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

const cmContent = (window: Page): Locator => window.locator('main .cm-content');

type Sel = { create(ranges: unknown[], main: number): unknown; cursor(pos: number): unknown };
type CmView = {
  state: { doc: { toString(): string; line(n: number): { to: number } }; selection: { constructor: Sel } };
  dispatch(spec: unknown): void;
  focus(): void;
};
type CmEl = { cmTile: { root: { view: CmView } } };

test('两行行尾各一光标输入 "x"; → 两行都是 "x";(不多出右引号)', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'q.ts'), 'const a = \nconst b = \n');
  await openWorkspaceFile(window, ['q.ts']);
  await expect(cmContent(window)).toBeVisible({ timeout: 10_000 });
  await cmContent(window).evaluate((el) => {
    const view = (el as unknown as CmEl).cmTile.root.view;
    view.focus();
    const { doc, selection } = view.state;
    const S = selection.constructor; // EditorSelection(页面里拿不到模块导入)
    view.dispatch({ selection: S.create([S.cursor(doc.line(1).to), S.cursor(doc.line(2).to)], 1) });
  });
  await window.keyboard.type('"x";', { delay: 30 });
  await expect
    .poll(() => cmContent(window).evaluate((el) => (el as unknown as CmEl).cmTile.root.view.state.doc.toString()))
    .toBe('const a = "x";\nconst b = "x";\n');
});
