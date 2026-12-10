// VSCode 内置语言配置对齐(实机):Shell 按缩进折叠、Python `# region` 折叠、Rust 输入 `'` 不补全、YAML `a:` 回车缩进、
// 语言无缩进时括号回车缩进(.sh / .ps1 / .pl / .md 源码模式含文档末尾 / .txt,.js 对照;超长行保护模式注释里的括号不算)、
// 行首键入右括号回缩(.js `)` / `]`、.sh `}`;YAML 标量里的 `)`、.html 的 `]` 不回缩)、
// tsconfig.json ⌘/ 加 `//`、无扩展名的 shebang 脚本按首行认作 Shell、go.mod ⌘/ 加 `//`(不当 XML)。BDD: src/__tests__/editor-language-config/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const isMac = process.platform === 'darwin';
const FOLD = isMac ? 'Meta+Alt+BracketLeft' : 'Control+Shift+BracketLeft';
const COMMENT = 'ControlOrMeta+Slash';

const FILES: Record<string, string> = {
  'build.sh': 'f() {\n  echo 1\n}\necho 2\n',
  'app.py': '# region setup\nx = 1\n# endregion\nprint(x)\n',
  'lib.rs': 'fn a<\n',
  'config.yaml': 'a:\nb: 1\n',
  'tsconfig.json': '{\n  "a": 1\n}\n',
  deploy: '#!/bin/bash\necho hi\n',
  'go.mod': 'module example.com/x\n\ngo 1.22\n',
  'a.sh': 'f() {}\n',
  'b.sh': 'f() {\n',
  'c.sh': '# {\n',
  'g.ps1': 'function f {}\n',
  'h.pl': 'sub f {}\n',
  'c.md': 'x [] y\n',
  'i.txt': 'a {}\n',
  'k.js': 'f() {}\n',
  'e.md': 'para (',
  'long.js': `// f(\n${'a'.repeat(20000)}\n`,
  'p.js': 'foo(\n  a,\n  b\n  \n',
  'q.js': 'x = [\n  1,\n  \n',
  'r.sh': 'f() {\n  echo hi\n  \n',
  'pipe.yaml': 'steps:\n  - script: echo hi\n    condition: and(\n        succeeded(),\n        eq(1, 1)\n        \n',
  's.yaml': 'run: |\n  f(\n    a\n    \n',
  't.yaml': 'key: >\n  f(\n    a\n    \n',
  'u.html': '<p>\n  see [\n      \n',
};

let app: ElectronApplication;
let win: Page;
const dirs: string[] = [];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui227-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui227-ws-'));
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

/** 打开文件,等内容(与语言包)就绪,光标放到第 n 行行尾。 */
async function open(name: string, n: number): Promise<void> {
  await openTreeItem(win, new RegExp(`^${name.replace('.', '\\.')}$`));
  const first = FILES[name]!.split('\n')[0]!;
  await expect(editor().locator('.cm-content .cm-line').first()).toHaveText(first, { timeout: 10_000 });
  await editor().locator('.cm-content .cm-line').nth(n - 1).click();
  await win.keyboard.press('End');
}

test('Shell 文件按缩进折叠:有折叠箭头,⌥⌘[ 折起函数体', async () => {
  await open('build.sh', 2);
  await expect.poll(() => editor().locator('.cm-foldGutter .cm-gutterElement span[title]').count(), { timeout: 10_000 }).toBeGreaterThan(0);
  await win.keyboard.press(FOLD);
  await expect.poll(lines).toEqual(['f() {…', '}', 'echo 2', '']);
});

test('Python `# region` … `# endregion` 可折叠', async () => {
  await open('app.py', 2);
  await win.keyboard.press(FOLD);
  await expect.poll(lines).toEqual(['# region setup…', 'print(x)', '']);
});

test("Rust 输入 `'`(生命周期)不自动补成 `''`", async () => {
  await open('lib.rs', 1);
  await expect.poll(() => editor().locator('.cm-content .cm-line span[class]').count(), { timeout: 10_000 }).toBeGreaterThan(0);
  await win.keyboard.type("'");
  await expect.poll(lines).toEqual(["fn a<'", '']);
  await win.keyboard.press('ControlOrMeta+z');
});

test('YAML `a:` 行尾回车 → 下一行缩进', async () => {
  await open('config.yaml', 1);
  await expect.poll(() => editor().locator('.cm-content .cm-line span[class]').count(), { timeout: 10_000 }).toBeGreaterThan(0);
  await win.keyboard.press('Enter');
  await win.keyboard.type('x');
  await expect.poll(async () => (await lines())[1]).toMatch(/^ +x$/);
  await win.keyboard.press('ControlOrMeta+z');
  await win.keyboard.press('ControlOrMeta+z');
});

// 第 302 轮 B:语言给不出缩进时回车按括号缩进(VSCode onEnter brackets);光标放在第 1 行行尾左移 left 格处
test.describe('语言无缩进时括号间 / 行尾左括号回车缩进', () => {
  const IND = expect.stringMatching(/^[ \t]+z$/);
  for (const [name, left, expected] of [
    ['a.sh', 1, [IND, '}']],
    ['b.sh', 0, [IND]],
    ['g.ps1', 1, [IND, '}']],
    ['h.pl', 1, [IND, '}']],
    ['c.md', 3, [IND, '] y']],
    ['i.txt', 1, [IND, '}']],
    ['k.js', 1, [IND, '}']],
    ['c.sh', 0, ['z']], // 注释里的 `{` 不算
  ] as const) {
    test(`${name}`, async () => {
      await open(name, 1);
      if (name.endsWith('.sh') || name.endsWith('.js')) {
        await expect.poll(() => editor().locator('.cm-content .cm-line span[class]').count(), { timeout: 10_000 }).toBeGreaterThan(0);
      }
      for (let i = 0; i < left; i++) await win.keyboard.press('ArrowLeft');
      await win.keyboard.press('Enter');
      await win.keyboard.type('z');
      const first = FILES[name]!.split('\n')[0]!;
      await expect.poll(lines).toEqual([first.slice(0, first.length - left), ...expected, '']);
      await win.keyboard.press('ControlOrMeta+z');
      await win.keyboard.press('ControlOrMeta+z');
      await expect.poll(lines).toEqual([first, '']);
    });
  }

  // 第 303 轮 A1:Markdown 源码模式文档末尾(无末尾换行)与文档中间一致
  test('e.md 文档末尾行尾左括号', async () => {
    await open('e.md', 1);
    await win.keyboard.press('Enter');
    await win.keyboard.type('z');
    await expect.poll(lines).toEqual(['para (', IND]);
    await win.keyboard.press('ControlOrMeta+z');
    await win.keyboard.press('ControlOrMeta+z');
    await expect.poll(lines).toEqual(['para (']);
  });

  // 第 303 轮 A1:超长行保护模式(不挂解析器)认不出注释,不按括号缩进
  test('long.js 超长行保护模式下注释里的 `(` 不算', async () => {
    await open('long.js', 1);
    await win.keyboard.press('Enter');
    await win.keyboard.type('z');
    await expect.poll(async () => (await lines()).slice(0, 2)).toEqual(['// f(', 'z']);
    await win.keyboard.press('ControlOrMeta+z');
    await win.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await lines()).slice(0, 1)).toEqual(['// f(']);
  });
});

// 第 334 轮 B:行上只有空白时键入右括号对齐到匹配左括号所在行的缩进(VSCode electric character;此前停在 2 格)
test.describe('键入右括号回缩到匹配左括号行的缩进', () => {
  for (const [name, n, ch] of [
    ['p.js', 4, ')'],
    ['q.js', 3, ']'],
    ['r.sh', 3, '}'],
  ] as const) {
    test(`${name} 键入 ${ch}`, async () => {
      await open(name, n);
      await expect.poll(() => editor().locator('.cm-content .cm-line span[class]').count(), { timeout: 10_000 }).toBeGreaterThan(0);
      await win.keyboard.type(ch);
      const before = FILES[name]!.split('\n');
      await expect.poll(lines).toEqual([...before.slice(0, n - 1), ch, ...before.slice(n)]);
      await win.keyboard.press('ControlOrMeta+z');
      await expect.poll(lines).toEqual(before);
    });
  }

  // 第 335 轮 A1:YAML 普通 / 块标量是字符串,值里的 `)` 不回缩(回缩可能让 YAML 解析失败);html brackets 无 `[]`,`]` 不回缩
  for (const [name, n, ch] of [
    ['pipe.yaml', 6, ')'],
    ['s.yaml', 4, ')'],
    ['t.yaml', 4, ')'],
    ['u.html', 3, ']'],
  ] as const) {
    test(`${name} 键入 ${ch} 不回缩`, async () => {
      await open(name, n);
      await expect.poll(() => editor().locator('.cm-content .cm-line span[class]').count(), { timeout: 10_000 }).toBeGreaterThan(0);
      await win.keyboard.type(ch);
      const before = FILES[name]!.split('\n');
      await expect.poll(lines).toEqual([...before.slice(0, n - 1), before[n - 1] + ch, ...before.slice(n)]);
      await win.keyboard.press('ControlOrMeta+z');
      await expect.poll(lines).toEqual(before);
    });
  }
});

test('tsconfig.json ⌘/ 加 `//` 行注释', async () => {
  await open('tsconfig.json', 2);
  await win.keyboard.press(COMMENT);
  await expect.poll(async () => (await lines())[1]).toBe('  // "a": 1');
  await win.keyboard.press('ControlOrMeta+z');
});

// 第七十六轮审计 A2:go.mod 的 `.mod` 是 XML 扩展名,此前 ⌘/ 写 `<!-- -->` 弄坏文件
test('go.mod ⌘/ 加 `//` 行注释(不当 XML)', async () => {
  await open('go.mod', 3);
  await win.keyboard.press(COMMENT);
  await expect.poll(async () => (await lines())[2]).toBe('// go 1.22');
  await win.keyboard.press('ControlOrMeta+z');
});

test('无扩展名的 `#!/bin/bash` 脚本认作 Shell:有高亮,⌘/ 加 `#`', async () => {
  await open('deploy', 2);
  await expect.poll(() => editor().locator('.cm-content .cm-line span[class]').count(), { timeout: 10_000 }).toBeGreaterThan(0);
  await win.keyboard.press(COMMENT);
  await expect.poll(async () => (await lines())[1]).toBe('# echo hi');
  await win.keyboard.press('ControlOrMeta+z');
});
