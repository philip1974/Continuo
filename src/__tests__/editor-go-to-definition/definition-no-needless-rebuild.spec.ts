// BDD: editor-go-to-definition / 「后来才出现的文件」重算只在请求文件有解析不到的模块引用时发生(边界审计第 134 轮复审)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type tsNs from 'typescript';

const captured = vi.hoisted(() => ({ services: [] as unknown[], hookArgs: [] as string[] }));
vi.mock('typescript', async (importOriginal) => {
  const actual = (await importOriginal()) as { default?: Record<string, unknown> } & Record<string, unknown>;
  const real = (actual.default ?? actual) as Record<string, unknown>;
  const wrapped = Object.create(real) as Record<string, unknown>;
  Object.defineProperty(wrapped, 'createLanguageService', { value: (host: Record<string, unknown>, reg: unknown) => {
    const orig = host['hasInvalidatedResolutions'] as ((p: string) => boolean) | undefined;
    if (orig) host['hasInvalidatedResolutions'] = (p: string) => { const r = orig(p); if (r) captured.hookArgs.push(p); return r; };
    const svc = (real['createLanguageService'] as (h: unknown, r: unknown) => unknown)(host, reg);
    captured.services.push(svc);
    return svc;
  } });
  return { ...actual, default: wrapped };
});
import { createTsLanguageCore, type TsLanguageCore } from '../../../electron/main/ts-language/ts-language-core';

let ws: string;
let core: TsLanguageCore;
let clock = 0;
beforeEach(() => {
  ws = realpathSync(mkdtempSync(path.join(tmpdir(), 'co-ts-late-')));
  clock = 1_000_000;
  captured.services.length = 0;
  captured.hookArgs.length = 0;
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
const svc = () => captured.services[captured.services.length - 1] as tsNs.LanguageService;
const prog = () => svc().getProgram();
const names = (a: string, line: number, col: number) => { clock += 5000; return core.definition(a, line, col).definitions.map((d) => `${path.basename(d.path)}:${d.line}`); };
/** 返回 [结果, 是否重建了程序] */
const probe = (a: string, line: number, col: number): [string[], boolean] => {
  core.warmup(a);
  const before = prog();
  const r = names(a, line, col);
  return [r, prog() !== before];
};

describe('语言服务:能解析的引用不触发重算', () => {
  it('各种 import 形态与关键字上的跳转都不重建程序', () => {
    w('tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, module: 'commonjs' }, include: ['src'] }));
    w('src/b.ts', 'export function foo(): void {}\nexport type T = number;\nexport default 1;\n');
    const a = w('src/a.ts', [
      "import { foo } from './b';",         // 1
      'foo();',                              // 2
      'const local = 1;',                    // 3
      'local;',                              // 4
      "import type { T } from './b';",      // 5
      'let t: T;',                           // 6
      "export * from './b';",               // 7
      "import req = require('./b');",       // 8
      'req.foo();',                          // 9
      "import * as ns from './b';",         // 10
      'ns.foo();',                           // 11
      "import def from './b';",             // 12
      'def;',                                // 13
      '',
    ].join('\n'));
    const out: Record<string, [string[], boolean]> = {};
    out['usage foo'] = probe(a, 2, 1);
    out['import-name foo'] = probe(a, 1, 10);
    out['import-spec str'] = probe(a, 1, 23);
    out['local'] = probe(a, 4, 1);
    out['type usage'] = probe(a, 6, 8);
    out['import type name'] = probe(a, 5, 15);
    out['export* spec'] = probe(a, 7, 17);
    out['req usage'] = probe(a, 9, 1);
    out['req decl name'] = probe(a, 8, 8);
    out['ns usage'] = probe(a, 11, 1);
    out['ns decl'] = probe(a, 10, 13);
    out['def usage'] = probe(a, 13, 1);
    out['kw import'] = probe(a, 1, 2);
    out['kw from'] = probe(a, 1, 16);
    out['kw export'] = probe(a, 7, 2);
    const rebuilt = Object.entries(out).filter(([, v]) => v[1]).map(([k]) => k);
    expect(rebuilt).toEqual([]);
  });

  it('解析得到但没有符号的引用(无 export 的文件、无类型的 JS 包)不重建;真解析不到的(无声明的 css)2 秒内只重算一次', () => {
    w('tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, module: 'commonjs', allowJs: true }, include: ['src'] }));
    w('src/polyfill.ts', 'globalThis.x = 1;\n');
    w('node_modules/untyped/package.json', JSON.stringify({ name: 'untyped', main: 'index.js' }));
    w('node_modules/untyped/index.js', 'module.exports = 1;\n');
    const ok = w('src/ok.ts', "import './polyfill';\nimport u from 'untyped';\nconst local = 1;\nlocal;\nu;\n");
    expect([probe(ok, 4, 1), probe(ok, 4, 1)]).toEqual([
      [['ok.ts:3'], false],
      [['ok.ts:3'], false],
    ]);
    const css = w('src/css.ts', "import './style.css';\nconst local = 1;\nlocal;\n");
    const step = (ms: number): boolean => {
      core.warmup(css);
      const before = prog();
      clock += ms;
      core.definition(css, 3, 1);
      return prog() !== before;
    };
    // 第一次重算(集合没变)→ 2 秒内不再重算 → 过了 2 秒再试一次
    expect([step(0), step(500), step(500), step(2500), step(100)]).toEqual([true, false, false, true, false]);
  });

  it('环境声明的模块(@types/node 的 node:fs、declare module \'*.css\')不算解析不到:隔 2 秒以上的文件内跳转也不重建', () => {
    w('tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, module: 'commonjs' }, include: ['src'] }));
    w('node_modules/@types/node/package.json', JSON.stringify({ name: '@types/node', version: '1.0.0', types: 'index.d.ts' }));
    w('node_modules/@types/node/index.d.ts', "declare module 'node:fs' { export function readFileSync(p: string): string; }\n");
    w('src/env.d.ts', "declare module '*.css' { const c: Record<string, string>; export default c; }\n");
    const a = w('src/a.ts', "import * as fs from 'node:fs';\nimport css from './s.css';\nconst local = 1;\nlocal;\nfs;\ncss;\n");
    // probe 每次把时钟拨快 5 秒(超过限频窗口)
    expect([probe(a, 4, 1), probe(a, 4, 1), probe(a, 4, 1)].map((r) => r[1])).toEqual([false, false, false]);
  });
});
