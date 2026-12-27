// @vitest-environment jsdom
// BDD: user-settings-main-store / 手改 user-settings.json 时尾逗号与 `}` / `]` 之间夹着零宽空格(U+200B,从网页 / 聊天复制配置常带):
// 按 JSONC 照常读入(尾逗号照常去掉),不算语法错误。
// 现状:U+200B 已换成空格,但判断「逗号之后是否只有空白」用的是 JS 的 \s(不含 U+200B),尾逗号没去掉 → JSON.parse 失败 → 按语法错误
// 处理,本次运行全部设置是默认值,界面修改全被拒。
// VSCode 依据:src/vs/base/common/json.ts isWhitespace 含 enQuad(0x2000)..zeroWidthSpace(0x200B);parse 默认 allowTrailingComma,
// 逗号后跳过空白遇到 `}` / `]` 即结束,不报错。(边界审计第 265 轮)(边界审计第 265 轮)
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));

import {
  USER_SETTINGS_FILE_NAMES,
  _resetUserSettingsForTest,
  getUserSettingsSnapshot,
  loadUserSettings,
} from '../../../electron/main/services/user-settings.service';

const tmp = setupTempDirs();
const fileOf = (): string => path.join(h.dir, USER_SETTINGS_FILE_NAMES.settings);

beforeEach(async () => {
  h.dir = await tmp.make('jsonc-zwsp-comma-');
  _resetUserSettingsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('尾逗号后的零宽空格按空白处理', () => {
  it.each([
    ['对象尾逗号', '{\n  "editor.fontSize": 18,\u200b\n}\n', { 'editor.fontSize': 18 }],
    ['尾逗号后零宽空格再接注释', '{\n  "editor.fontSize": 18,\u200b// 末项\n}\n', { 'editor.fontSize': 18 }],
  ])('%s → 照常读入', async (_name, text, record) => {
    await writeFile(fileOf(), text);
    await loadUserSettings();
    expect(getUserSettingsSnapshot().settings.record).toEqual(record);
  });
});
