// @vitest-environment jsdom
// BDD(不变量 fuzz):同一文件拆在 2–3 个编辑器组随机编辑 / 撤销 / 重做 / 重载 / 移动 tab,每步断言 token 不拆不重、行不拼坏、每次撤销 /
// 重做只动某一次输入或重载的 token、各视图与 store 一致(公共部分见 ../_helpers/editor-undo-fuzz.tsx)。
// 本文件:token = 两个全局唯一的 CJK 字符(差异算法撕不开,只有位置映射错了才会拆开 / 重复)。有落点歧义的写法见 *-ambiguous-*.spec.tsx。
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

import { CJK_PAIR, describeUndoFuzz } from '../_helpers/editor-undo-fuzz';

describeUndoFuzz(CJK_PAIR, 0);
