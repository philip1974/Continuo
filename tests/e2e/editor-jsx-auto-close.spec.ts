// JSX / TSX 输入 `>` 补结束标签(实机键入;VSCode javascript / typescript.autoClosingTags):在父元素结束标签前回车写子元素也补,
// 已有自己的结束标签不重复补。BDD: src/__tests__/editor-jsx-auto-close/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const FILES: Record<string, string> = {
  'App.tsx': 'export const App = () => <main></main>;\n',
  'Card.jsx': 'export const Card = () => <p>text</p>;\n',
  'Gen.tsx': 'export const n = 1;\n',
};

let app: ElectronApplication;
let win: Page;
const dirs: string[] = [];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const ud = mkdtempSync(path.join(tmpdir(), 'jsxclose-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'jsxclose-ws-'));
  dirs.push(ud, ws);
  for (const [name, text] of Object.entries(FILES)) writeFileSync(path.join(ws, name), text);
  seedExplorerJson(ud, { root: ws });
  app = await launchContinuo(ud);
  win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
});

test.afterAll(async () => {
  if (app) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const editor = () => win.locator('.cm-editor:visible');
const lines = (): Promise<string[]> => editor().locator('.cm-content .cm-line').allTextContents();

async function open(name: string, line: number): Promise<void> {
  await openTreeItem(win, new RegExp(`^${name.replace('.', '\\.')}$`));
  await expect(editor().locator('.cm-content .cm-line').first()).toHaveText(FILES[name]!.split('\n')[0]!, { timeout: 10_000 });
  await expect.poll(() => editor().locator('.cm-content .cm-line span[class]').count(), { timeout: 10_000 }).toBeGreaterThan(0);
  await editor().locator('.cm-content .cm-line').nth(line - 1).click();
  await win.keyboard.press('End');
}

test('TSX:<main>|</main> 里回车再输入 <p>(光标紧挨着 </main>)→ 补 </p>', async () => {
  await open('App.tsx', 1);
  for (let i = 0; i < '</main>;'.length; i += 1) await win.keyboard.press('ArrowLeft');
  await win.keyboard.press('Enter');
  await win.keyboard.type('<p>');
  await expect.poll(async () => (await lines()).join('\n')).toMatch(/^export const App = \(\) => <main>\n\s*<p><\/p><\/main>;\n$/);
  await win.keyboard.type('hi');
  await expect.poll(async () => (await lines()).join('\n')).toMatch(/\n\s*<p>hi<\/p><\/main>;\n$/);
});

test('JSX:已有自己的结束标签不再补', async () => {
  await open('Card.jsx', 1);
  // 把 `<p>` 的 `>` 删掉再输回
  const doc = FILES['Card.jsx']!.split('\n')[0]!;
  await win.keyboard.press('Home');
  for (let i = 0; i < doc.indexOf('>text') + 1; i += 1) await win.keyboard.press('ArrowRight');
  await win.keyboard.press('Backspace');
  await win.keyboard.type('>');
  await expect.poll(lines).toEqual([doc, '']);
});

// 第七十八轮审计:.tsx 里 `<T,>` / `<T = string,>` / `<T extends X>` 是泛型参数(TypeScript 的判定),输入 `>` 不补 `</T>`
test('TSX:箭头函数泛型参数 <T,> / <T = string,> / <T extends X> 不补结束标签', async () => {
  await open('Gen.tsx', 1);
  const typed = ['const a = <T,>', 'const b = <T = string,>', 'const c = <T extends X>', 'const d = <T = string>'];
  for (const text of typed) {
    await win.keyboard.press('Enter');
    await win.keyboard.type(text);
  }
  // 未写完的泛型声明后回车会缩进,只比去掉首尾空白后的文字
  await expect.poll(async () => (await lines()).map((l) => l.trim())).toEqual(['export const n = 1;', ...typed, '']);
  // 普通元素照常补
  await win.keyboard.press('Enter');
  await win.keyboard.type('const e = <div>');
  await expect.poll(async () => (await lines()).at(-2)?.trim()).toBe('const e = <div></div>');
});
