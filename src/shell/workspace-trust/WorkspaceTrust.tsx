// 工作区信任的界面(对齐 VSCode workspace.contribution 的状态栏项 / workspaceTrustEditor 的管理页,最小版):
// - 状态栏「受限模式」项(盾牌图标 + tooltip 说明被禁用的功能,点击打开管理);
// - 管理工作区信任对话框(design Modal):当前文件夹状态、信任 / 不信任、已信任文件夹列表(可删除);
// - 授权弹窗(插件权限 / agent 授权)里的「此文件夹不受信任」提示。
// 「信任」只请 main 弹原生信任对话框(由用户在原生对话框里决定),renderer 没有直接置信任的入口;「不信任」/ 删除条目只收紧。
// BDD: src/__tests__/workspace-trust/

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { create } from 'zustand';
import { Button, IconButton, Modal } from '@/design';
import { createPickerSlice, type PickerSlice } from '@/plugins/picker/picker-slice';
import { useT, t as translate } from '@/i18n';
import { coApi } from '@/lib/co-api';
import { createLatestGuard } from '@/lib/latest-wins';
import { notifyFailure, notifyThrownError } from '@/notifications/notify-thrown-error';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { isRestrictedRoot, useWorkspaceTrustStore } from '@/stores/workspace-trust.store';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import type { WorkspaceTrustInfo } from '../../../electron/shared/workspace-trust';

const PRODUCT = 'Continuo';

/** 盾牌图标(VSCode codicon shield 的语义;lucide shield 字形)。仅装饰。 */
function ShieldIcon({ size = 12 }: { readonly size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
    </svg>
  );
}

/** 受限模式下被禁用 / 收紧的功能(状态栏 tooltip 与管理对话框共用)。 */
function restrictedFeatures(): string[] {
  return [translate('workspace_trust.feature.git'), translate('workspace_trust.feature.prompts')];
}

/** 本窗口当前文件夹是否已知处于受限模式。 */
export function useWorkspaceRestricted(): boolean {
  const root = useWorkspaceStore((s) => s.root);
  return useWorkspaceTrustStore((s) => isRestrictedRoot(s.state, root));
}

export const MANAGE_WORKSPACE_TRUST_COMMAND_ID = 'workbench.trust.manage';

/**
 * 管理工作区信任对话框的开关与所在窗口:画在触发它的窗口(popout 子窗里经命令面板 / 热键打开 → 画在子窗;同选择器、清除历史
 * 确认框,picker 切片的 hostDocument + PickerPortal)。BDD: src/__tests__/popout-picker/
 */
export const useManageWorkspaceTrustStore = create<PickerSlice>((set) =>
  createPickerSlice(set as Parameters<typeof createPickerSlice>[0]),
);

export function openManageWorkspaceTrust(): void {
  useManageWorkspaceTrustStore.getState().open();
}

/** 命令面板「工作区: 管理工作区信任」(VSCode workbench.trust.manage)。 */
export function manageWorkspaceTrustCommandSpec(): CommandSpec {
  return {
    id: MANAGE_WORKSPACE_TRUST_COMMAND_ID,
    title: 'Manage Workspace Trust',
    titleKey: 'commands.workspaces.manage_trust.title',
    category: 'Workspaces',
    categoryKey: 'commands.workspaces.category',
    fn: openManageWorkspaceTrust,
  };
}

/**
 * 状态栏「受限模式」项(VSCode status.workspaceTrust:左侧最前、prominent)。未受信任时显示,信任后即消失。
 * native button:24px 状态栏内的行内文本按钮(同状态栏其它项,design Button 最小高度超出状态栏);颜色走语义 token。
 */
export function RestrictedModeStatusItem({ className }: { readonly className: string }) {
  const t = useT();
  if (!useWorkspaceRestricted()) return null;
  const features = restrictedFeatures()
    .map((f) => `• ${f}`)
    .join('\n');
  return (
    <button
      type="button"
      data-restricted-mode=""
      onClick={openManageWorkspaceTrust}
      title={t('workspace_trust.status.tooltip', { features })}
      // VSCode ariaLabel「受限模式: 某些功能已禁用，因为此文件夹不受信任。」:以可见文字开头(WCAG 2.5.3 Label in Name)
      aria-label={t('workspace_trust.status.aria')}
      // prominent 底色(VSCode kind:'prominent' → statusBarItem.prominentBackground);悬停色以单色渐变层叠在底色之上
      //(VSCode 底色在外层 .statusbar-item、prominentHoverBackground 在内层 a,默认 = 半透明的 statusBarItem.hoverBackground),
      // 不替换底色 —— 普通悬停底色 bg-hover 不透明,换上去暗色下反而变暗
      className={`${className} gap-1 bg-statusbar-prominent text-fg hover:bg-linear-to-r hover:from-statusbar-prominent-hover hover:to-statusbar-prominent-hover`}
    >
      <span className="text-warning">
        <ShieldIcon />
      </span>
      {t('workspace_trust.status.text')}
    </button>
  );
}

/** 授权弹窗里的「此文件夹不受信任(受限模式)」提示;已受信任 / 未打开文件夹 / 状态未知 → 不渲染。 */
export function UntrustedWorkspaceNote() {
  const t = useT();
  if (!useWorkspaceRestricted()) return null;
  return (
    <p className="mb-3 flex items-start gap-1.5 text-xs text-fg" data-untrusted-workspace-note="">
      <span className="mt-px shrink-0 text-warning">
        <ShieldIcon size={14} />
      </span>
      <span className="min-w-0">{t('workspace_trust.note')}</span>
    </p>
  );
}

/** 管理工作区信任对话框(打开时挂载;App 顶层经 PickerPortal 画在触发它的窗口)。 */
export function WorkspaceTrustModal() {
  const open = useManageWorkspaceTrustStore((s) => s.isOpen);
  return open ? <WorkspaceTrustModalBody /> : null;
}

/**
 * 操作完成后焦点交还到哪里(VSCode workspaceTrustEditor.render:重画后聚焦原操作按钮,不在了聚焦 header;
 * WorkspaceTrustedUrisTable.delete:删除条目后焦点到下一行,没有则上一行)。origin = 被按下的按钮。
 */
type PendingFocus =
  | { readonly kind: 'action'; readonly origin: HTMLElement }
  | { readonly kind: 'remove'; readonly origin: HTMLElement; readonly index: number };

/** 按钮所在的 popout 子窗名(原生信任对话框挂在那个子窗上);在主窗 → undefined。 */
function popoutNameOf(el: HTMLElement): string | undefined {
  const view = el.ownerDocument.defaultView;
  return view === null || view === window || view.name === '' ? undefined : view.name;
}

function WorkspaceTrustModalBody() {
  const t = useT();
  const titleId = useId();
  const descriptionId = useId();
  const state = useWorkspaceTrustStore((s) => s.state);
  const [info, setInfo] = useState<WorkspaceTrustInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const pendingFocus = useRef<PendingFocus | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const actionRowRef = useRef<HTMLDivElement>(null);
  const foldersTitleRef = useRef<HTMLHeadingElement>(null);
  const foldersListRef = useRef<HTMLUListElement>(null);
  const [guard] = useState(createLatestGuard);
  const close = useCallback(() => useManageWorkspaceTrustStore.getState().close(), []);

  const reload = useCallback(async () => {
    const isLatest = guard.begin();
    try {
      const r = await coApi.workspaceTrust.getInfo();
      if (!isLatest()) return;
      if (r.ok) setInfo(r.data);
      else notifyFailure(r);
    } catch (err) {
      if (isLatest()) notifyThrownError(err);
    }
  }, [guard]);
  // main 推来新状态(信任 / 不信任 / 条目变化 / 换根)→ 重取
  useEffect(() => {
    void reload();
  }, [reload, state]);

  // 进行中按钮用 aria-disabled(不用原生 disabled):被按下的按钮保持可聚焦,焦点不掉到 body;重复点击在这里忽略
  const act = async (
    focus: PendingFocus,
    run: () => Promise<{ ok: boolean; code?: string; message?: string }>,
  ): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    pendingFocus.current = focus;
    setBusy(true);
    try {
      const r = await run();
      if (!r.ok) notifyFailure({ code: r.code ?? 'UNKNOWN', message: r.message ?? t('workspace_trust.manage.failed') });
    } catch (err) {
      notifyThrownError(err);
    } finally {
      // 先重取再结束 busy:下面的焦点交还看到的是操作后的列表
      await reload();
      busyRef.current = false;
      setBusy(false);
    }
  };

  // 被按下的按钮随重画消失(删除的那一行 / 信任状态变化后操作按钮不在了)→ 焦点交给最近的位置;按钮还在(操作没生效,或「信任」
  // 与「不信任」互换时 React 复用同一个按钮)→ 焦点本就在它上面,操作结束即放下。焦点已被移到别处(不在 body)→ 不抢。
  useLayoutEffect(() => {
    const p = pendingFocus.current;
    if (p === null) return;
    if (p.origin.isConnected) {
      if (!busy) pendingFocus.current = null;
      return;
    }
    pendingFocus.current = null;
    const doc = p.origin.ownerDocument;
    const active = doc.activeElement;
    if (active !== null && active !== doc.body) return;
    let target: HTMLElement | null | undefined;
    if (p.kind === 'action') {
      target = actionRowRef.current?.querySelector('button') ?? titleRef.current;
    } else {
      const buttons = foldersListRef.current?.querySelectorAll<HTMLElement>('button');
      target = buttons?.[p.index] ?? buttons?.[p.index - 1] ?? foldersTitleRef.current;
    }
    target?.focus();
  }, [info, busy]);

  const onRemove = (e: MouseEvent<HTMLElement>, folder: string, index: number) =>
    void act({ kind: 'remove', origin: e.currentTarget, index }, () => coApi.workspaceTrust.removeFolder(folder));

  const trustedBy = new Set(info?.trustedBy ?? []);
  return (
    <Modal visible onClose={close} size="md" aria-labelledby={titleId} aria-describedby={descriptionId}>
      {/* tabIndex=-1:操作后原操作按钮不在了(经上级受信任,不能再单独不信任)时焦点的落点(VSCode 聚焦 header)。 */}
      <h2 ref={titleRef} id={titleId} tabIndex={-1} className="mb-1 flex items-center gap-1.5 text-sm font-medium text-fg outline-none">
        <span className="text-warning">
          <ShieldIcon size={14} />
        </span>
        {t('commands.workspaces.manage_trust.title')}
      </h2>
      {info === null ? null : (
        <>
          {info.persistBlocked ? (
            // 本次启动读盘失败的静态状态(不是操作结果):静态说明,不作 live region(与内容同次出现的 live region 也不播)。
            <p data-trust-not-saved="" className="mb-2 text-xs text-warning">
              {t('workspace_trust.not_saved')}
            </p>
          ) : null}
          <div id={descriptionId} className="mb-3 text-xs text-fg-muted">
            {info.root === null ? (
              <p>{t('workspace_trust.manage.no_folder')}</p>
            ) : (
              <>
                <p className="mb-1 font-medium text-fg" data-trust-header="">
                  {info.trusted ? t('workspace_trust.manage.trusted_header') : t('workspace_trust.manage.untrusted_header')}
                </p>
                <p className="mb-1">
                  {info.trusted
                    ? t('workspace_trust.manage.trusted_description')
                    : t('workspace_trust.manage.untrusted_description', { product: PRODUCT })}
                </p>
                <p className="mb-1 break-all font-mono text-fg">{info.root}</p>
                {info.trusted ? null : (
                  <>
                    <p className="mb-1">{t('workspace_trust.manage.untrusted_subtitle')}</p>
                    <ul className="list-disc pl-5">
                      {restrictedFeatures().map((f) => (
                        <li key={f}>{f}</li>
                      ))}
                    </ul>
                  </>
                )}
                {info.trusted && !info.canUntrust && info.trustedBy.length > 0 ? (
                  <p className="mt-1">{t('workspace_trust.manage.trusted_via')}</p>
                ) : null}
              </>
            )}
          </div>
          {info.root !== null && (!info.trusted || info.canUntrust) ? (
            <div ref={actionRowRef} className="mb-4 flex justify-start">
              {info.trusted ? (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-disabled={busy || undefined}
                  onClick={(e) => {
                    const folder = info.trustedBy[0]!;
                    void act({ kind: 'action', origin: e.currentTarget }, () => coApi.workspaceTrust.removeFolder(folder));
                  }}
                >
                  {t('workspace_trust.manage.dont_trust')}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  aria-disabled={busy || undefined}
                  onClick={(e) => {
                    const popoutName = popoutNameOf(e.currentTarget);
                    void act({ kind: 'action', origin: e.currentTarget }, () =>
                      popoutName === undefined
                        ? coApi.workspaceTrust.requestTrust()
                        : coApi.workspaceTrust.requestTrust({ popoutName }),
                    );
                  }}
                >
                  {t('workspace_trust.manage.trust')}
                </Button>
              )}
            </div>
          ) : null}
          {/* tabIndex=-1:删掉最后一个已信任文件夹后焦点的落点(程序化聚焦,不进 Tab 序)。 */}
          <h3 ref={foldersTitleRef} tabIndex={-1} className="mb-1 text-xs font-medium text-fg outline-none">
            {t('workspace_trust.manage.folders_title')}
          </h3>
          <p className="mb-2 text-xs text-fg-muted">
            {info.folders.length > 0
              ? t('workspace_trust.manage.folders_description')
              : t('workspace_trust.manage.folders_empty')}
          </p>
          {info.folders.length > 0 ? (
            <ul
              ref={foldersListRef}
              className="mb-3 max-h-60 overflow-auto rounded border border-line"
              aria-label={t('workspace_trust.manage.folders_title')}
            >
              {info.folders.map((folder, index) => (
                <li
                  key={folder}
                  data-trusted-folder={folder}
                  className="flex items-center gap-2 border-b border-line px-2 py-1 text-xs last:border-b-0"
                >
                  <span className={`min-w-0 flex-1 break-all font-mono ${trustedBy.has(folder) ? 'font-bold text-fg' : 'text-fg-muted'}`}>
                    {folder}
                  </span>
                  <IconButton
                    size="xs"
                    aria-disabled={busy || undefined}
                    title={t('workspace_trust.manage.remove')}
                    aria-label={t('common.label_detail', { label: t('workspace_trust.manage.remove'), detail: folder })}
                    onClick={(e) => onRemove(e, folder, index)}
                  >
                    ×
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      <div className="flex justify-end">
        <Button size="sm" variant="ghost" onClick={close} data-autofocus="">
          {t('workspace_trust.manage.close')}
        </Button>
      </div>
    </Modal>
  );
}
