// BDD: editor-go-to-definition / 动态 import() / require() 引用的文件后来才出现(边界审计第 134 轮复审)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTsLanguageCore, type TsLanguageCore } from '../../../electron/main/ts-language/ts-language-core';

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

describe('语言服务:动态 import / require 的文件后来才出现', () => {
  it('import() —— 不编辑再次跳转应找到', () => {
    const A = "async function f() { const m = await import('./b'); m.foo(); }\n";
    const a = w('src/a.ts', A);
    const first = names(a, 1, 55);
    w('src/b.ts', 'export function foo(): void {}\n');
    const after = names(a, 1, 55);
    core.applyChanges([{ path: a, text: A + '\n' }]);
    const edited = names(a, 1, 55);
    expect({ first, after, edited }).toEqual({ first: [], after: ['b.ts:1'], edited: ['b.ts:1'] });
  });
  it('CommonJS require(JS 文件)—— 不编辑再次跳转应找到', () => {
    const A = "const r = require('./c');\nr.bar();\n";
    const a = w('src/a.js', A);
    const first = names(a, 2, 3);
    w('src/c.js', 'exports.bar = function () {};\n');
    const after = names(a, 2, 3);
    core.applyChanges([{ path: a, text: A + '\n' }]);
    const edited = names(a, 2, 3);
    expect({ first, after, edited }).toEqual({ first: [], after: ['c.js:1'], edited: ['c.js:1'] });
  });
  it('CommonJS require 的包后来才装上', () => {
    const A = "const { foo } = require('pkg');\nfoo();\n";
    const a = w('src/a.js', A);
    const first = names(a, 2, 1);
    w('node_modules/pkg/package.json', JSON.stringify({ name: 'pkg', version: '1.0.0', types: 'index.d.ts' }));
    w('node_modules/pkg/index.d.ts', 'export declare function foo(): void;\n');
    const after = names(a, 2, 1);
    core.applyChanges([{ path: a, text: A + '\n' }]);
    const edited = names(a, 2, 1);
    expect({ first, after, edited }).toEqual({ first: ['a.js:1'], after: ['index.d.ts:1'], edited: ['index.d.ts:1'] });
  });
});
