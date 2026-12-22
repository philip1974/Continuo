import { z } from 'zod';
import { safeHandle } from '../safe-handle';
import { I18N_CHANNELS, type I18nChangedPayload } from '../../shared/i18n-channels';
import { LocaleSchema, type Locale } from '../../shared/i18n-types';
import {
  getCurrentLocale,
  getSystemDefaultLocale,
  setCurrentLocale,
  commitSetLocaleGen,
} from '../services/settings.service';
import { broadcastToWindows } from '../lib/broadcast';
import { LANGUAGE_SETTING_ID, onUserSettingsReloadedFromDisk } from '../services/user-settings.service';

const NoInput = z.undefined();

// Op9 注册的菜单重建 hook；Op9 之前为 null（IPC 仍能跑，只是不重建菜单）
let menuRebuilder: (() => void) | null = null;
export function setMenuRebuilder(fn: () => void): void {
  menuRebuilder = fn;
}

function broadcastChanged(payload: I18nChangedPayload): void {
  // race(R64):此时 locale 已提交到 disk/main;广播失败不得让 SET_LOCALE 返回 ok:false(locale 分裂),
  // 也不得中断其余窗口 —— broadcastToWindows 逐窗口 try/catch。
  broadcastToWindows(I18N_CHANNELS.CHANGED, () => payload, '[i18n] CHANGED');
}

export function registerI18nIpc(): void {
  safeHandle<undefined, Locale>(
    I18N_CHANNELS.GET_LOCALE,
    NoInput,
    () => getCurrentLocale(),
  );

  safeHandle<undefined, Locale>(
    I18N_CHANNELS.GET_SYSTEM_LOCALE,
    NoInput,
    () => getSystemDefaultLocale(),
  );

  safeHandle<Locale, I18nChangedPayload>(
    I18N_CHANNELS.SET_LOCALE,
    LocaleSchema,
    applyLocale,
  );
  // user-settings.json 被外部改了 general.language(运行中重读):没有发起窗口来推 main,由 main 自己对齐,各窗口随 locale 广播切换
  //(VSCode 外部改 settings.json 同样触发 onDidChangeConfiguration、按新值生效)。此前设置页显示新语言、界面停在旧语言直到重启。
  // 值不合法 / 删掉 → 系统默认(同 renderer 回落到默认)
  onUserSettingsReloadedFromDisk((scope, record) => {
    if (scope !== 'settings') return;
    const parsed = LocaleSchema.safeParse(Object.hasOwn(record, LANGUAGE_SETTING_ID) ? record[LANGUAGE_SETTING_ID] : undefined);
    const locale = parsed.success ? parsed.data : getSystemDefaultLocale();
    if (locale === getCurrentLocale()) return;
    applyLocale(locale).catch((err: unknown) => console.warn('[i18n] external language change not applied', err));
  });
}

async function applyLocale(locale: Locale): Promise<I18nChangedPayload> {
  // setCurrentLocale 写盘失败会上抛 → safeHandle 返回 error,不广播(失败不压掉前一个成功提交)。
  const gen = await setCurrentLocale(locale);
  // race(R36):仅当本次是「最新成功提交」才广播/重建。此前用 getSetLocaleGen()(已发起 gen)判定,
  // 会让「后发起但写盘失败」者压掉「先发起且已成功提交」者的广播 → 其它窗口/菜单停旧语言。
  if (commitSetLocaleGen(gen)) {
    if (menuRebuilder) {
      try {
        menuRebuilder();
      } catch (err) {
        // 重建菜单失败不阻断 locale 同步
        console.error('[i18n] menu rebuild failed', err);
      }
    }
    broadcastChanged({ locale, gen });
  }
  return { locale, gen };
}
