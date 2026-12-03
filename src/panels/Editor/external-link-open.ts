// 外链打开 + 打不开时的提示(Markdown 链接与终端链接共用;BDD: src/__tests__/editor-external-link-feedback/、terminal-url-click/)。
// - 超过 MAX_EXTERNAL_URL_LEN → 「链接过长」(warn,不发 IPC;IPC schema 也会拒)
// - main 外链出口拒绝:scheme 不允许 → 「出于安全原因未打开此链接:<scheme>」(与 Markdown 不安全 scheme 同文案同级别);过长 → 同上
// - 其它失败 / IPC 异常 → 按 code 本地化的 error

import { coApi } from '@/lib/co-api';
import { t } from '@/i18n';
import { localizeErrorByCode } from '@/lib/localize-error';
import { notify } from '@/notifications/notify';
import { notifyFailure, notifyThrownError } from '@/notifications/notify-thrown-error';
import { ERROR_CODES } from '@shared/error-codes';
import { MAX_EXTERNAL_URL_LEN } from '../../../electron/shared/url-limits';
import { blockedLinkScheme } from './link-resolve';

/** 「出于安全原因未打开此链接:<scheme>」,同一 scheme 只留一条。 */
export function notifyBlockedLinkScheme(scheme: string): void {
  notify.warn(t('panels.editor.link.blocked_scheme', { scheme }), { replaceKey: `editor.link-blocked:${scheme}` });
}

/** 「链接超过 2048 个字符,未打开」。 */
export function notifyLinkTooLong(): void {
  notify.warn(localizeErrorByCode(ERROR_CODES.EXTERNAL_LINK_TOO_LONG), { replaceKey: 'editor.link-too-long' });
}

/** 经 main 外链出口打开(白名单 + 受信域名确认);失败必有提示,无 unhandled rejection。 */
export function openExternalLink(url: string): void {
  if (url.length > MAX_EXTERNAL_URL_LEN) {
    notifyLinkTooLong();
    return;
  }
  coApi.shell
    .openExternal(url)
    .then((r) => {
      if (r.ok) return;
      if (r.code === ERROR_CODES.EXTERNAL_LINK_TOO_LONG) {
        notifyLinkTooLong();
      } else if (r.code === ERROR_CODES.EXTERNAL_LINK_BLOCKED) {
        // 白名单 scheme 但含控制字符等:没有可显示的 scheme → 通用「出于安全原因未打开此链接」
        const scheme = blockedLinkScheme(url);
        if (scheme !== null) notifyBlockedLinkScheme(scheme);
        else notify.warn(localizeErrorByCode(r.code, r.message), { replaceKey: 'editor.link-blocked' });
      } else {
        notifyFailure(r);
      }
    })
    .catch(notifyThrownError);
}
