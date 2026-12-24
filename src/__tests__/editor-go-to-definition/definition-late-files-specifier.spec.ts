// BDD: editor-go-to-definition / 点在说明符字符串上、正则 / 模板里的引用之后:文件后来才出现也能跳到(边界审计第 135 轮复审)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTsLanguageCore, type TsLanguageCore } from '../../../electron/main/ts-language/ts-language-core';

const log = (_o: unknown): void => {};
let ws: string;
let core: TsLanguageCore;
let clock = 0;
beforeEach(() => {
  ws = realpathSync(mkdtempSync(path.join(tmpdir(), 'co-ts-late-')));
  clock = 1_000_000;
  core = createTsLanguageCore({ root: ws, now: () => clock });
});
afterEach(() => {
  core.dispose();
  rmSync(ws, { recursive: true, force: true });
});
const w = (rel: string, text: string): string => {
  const p = path.join(ws, rel);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
};
const names = (a: string, line: number, col: number) => { clock += 5000; return core.definition(a, line, col).definitions.map((d) => `${path.basename(d.path)}:${d.line}`); };

describe('语言服务:点在说明符字符串上(文件后来才出现)', () => {
  const late = (name: string, file: string, src: string, line: number, col: number, lateFile = 'src/late.ts'): void => {
    it(name, () => {
      const a = w(file, src);
      const first = names(a, line, col);
      w(lateFile, lateFile.endsWith('.js') ? 'exports.foo = function () {};\n' : 'export function foo(): void {}\n');
      const after = names(a, line, col);
      const after2 = names(a, line, col);
      core.applyChanges([{ path: a, text: src + '\n' }]);
      const edited = names(a, line, col);
      log({ late: name, first, after, after2, edited });
      expect(after).toEqual(edited);
    });
  };
  late('static import: 点字符串', 'src/a.ts', "import { foo } from './late';\nfoo();\n", 1, 25);
  late('static import: 点用处(对照)', 'src/a.ts', "import { foo } from './late';\nfoo();\n", 2, 1);
  late('side-effect import: 点字符串', 'src/a.ts', "import './late';\n", 1, 12);
  late('export-from: 点字符串', 'src/a.ts', "export * from './late';\n", 1, 19);
  late('dynamic import: 点字符串', 'src/a.ts', "async function f() { const m = await import('./late'); m.foo(); }\n", 1, 48);
  late('dynamic import: 点用处(对照)', 'src/a.ts', "async function f() { const m = await import('./late'); m.foo(); }\n", 1, 58);
  late('js require: 点字符串', 'src/a.js', "const r = require('./late');\nr.foo();\n", 1, 22, 'src/late.js');
  late('js require: 点用处(对照)', 'src/a.js', "const r = require('./late');\nr.foo();\n", 2, 3, 'src/late.js');
  late('import = require: 点字符串', 'src/a.ts', "import x = require('./late');\nx.foo();\n", 1, 23);
  late('包名(非相对)static: 点字符串', 'src/a.ts', "import { foo } from 'late';\nfoo();\n", 1, 23, 'node_modules/late/index.d.ts');
  late('template `./late` 说明符: 点用处', 'src/a.ts', 'async function f() { const m = await import(`./late`); m.foo(); }\n', 1, 58);
  late('jsx attr import(): 点用处', 'src/a.tsx', "async function f() { const m = await import('./late'); m.foo(); return <div title={String(m)} />; }\n", 1, 58);
  late('regex 含反引号之后的 import(): 点用处', 'src/a.ts', "const re = /[`'\"]/g;\nasync function f() { const m = await import('./late'); m.foo(); }\n", 2, 58);
  late('regex 含反引号之后的 static import: 点用处', 'src/a.ts', "const re = /[`]/g;\nimport { foo } from './late';\nfoo();\n", 3, 1);
  late('js: 模板 ${} 内 require: 点用处', 'src/a.js', "const s = `${require('./late').foo()}`;\n", 1, 33, 'src/late.js');
  late('js: 模板字符串之后的 require(含 ${}): 点用处', 'src/a.js', "const s = `a ${1} b`;\nconst r = require('./late');\nr.foo();\n", 3, 3, 'src/late.js');
});
