// @vitest-environment jsdom
// BDD: unified-toast-notification / 两个同名文件的「恢复失败」提示不合并:各有一条、各带自己的按钮(边界审计第 205 轮)
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { NotificationsProvider } from '@/notifications/NotificationsProvider';
import { ToastViewport } from '@/notifications/ToastViewport';
import { notifyRestoreEncodingFailed } from '@/notifications/notify-open-failed';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import { stubAppWindowFocus } from '../_helpers/app-window-focus';

stubAppWindowFocus();
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('恢复失败提示:同名文件', () => {
  it('两个同名文件各有一条带「通过编码重新打开」按钮的提示', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <NotificationsProvider>
        <ToastViewport />
      </NotificationsProvider>,
    );
    const failure = { code: ERROR_CODES.FS_NOT_UTF8, message: 'not utf-8' };
    act(() => {
      // main-app 的 onRestoreEncodingFailed 传 basename:/w/a/index.txt 与 /w/b/index.txt 都是 index.txt
      notifyRestoreEncodingFailed('index.txt', failure, async () => ({ ok: true }));
      notifyRestoreEncodingFailed('index.txt', failure, async () => ({ ok: true }));
    });
    expect(document.querySelectorAll('.toast')).toHaveLength(2);
    expect(document.querySelectorAll('.toast__actions button')).toHaveLength(2);
  });
});
