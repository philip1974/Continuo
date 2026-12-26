// 设置页「受信任的域」(VSCode「Manage Trusted Domains」:受信域名列表,默认项只读)。
// 值在 main(外链确认在 main 判定,确认框里的「信任 <域名>」由 main 写入):挂载时读,订阅 main 的变更广播,增删经 IPC 整体替换。
// BDD: src/__tests__/external-link-trusted-domains/

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Badge, Button, IconButton, Input } from '@/design';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';
import { useT } from '@/i18n';
import { coApi } from '@/lib/co-api';
import { CloseIcon } from '@/lib/ui-icons';
import { notifyFailure, notifyThrownError } from '@/notifications/notify-thrown-error';
import type { SettingItemSpec } from '../registries/SettingItemRegistry';
import { SETTING_ROW_LAYOUT_CLASS_NAME, SETTING_ROW_TEXT_CLASS_NAME } from './SettingItemRow';
import { announce } from '@/lib/announce';
import {
  TRUSTED_DOMAIN_MAX_LEN,
  TRUSTED_DOMAINS_MAX,
  isStorableTrustedDomain,
} from '../../../electron/shared/trusted-domains';

export function TrustedDomainsSettingRow({ spec }: { readonly spec: SettingItemSpec }) {
  const t = useT();
  const title = spec.titleKey ? t(spec.titleKey) : spec.title;
  const description = spec.descriptionKey ? t(spec.descriptionKey) : spec.description;
  const titleId = `setting-title-${spec.id}`;
  // 同 ValueSettingItemRow(VSCode 行 aria-label 含描述):添加输入框经 aria-describedby 读到描述。本行无 override / 「已修改」;
  // 列表项的移除按钮不引用(VSCode 列表 widget 行的 aria-label 只读该项,不带设置描述)。
  const descriptionId = `setting-description-${spec.id}`;
  const addErrorId = `setting-add-error-${spec.id}`;
  const [defaults, setDefaults] = useState<readonly string[]>([]);
  const [user, setUserState] = useState<readonly string[]>([]);
  // 与 state 同步更新的最新列表:写回应答到达、尚未重绘的间隙里点下一项时不按旧闭包的列表算(见 latest)
  const userRef = useRef<readonly string[]>([]);
  const setUser = (list: readonly string[]): void => {
    userRef.current = list;
    setUserState(list);
  };
  // 读盘失败:本次修改存不下来(main 判定),在列表上方写明
  const [persistBlocked, setPersistBlocked] = useState(false);
  const [draft, setDraft] = useState('');
  // 添加被拒(main 规整时会丢掉的模式 / 列表已满):保留草稿并在行内说明,改草稿即清除。此前照常提交,main 丢掉后返回成功,
  // 输入框被清空、列表不变,看起来像已添加
  // 存 key 不存译文:切换界面语言后跟着换
  const [addError, setAddError] = useState<'invalid' | 'full' | null>(null);
  const addErrorText =
    addError === 'invalid'
      ? t('settings.trusted_domains.invalid')
      : addError === 'full'
        ? t('settings.trusted_domains.full', { max: TRUSTED_DOMAINS_MAX })
        : null;

  useEffect(() => {
    let alive = true;
    // 订阅失败(API 未注入等)不影响读取与编辑,只是看不到别处的实时变更
    let off = (): void => {};
    try {
      off = coApi.shell.onTrustedDomainsChanged((list) => setUser(list));
    } catch (err) {
      console.warn('[settings] trusted domains subscribe failed', err);
    }
    void Promise.resolve()
      .then(() => coApi.shell.getTrustedDomains())
      .then((r) => {
        if (!alive) return;
        if (!r.ok) return notifyFailure(r);
        setDefaults(r.data.defaults);
        setUser(r.data.user);
        setPersistBlocked(r.data.persistBlocked);
      })
      .catch((err: unknown) => {
        if (alive) notifyThrownError(err);
      });
    return () => {
      alive = false;
      off();
    };
  }, []);

  // 已提交给 main、应答还没回来的列表:接着的增删在它上面改(此前按渲染时的旧列表整体替换 —— 连点两项的 ×,第二次写回把第一项带回来)
  const pendingRef = useRef<{ readonly list: readonly string[] } | null>(null);
  const latest = (): readonly string[] => pendingRef.current?.list ?? userRef.current;

  const save = async (next: readonly string[]): Promise<boolean> => {
    const mine = { list: next };
    pendingRef.current = mine;
    try {
      return await saveNow(next);
    } finally {
      if (pendingRef.current === mine) pendingRef.current = null;
    }
  };

  const saveNow = async (next: readonly string[]): Promise<boolean> => {
    try {
      const r = await coApi.shell.setTrustedDomains(next);
      if (!r.ok) {
        notifyFailure(r);
        return false;
      }
      setUser(r.data);
      return true;
    } catch (err) {
      notifyThrownError(err);
      return false;
    }
  };

  // 移除后该项(连同焦点所在的移除按钮)消失 → 焦点移到原位置的下一项(没有则上一项)的移除按钮,用户项清空则移到添加输入框
  //(APG:焦点移到逻辑最近元素;VSCode settingsWidgets renderList 重绘后把焦点交给选中行)。等该项真正离开列表(写回应答
  // 与 main 广播谁先到都行)再移;焦点已被移到列表外(如开始在输入框打字)则不抢。
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [focusAfterRemove, setFocusAfterRemove] = useState<{ domain: string; index: number } | null>(null);
  useEffect(() => {
    if (focusAfterRemove === null || user.includes(focusAfterRemove.domain)) return;
    setFocusAfterRemove(null);
    const list = listRef.current;
    if (list === null || !focusWithinOrLost(list.ownerDocument, list)) return;
    const buttons = list.querySelectorAll<HTMLElement>('[data-trusted-domain-remove]');
    const next = buttons.length > 0 ? buttons[Math.min(focusAfterRemove.index, buttons.length - 1)] : null;
    (next ?? inputRef.current)?.focus();
  }, [focusAfterRemove, user]);

  const remove = (domain: string, index: number) => {
    setFocusAfterRemove({ domain, index });
    void save(latest().filter((x) => x !== domain)).then((ok) => {
      if (!ok) setFocusAfterRemove(null);
    });
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const value = draft.trim();
    if (value === '') return;
    const error = !isStorableTrustedDomain(value) ? 'invalid' : !latest().includes(value) && latest().length >= TRUSTED_DOMAINS_MAX ? 'full' : null;
    setAddError(error);
    if (error !== null) {
      announce(
        error === 'invalid' ? t('settings.trusted_domains.invalid') : t('settings.trusted_domains.full', { max: TRUSTED_DOMAINS_MAX }),
        { doc: inputRef.current?.ownerDocument },
      );
      return;
    }
    // 写回在途时用户又改了输入框 → 不清掉新输入(只清仍是这次提交的那份)
    void save([...latest(), value]).then((ok) => ok && setDraft((d) => (d.trim() === value ? '' : d)));
  };

  return (
    // 行可聚焦、↑↓ 在行间移动(BDD: settings-list-keyboard):role / 可访问名 / focus-ring 同 SettingItemRow。
    <div
      tabIndex={-1}
      role="group"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      data-setting-row={spec.id}
      className="group/setting @container relative border-b border-line/50 py-5 outline-none focus-visible:outline-solid focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-focus-ring last:border-b-0"
    >
      <div className={SETTING_ROW_LAYOUT_CLASS_NAME}>
        <div className={SETTING_ROW_TEXT_CLASS_NAME}>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span id={titleId} className="min-w-0 break-words text-sm text-fg">
              {title}
            </span>
            <Badge size="xs" className="min-w-0 max-w-full">
              <code className="min-w-0 truncate" title={spec.id}>
                {spec.id}
              </code>
            </Badge>
          </div>
          {description && (
            <div id={descriptionId} className="mt-1 text-xs text-fg-muted">
              {description}
            </div>
          )}
        </div>
        <div className="flex w-80 min-w-0 max-w-full shrink-0 flex-col gap-2">
          {persistBlocked && (
            // 读盘失败是挂载时读到的本会话静态状态(不是操作结果):静态说明,不作 live region(与内容同次出现的 live region 也不播)。
            <div data-trusted-domains-not-saved="" className="text-xs text-warning">
              {t('settings.trusted_domains.not_saved')}
            </div>
          )}
          <ul ref={listRef} aria-labelledby={titleId} className="flex flex-col gap-1">
            {defaults.map((d) => (
              <li key={`default:${d}`} className="flex min-h-6 items-center gap-2 text-xs text-fg-muted">
                <code className="min-w-0 flex-1 break-all font-mono">{d}</code>
                <Badge size="xs">{t('settings.trusted_domains.default_badge')}</Badge>
              </li>
            ))}
            {user.map((d, i) => (
              <li key={`user:${d}`} className="flex min-h-6 items-center gap-2 text-xs text-fg">
                <code className="min-w-0 flex-1 break-all font-mono">{d}</code>
                <IconButton
                  size="xs"
                  title={t('settings.trusted_domains.remove', { domain: d })}
                  aria-label={t('settings.trusted_domains.remove', { domain: d })}
                  data-trusted-domain-remove=""
                  onClick={() => remove(d, i)}
                >
                  <CloseIcon size={12} />
                </IconButton>
              </li>
            ))}
            {user.length === 0 && (
              <li className="text-xs text-fg-dim">{t('settings.trusted_domains.empty')}</li>
            )}
          </ul>
          <form className="flex min-w-0 items-center gap-2" onSubmit={add}>
            <Input
              ref={inputRef}
              type="text"
              size="sm"
              aria-label={t('settings.trusted_domains.input_label')}
              aria-describedby={[description ? descriptionId : '', addError !== null ? addErrorId : ''].filter(Boolean).join(' ') || undefined}
              aria-invalid={addError !== null ? true : undefined}
              placeholder={t('settings.trusted_domains.placeholder')}
              maxLength={TRUSTED_DOMAIN_MAX_LEN}
              value={draft}
              onChange={(e) => {
                setDraft((e.target as HTMLInputElement).value);
                setAddError(null);
              }}
              className="min-w-0 flex-1"
            />
            <Button type="submit" size="sm" variant="secondary" disabled={draft.trim() === ''}>
              {t('settings.trusted_domains.add')}
            </Button>
          </form>
          {addError !== null && (
            <div id={addErrorId} data-trusted-domains-add-error="" className="text-xs text-error">
              {addErrorText}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
