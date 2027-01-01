// BDD: editor-go-to-definition / tsconfig 的 extends / files 指向非普通文件 → 语言服务不读它(边界审计第 149 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { createTsLanguageCore, type TsLanguageCore } from '../../../electron/main/ts-language/ts-language-core';

let ws: string;
let core: TsLanguageCore;
beforeEach(() => {
  ws = realpathSync(mkdtempSync(path.join(tmpdir(), 'co-ts-')));
  core = createTsLanguageCore({ root: ws });
});
afterEach(() => {
  core.dispose();
  vi.restoreAllMocks();
  rmSync(ws, { recursive: true, force: true });
});
const w = (rel: string, text: string): string => {
  const p = path.join(ws, rel);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
};
// /dev/null 是字符设备:读它立即 EOF,代表 FIFO / /dev/zero 这类非普通文件而不会挂住测试。

describe.skipIf(process.platform === 'win32')('语言服务:tsconfig 指到非普通文件', () => {
  it('extends 指向非普通文件(设备 / FIFO)→ 不应同步读它', () => {
    symlinkSync('/dev/null', path.join(ws, 'base.json'));
    w('tsconfig.json', JSON.stringify({ extends: './base.json', include: ['src'] }));
    const a = w('src/a.ts', 'export const x = 1;\nx;\n');
    const spy = vi.spyOn(ts.sys, 'readFile');
    core.definition(a, 2, 1);
    expect(spy.mock.calls.map((c) => path.basename(c[0]))).not.toContain('base.json');
  });
  it('files 列出的非普通文件 → 不应同步读它', () => {
    symlinkSync('/dev/null', path.join(ws, 'dev.ts'));
    w('tsconfig.json', JSON.stringify({ files: ['src/a.ts', 'dev.ts'] }));
    const a = w('src/a.ts', 'export const x = 1;\nx;\n');
    const spy = vi.spyOn(ts.sys, 'readFile');
    core.definition(a, 2, 1);
    expect(spy.mock.calls.map((c) => path.basename(c[0]))).not.toContain('dev.ts');
  });
  it('对照:import 到非普通文件 → 不读(fileExists 已挡)', () => {
    symlinkSync('/dev/null', path.join(ws, 'src-b.ts'));
    const a = w('a.ts', "import { foo } from './src-b';\nfoo;\n");
    const spy = vi.spyOn(ts.sys, 'readFile');
    core.definition(a, 2, 1);
    expect(spy.mock.calls.map((c) => path.basename(c[0]))).not.toContain('src-b.ts');
  });
});
