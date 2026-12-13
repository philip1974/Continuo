// 「从 Git URL 安装」的完整流程(设置 → 插件、插件市场底部两处共用;此前市场段只要撞 EEXIST 就提示「重启后加载」,
// 没有插件页的「已安装 → 确认更新 → 覆盖」)。结果消息写进会话级 install-ops-store(切页再回来仍在)。
import { t } from '@/i18n';
import { getUserPluginManager } from './PluginManager';
import { installFromGitLocalized, repoNameFromGitUrl } from './install-from-git';
import { recordPendingInstall } from './pending-installs-store';
import { askUpdate, setInstallOpMsg, type InstallOpAssertion, type InstallOpMsg } from './install-ops-store';
import { isNewerVersion } from '@/marketplace/semver';

export interface GitUrlInstallTexts {
  /** 全新安装成功:参数 name / version。 */
  readonly successKey: string;
  /** 安装失败:参数 message(已本地化的原因)。 */
  readonly failureKey: string;
}

/** 安装 / 更新成功消息的「已安装」断言:带上此刻列表里的版本(覆盖更新热重载登记前仍是旧版本,见 InstallOpAssertion)。 */
export function installedAssertion(data: { readonly id: string; readonly version: string }): InstallOpAssertion {
  const from = getUserPluginManager()?.listAll().find((p) => p.id === data.id)?.manifest.version;
  return { kind: 'installed', id: data.id, version: data.version, ...(from !== undefined ? { from } : {}) };
}

/** 「已安装,重启后加载」(EEXIST:盘上已有、本窗列表没有)消息;id 未知(main 未带回 manifest)不带断言。 */
export function alreadyInstalledMsg(text: string, id: string | undefined): InstallOpMsg {
  return { text, isError: false, ...(id !== undefined ? { asserts: { kind: 'onDisk', id } } : {}) };
}

/** 在槽位 slot 上从 url 安装;返回是否安装 / 更新成功(成功时表单清空输入)。 */
export async function runGitUrlInstall(slot: string, url: string, texts: GitUrlInstallTexts): Promise<boolean> {
  setInstallOpMsg(slot, null);
  // i18n(复查 P1):installFromGit 各错误站点的 Error.message 是硬编码中文,经 installFromGitLocalized
  // 按稳定 code 经 catalog 翻译(reject 分支同样处理)。
  let r = await installFromGitLocalized(url);
  // 覆盖更新后是否会重新激活:watcher 热重载按启用意图(enabledIntent)重激活 —— 启用中、或失败但仍有启用意图的都会;
  // 禁用的更新后仍不运行 → 文案不说「已重新加载」。
  let reactivates = false;
  let expected: { readonly id: string; readonly name: string } | undefined;
  if (!r.ok && r.alreadyInstalled && r.existing) {
    // 已在盘上:main 带回仓库 manifest。该 id 已在本窗口列表(读 manager 最新列表)→ 对齐 VSCode「再次安装 = 覆盖 / 更新」:
    // 同版本提示已是最新;否则确认后覆盖安装(watcher 热重载,新增权限照常走授权确认)。不在列表(其它窗口装的)→ 下面的原提示。
    const existing = r.existing;
    expected = existing;
    // 确认框可能隔很久才回答(会话级待确认,切页再回来才弹),其间插件可能被市场卡片更新 / 卸载:确认那一刻按最新列表
    // 重新判断(对齐 VSCode ExtensionsWorkbenchService.installFromVSIX 执行时重取本地扩展),不按弹框时的快照覆盖。
    let confirmed: string | undefined; // 用户已确认覆盖的已安装版本
    for (;;) {
      const listed = getUserPluginManager()?.listAll().find((p) => p.id === existing.id);
      if (!listed) {
        // 确认后已被卸载 → 不再是覆盖,按全新安装(仍校验仓库还是这个插件)。
        if (confirmed !== undefined) r = await installFromGitLocalized(url, false, { expectedId: existing.id });
        break;
      }
      const installed = listed.manifest.version;
      if (installed === existing.version) {
        setInstallOpMsg(slot, {
          text: t('plugins_tab.install.up_to_date', { name: existing.name, version: existing.version }),
          isError: false,
          asserts: { kind: 'installed', id: existing.id, version: existing.version },
        });
        return false;
      }
      if (confirmed === installed) {
        // 文案按此刻(实际被覆盖的)插件的启用意图选。expectedId:clone 出的已不是这个插件(仓库 HEAD 换了)→ main 拒,不覆盖别的插件。
        reactivates = listed.enabledIntent === true;
        r = await installFromGitLocalized(url, true, { expectedId: existing.id });
        break;
      }
      // 确认后已被更新到比仓库更新的版本 → 不降级,明确提示(弹框时就已是更新版本、用户看着两个版本号确认的照常覆盖)。
      if (confirmed !== undefined && isNewerVersion(installed, existing.version)) {
        setInstallOpMsg(slot, {
          text: t('plugins_tab.install.newer_installed', { name: existing.name, installed, version: existing.version }),
          isError: false,
          asserts: { kind: 'installed', id: existing.id, version: installed },
        });
        return false;
      }
      if (!(await askUpdate(slot, { name: existing.name, installed, version: existing.version }))) return false;
      confirmed = installed;
    }
  }
  if (!r.ok) {
    setInstallOpMsg(
      slot,
      r.alreadyInstalled
        ? // 插件名取 main 带回的仓库 manifest(EEXIST details),缺省才退回 URL 的仓库名。
          alreadyInstalledMsg(
            t('marketplace.install_already_installed', { name: r.existing?.name ?? repoNameFromGitUrl(url) }),
            r.existing?.id,
          )
        : // 内部错误码不进用户文案(code 已随 data-code / 日志带走),只显示本地化原因;不把 ✘ 拼进 alert 文本。
          {
            text: t(texts.failureKey, {
              // PLUGIN_ID_MISMATCH 的通用文案说「与市场条目不一致」,这里是「仓库已不是确认时的插件」。
              message:
                r.code === 'PLUGIN_ID_MISMATCH' && expected
                  ? t('plugins_tab.install.id_mismatch', { name: expected.name })
                  : r.message,
            }),
            isError: true,
          },
    );
    return false;
  }
  // 已在列表(覆盖重装)→ watcher 热重载即生效、不记待重启;全新安装记待重启,adoptInstalled 热激活落地即摘除。
  // 文案按此区分(判定读 manager 最新列表,见 recordPendingInstall)。
  const alreadyListed = !recordPendingInstall(r.data);
  const key = !alreadyListed
    ? texts.successKey
    : reactivates
      ? 'plugins_tab.install.updated'
      : 'plugins_tab.install.updated_not_running';
  setInstallOpMsg(slot, {
    text: t(key, { name: r.data.name, version: r.data.version }),
    isError: false,
    pluginId: r.data.id,
    asserts: installedAssertion(r.data),
  });
  return true;
}
