// @vitest-environment jsdom
// BDD(不变量 fuzz,落点有歧义的 token):同 editor-groups-undo-fuzz.spec.tsx,token 换成共用长前缀的「重复单词」`item0a3;`(新行 token
// 即几乎相同的重复行)—— 重载差异在重复的 `item` / 行上落点有歧义(第 92 轮审计:`- item` 复制一行后别组删掉一行,撤销重载拼坏行)。
import { vi } from 'vitest';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async () => ({ ok: true, data: '' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { REPEATED_WORD, describeUndoFuzz } from '../_helpers/editor-undo-fuzz';

describeUndoFuzz(REPEATED_WORD, 15838);
