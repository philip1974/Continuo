// @vitest-environment jsdom
// BDD(不变量 fuzz,落点有歧义的 token):同 editor-groups-undo-fuzz.spec.tsx,token 换成共用分隔符的 ASCII `[0a3]` —— 重载差异在重复的
// `][`、`0` 上落点有歧义,可能从 token 中间切开(第 92 轮审计:`ab` → `abab` 后别组删掉第二个 `ab`,本组撤销重载得 `\n`)。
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

import { SHARED_DELIMITER, describeUndoFuzz } from '../_helpers/editor-undo-fuzz';

describeUndoFuzz(SHARED_DELIMITER, 7919);
