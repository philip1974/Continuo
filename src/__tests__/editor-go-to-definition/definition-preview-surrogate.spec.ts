// @vitest-environment jsdom
// BDD: editor-go-to-definition / 定义位置的预览行(多定义选择框里显示的那行源码)截到 TS_PREVIEW_MAX 时不切开代理对:
// 定义所在行去首尾空白后第 TS_PREVIEW_MAX 个码元恰是 emoji 的高半时,previewOf 用 String#slice 按码元截 → 预览末尾是孤立代理项,
// DefinitionPickerModal 把它显示成「�」(同 7fcecaa36 进程名、workspace-search 预览「封顶处不留半个代理对」;VSCode 预览不造出孤立代理项)。(边界审计第 384 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTsLanguageCore } from '../../../electron/main/ts-language/ts-language-core';
import { TS_PREVIEW_MAX } from '../../../electron/shared/ts-language';

const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
let dir = '';
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('定义预览截断不留半个代理对', () => {
  it('第 TS_PREVIEW_MAX 个码元是 emoji 高半时,预览不含孤立代理项', () => {
    dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'def-preview-')));
    writeFileSync(path.join(dir, 'tsconfig.json'), '{}');
    const head = 'export const helper = 1; //';
    writeFileSync(path.join(dir, 'b.ts'), `${head}${'a'.repeat(TS_PREVIEW_MAX - head.length - 1)}😀\n`);
    const a = path.join(dir, 'a.ts');
    writeFileSync(a, "import { helper } from './b';\nhelper;\n");
    const core = createTsLanguageCore({ root: dir });
    try {
      const { definitions } = core.definition(a, 2, 2);
      expect(definitions).toHaveLength(1);
      expect(definitions[0]!.preview).not.toMatch(LONE);
    } finally {
      core.dispose();
    }
  });
});
