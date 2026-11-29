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
