// topic-15 unified-toast-notification: public notify API mirror and no-provider contracts. BDD 先行,源实现 Op3-Op11 落地后才会通过。

// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import {
  NotificationsProvider,
  useNotify,
} from '@/notifications/NotificationsProvider';
import { notify } from '@/notifications/notify';
import {
  NOTIFY_LEVELS,
  NOTIFY_MESSAGE_MAX,
  NOTIFY_CODE_MAX,
  isNotifyLevel,
} from '../../../electron/shared/notify-channels';

let seenLevels: string[] = [];
let seenCount = 0;
let seenMessages: string[] = [];

function Probe() {
  const api = useNotify();
  seenLevels = api.notifications.map((n) => n.level);
  seenCount = api.notifications.length;
  seenMessages = api.notifications.map((n) => n.message);
  return null;
}

afterEach(() => {
  vi.restoreAllMocks();
  seenLevels = [];
  seenCount = 0;
  seenMessages = [];
  cleanup();
});

describe('unified-toast-notification: notify public API', () => {
  it("T2 exposes four sugar functions and maps warn to internal 'warning'", () => {
    render(
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>,
    );

    act(() => {
      notify.error('e');
      notify.warn('w');
      notify.info('i');
      notify.success('s');
    });

    expect(seenLevels).toEqual(['error', 'warning', 'info', 'success']);
  });

  it('T3 mirrors to console by default based on notification level', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    render(
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>,
    );

    act(() => {
      notify.error('e', { code: 'E' });
      notify.warn('w', { code: 'W' });
      notify.info('i', { code: 'I' });
      notify.success('s', { code: 'S' });
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledTimes(2);
    expect(errorSpy.mock.calls[0]?.join(' ')).toContain('e');
  });

  it('T3b mirror=false suppresses console output but still enqueues', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>,
    );

    act(() => {
      notify.error('quiet', { code: 'QUIET', mirror: false });
    });

    expect(errorSpy).not.toHaveBeenCalled();
    expect(seenCount).toBe(1);
  });

  // 边界(E311):本地 notify 路径与 IPC-push / SDK 对称限长 —— 超长 message 截断到 NOTIFY_MESSAGE_MAX(保留可见
  // 反馈),超长 / 空 code 丢弃(code 是标识符,截断只会得到不存在的 code;与 SDK notifications.show 同一规则)。
  it('E311 超长 message 截断、超长 code 丢弃(console mirror + 入队 Toast)', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>,
    );

    act(() => {
      notify.error('x'.repeat(NOTIFY_MESSAGE_MAX + 1000), {
        code: 'c'.repeat(NOTIFY_CODE_MAX + 100),
      });
    });

    // console mirror:console.error(prefix, message) —— message 截断到 NOTIFY_MESSAGE_MAX,超长 code 丢弃 → 无 code 前缀。
    const [prefix, message] = errorSpy.mock.calls[0] as [string, string];
    // neutralize 敏感:去 notifyCore 截断则 message.length = MAX+1000。
    expect(message.length).toBe(NOTIFY_MESSAGE_MAX);
    expect(prefix).toBe('[notify]');
    // 入队 Toast 的 message 同样截断。
    expect(seenMessages[0]?.length).toBe(NOTIFY_MESSAGE_MAX);
  });

  it('截断不切开代理对(emoji 跨过 NOTIFY_MESSAGE_MAX → 整个丢掉,toast / console 不出现 �)', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>,
    );
    act(() => {
      notify.error(`${'x'.repeat(NOTIFY_MESSAGE_MAX - 1)}😀tail`);
    });
    const [, message] = errorSpy.mock.calls[0] as [string, string];
    expect(message).toBe('x'.repeat(NOTIFY_MESSAGE_MAX - 1));
    expect(seenMessages[0]).toBe('x'.repeat(NOTIFY_MESSAGE_MAX - 1));
  });

  it('E311 空串 code 丢弃(与超长同规则)', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>,
    );
    act(() => {
      notify.error('msg', { code: '' });
    });
    expect(errorSpy.mock.calls[0]?.[0]).toBe('[notify]');
  });

  it('E311 上限内 message → 原样(回归)', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>,
    );
    act(() => {
      notify.error('short msg', { code: 'OK' });
    });
    expect(seenMessages[0]).toBe('short msg');
    expect(errorSpy.mock.calls[0]?.[1]).toBe('short msg');
  });

  it('T3c before provider mount: does not throw, mirrors console, and does not buffer stale messages', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => notify.error('pre-mount', { code: 'PRE' })).not.toThrow();
    expect(errorSpy).toHaveBeenCalledTimes(1);

    render(
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>,
    );
    expect(seenCount).toBe(0);

    act(() => {
      notify.error('post-mount', { code: 'POST', mirror: false });
    });
    expect(seenCount).toBe(1);
  });
});

describe('T2c notify.dismissKey', () => {
  it('关闭该 replaceKey 的通知,其它通知不动;没有该 key / 未 mount 时无操作', () => {
    expect(() => notify.dismissKey('k')).not.toThrow();
    render(
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>,
    );
    act(() => {
      notify.warn('keyed', { replaceKey: 'k', mirror: false });
      notify.warn('other', { replaceKey: 'k2', mirror: false });
      notify.info('plain', { mirror: false });
    });
    act(() => notify.dismissKey('missing'));
    expect(seenMessages).toEqual(['keyed', 'other', 'plain']);
    act(() => notify.dismissKey('k'));
    expect(seenMessages).toEqual(['other', 'plain']);
  });
});

describe('T2b 通知级别单一来源(shared NOTIFY_LEVELS)', () => {
  it('守卫接受全部级别', () => {
    expect(NOTIFY_LEVELS).toEqual(['info', 'warning', 'error', 'success']);
    for (const level of NOTIFY_LEVELS) expect(isNotifyLevel(level)).toBe(true);
  });

  it.each([['warn'], ['bogus'], [''], ['INFO'], [null], [undefined], [1], [{}]])(
    '守卫拒未知值:%j',
    (value) => {
      expect(isNotifyLevel(value)).toBe(false);
    },
  );
});
