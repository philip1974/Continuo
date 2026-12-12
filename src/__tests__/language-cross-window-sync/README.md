# 多窗口下的界面语言同步(单向:发起窗口 → main)

行为契约:**界面语言只由发起改动的窗口推给 main。别的窗口收到 main 的 locale 广播、或经设置同步收到 `general.language`
的变化 / 删除时,不把自己(可能陈旧)的设置值反推给 main;无论两类广播以什么顺序到达,所有窗口最终都停在发起窗口选的语言,
`user-settings.json` 与 main `settings.json` 一致。**

## 参考

- VSCode:显示语言由单一权威源(`argv.json` 的 `locale`)决定,`localeService.setLocale` 只在发起操作的窗口执行,
  不存在窗口间互推旧值(`src/vs/workbench/services/localization/electron-sandbox/localeService.ts`)。

## 缺陷(第 338 轮 A1)

系统语言 ko,两窗都是 en。窗口 A「恢复默认」/ 语言选择器选回 ko:先发删除覆盖,再把 ko 推给 main。窗口 B 若先收到
main 的 locale=ko 广播、而存储里 `general.language` 仍是旧值 en,旧实现的「存储值 ≠ main locale 就推」effect 把 en 推回
main;随后删除覆盖到达,存储变空,effect 不再触发 → 两窗停在 en,user-settings 为空而 main 为 en(重启后还会被写回覆盖)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/settings/values-store.ts` | `setValue` 实际改了记录时发本窗设置通知 `onLocalSettingSet`(跨窗同步 / 外部写不发);`reset` 发 `onLocalSettingReset` |
| `src/plugins/settings/LanguageFromSettings.tsx` | 只在本窗通知时推 main;挂载时对齐一次(存储有值且 ≠ main → 推;存储无值且 main ≠ 系统语言 → 写回存储) |

## 关键行为

- 本窗用户改语言(设置页 / 语言选择器 / e2e `setSettingValue`)→ 推给 main;恢复默认 / 选回系统语言 → 推系统语言。
- 他窗:main 的 locale 广播与设置同步(改值 / 删覆盖)都不触发推送,任意到达顺序都收敛到发起窗口的选择。
- 挂载对齐、main 拒绝时回滚(写回 main 真实语言,不再触发推送)、快速切换只认最新请求,保持原样。
