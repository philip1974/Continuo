// @vitest-environment jsdom
// BDD: editor-go-to-definition / 已保存的非 UTF-8 文件也把编辑器里解码后的文本带给语言服务(边界审计第 170 轮)
// 第 170 轮 B 线:已保存(不脏)的非 UTF-8 文件(GBK / Shift JIS …,编辑器按 tab.encoding 解码)不随请求同步,语言服务自己按 UTF-8
// 读盘 —— 每个双字节字符读成 2 个 U+FFFD,同一行上其后的列号全部错位(转到定义落空 / 落错列)。服务那一侧的症状:
// electron/main ts-language-core 对 GBK 字节的 `const s = '中文'; function tg() {} tg();` 在编辑器列 34 请求 → definitions 为空。
// 这里钉 renderer 一侧:磁盘编码不是 UTF-8 的已打开文件,即使不脏也要把编辑器里的文本带给服务(VSCode 对所有打开的文档都同步内容)。
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ inputs: [] as unknown[] }));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    tsLanguage: {
      request: (input: unknown) => {
        h.inputs.push(input);
        return Promise.resolve({ ok: true, data: { status: 'ok', origin: null, definitions: [] } });
      },
      onEvent: () => () => {},
    },
  },
}));

import { createTab, useEditorStore } from '@/stores/editor.store';
import { _resetTsLanguageClientForTest, requestTsLanguage } from '@/panels/Editor/ts-language-client';
import type { TsRequestInput } from '../../../electron/shared/ts-language';

beforeEach(() => {
  h.inputs.length = 0;
  _resetTsLanguageClientForTest();
});

it('已保存的 GBK 文件:请求附带编辑器里解码后的文本(服务按 UTF-8 读盘会错列)', async () => {
  const p = '/ws/gbk.ts';
  const text = "const s = '中文'; function tg() {} tg();\n";
  useEditorStore.getState().openTab(createTab(p, text, undefined, 'gbk'), { groupId: 'editor' });
  await requestTsLanguage({ kind: 'definition', slot: 'command', path: p, line: 1, column: 34 });
  const input = h.inputs[0] as TsRequestInput;
  expect(input.docs.map((d) => ({ path: d.path, text: d.text }))).toEqual([{ path: p, text }]);
});
