// @vitest-environment jsdom
// BDD: plugin-output-channel / 当前显示的额外通道被 dispose 后同一时刻(同一同步任务里)以同名重建并写入新内容:同名 → 同一通道 id,
// 新通道的行号从 0 重新编号。输出面板应显示新通道的内容(VSCode:重建的通道是新的文本模型),而不是旧通道同号行的内容(边界审计第 230 轮)。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/co-api', () => ({
  coApi: {
    pluginFsRaw: {
      _registerPlugin: async () => ({ token: 't', generation: 1 }),
      _unregisterPlugin: async () => undefined,
    },
  },
}));

import { setLocale } from '@/i18n/translate';
import {
  _resetOutputChannelsForTest,
  getActiveOutputChannelId,
  pluginNamedOutputChannelId,
  readOutputChannel,
} from '../../plugins/output/output-channels';
import { createScopedAppController } from '../../plugins/scoped-app';
import { createTestCoApp } from '../../plugins/test-utils';
import { Output } from '../../panels/Output';

beforeEach(() => {
  setLocale('en');
  _resetOutputChannelsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLocale('zh');
});

const shownLines = (): string[] =>
  [...document.querySelectorAll('[data-output-channel] [data-line]')].map((el) => el.textContent ?? '');

it('dispose 后同名重建并 show:面板显示新通道的内容', () => {
  const ctl = createScopedAppController(createTestCoApp('1.0.0'), 'com.x', null, 'tok', [], 'X');
  const traceId = pluginNamedOutputChannelId('com.x', 'Trace');
  render(<Output />);
  let trace = ctl.app.output.createOutputChannel('Trace');
  act(() => {
    ctl.app.output.appendLine('host');
    trace.appendLine('old run');
    trace.show();
  });
  expect(getActiveOutputChannelId()).toBe(traceId);
  expect(shownLines()).toEqual(['old run']);

  act(() => {
    trace.dispose();
    trace = ctl.app.output.createOutputChannel('Trace');
    trace.appendLine('new run');
    trace.show();
  });

  expect(getActiveOutputChannelId()).toBe(traceId);
  expect(readOutputChannel(traceId).lines).toEqual(['new run']);
  expect(shownLines()).toEqual(['new run']);
});
