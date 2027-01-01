// @vitest-environment jsdom
// BDD: explorer-tree / 重命名 / 新建输入超长名(粘贴,> FS_NAME_MAX 码元)时,「名称无效」提示只显示前 FS_NAME_MAX 个码元加「…」;
// 第 FS_NAME_MAX 个码元恰是 emoji 高半时,String#slice 按码元截 → 提示文案里留下孤立高位代理,显示成「�…」。
// 期望不切开代理对(同 5b5178b6f / 7fcecaa36 的 sliceCodeUnits;VSCode trimLongName 本身按码元截,此处与项目其它显示截断一致,不造出孤立代理项)。(边界审计第 385 轮)
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '@/i18n';
import { renameErrorMessage } from '@/panels/Explorer/FileRow';
import { renameInputError } from '@/panels/Explorer/path-utils';
import { FS_NAME_MAX } from '../../../electron/shared/leaf-name';

const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

beforeEach(() => setLocale('en'));

describe('重命名超长名提示截断不留半个代理对', () => {
  it('第 FS_NAME_MAX 个码元是 emoji 高半时,提示不含孤立代理项', () => {
    const raw = `${'a'.repeat(FS_NAME_MAX - 1)}😀.ts`;
    const error = renameInputError(raw, 'old.ts', [], false);
    expect(error?.kind).toBe('invalid');
    const text = renameErrorMessage(error!);
    expect(text).toContain('aaaa');
    expect(text).not.toMatch(LONE);
  });
});
