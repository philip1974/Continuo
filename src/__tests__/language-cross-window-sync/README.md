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

## 缺陷(第 339 轮 A1)

1. 08667284c 改成「只认本窗通知」后,本窗改语言时 user-settings.json 写盘失败:存储被 converge 回滚成旧语言(不发通知),
   而 setLocale 已推给 main → 界面 / main 是新语言、设置值是旧语言,长期不一致;随后在语言选择器里选设置页显示的旧语言,
   setValue 判定值相同直接返回,选择器关闭但界面不变。修:本窗通知带上这次写入的值与 `committed`(写进 user-settings
   后兑现),等写盘成功才推 main;写失败什么都不改(VSCode 写设置失败报错且不改任何东西)。
2. main 拒绝(settings.json 写盘失败)后的回滚把 main 真实语言写成显式覆盖;真实语言 = 系统语言时留下「等于默认」的覆盖
  (设置行「已修改」、`@modified` 列出)。修:回滚到系统语言时删除覆盖,回滚期间不触发推送。

## 缺陷(第 340 轮 A1,bcf22a813 复审)

1. 「恢复默认」删除在途(写盘慢)时再次重置(设置行再点 / 语言选择器选系统语言 → updateValue → reset):内存 key 已删,
   `removeEntry` 返回 null 被当成已提交,立即推系统语言;随后第一次删除写盘失败、存储回滚为旧语言,main 已是系统语言。
2. latest 守卫在写盘回复后才占位:连选 en、zh,en 写盘成功推 setLocale(en),zh 写盘回复未到时 setLocale(en) 被拒,en 仍是
   「最新请求」→ 回滚把 zh 改成 main 旧语言并写盘;随后 zh 提交推 zh 成功 → 存储 / 文件是旧语言、main / 界面是 zh。

根因:按「某一次写入的结果 + 该次的值」决定推什么,而同 key 的多次在途写入可以任意顺序成败。修法改为对齐最终状态(见不变式)。

## 不变式

- **I1(单向)**:只有本窗用户改动(`setValue` 实际改了记录 / `reset`)或挂载对齐才会推 main;跨窗设置同步、main 的 locale
  广播、本组件的回滚写回都不触发推送。
- **I2(推最终存储值)**:触发后先等本窗 user-settings 的**所有**在途写入回复(`whenSettingsWritesSettled`,此时内存 ==
  `user-settings.json`),再读存储里的语言(无覆盖 = 系统语言)推给 main;与 main 当前语言相同且没有在途推送时不推。
  因此写盘成功 / 失败 / 延迟 / 回复顺序、「值未变」「删除已删的 key」这类 no-op,结论都只取决于文件的最终内容。
- **I3(最新者执行)**:latest 守卫在用户改动发起时占位;写入落定后不再是最新改动的什么都不做 —— 推送和 main 拒绝后的回滚
  都只由最新改动执行,旧推送被拒不会盖掉用户之后的选择。在途推送存在时仍推(main 按调用顺序串行落盘,后推者胜)。
- **I4(拒绝回滚)**:最新推送被 main 拒绝 → 提示错误,把 main 真实语言写回存储(等于系统语言则删除覆盖);写回落定后再按
  I2 对齐一轮(写回也失败 → 存储仍是用户值 → 重推)。每次用户改动最多重试 2 轮。
- **结论**:在「每次失败都是一次性的(紧接其后的同类调用成功)」前提下,任意交错最终 存储 == 文件 == main 语言(无覆盖时
  main == 系统语言);持续故障时停在已提示错误的状态,下次改语言或重启时挂载对齐再推。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/settings/values-store.ts` | `setValue` 实际改了记录时发本窗设置通知 `onLocalSettingSet(id, value)`(跨窗同步 / 外部写不发);`reset` 总是发 `onLocalSettingReset(id)`;`whenSettingsWritesSettled()` |
| `src/plugins/storage/user-settings-record.ts` | `whenIdle()`:本窗在途写入全部回复、内存已收敛到权威记录时兑现 |
| `src/plugins/settings/LanguageFromSettings.tsx` | 按 I1–I4 对齐 main;挂载时对齐一次(存储有值且 ≠ main → 对齐;存储无值且 main ≠ 系统语言 → 仅启动记录不完整时写回存储,否则不动;两文件不一致由 main 建窗前对齐) |

## 关键行为

- 本窗用户改语言(设置页 / 语言选择器 / e2e `setSettingValue`)→ 推给 main;恢复默认 / 选回系统语言 → 推系统语言。
- 他窗:main 的 locale 广播与设置同步(改值 / 删覆盖)都不触发推送,任意到达顺序都收敛到发起窗口的选择。
- 外部改了 user-settings.json 的 `general.language`(下次修改前 main 重读):没有发起窗口,由 main 自己对齐 locale 并广播
  (`electron/main/ipc/i18n.ipc.ts` 订阅 `onUserSettingsReloadedFromDisk`;删掉 / 不合法 → 系统语言)。此前设置页显示新语言、界面停在
  旧语言直到重启(`external-language-change.spec.ts`)。
- 本窗改动写 user-settings 失败(回滚)→ 不推 main,界面 / 存储 / main 都保持旧语言;连续切换时推的是全部写入落定后的存储值。
- main 拒绝时回滚:写回 main 真实语言(等于系统语言则删除覆盖),回滚本身不触发新的用户改动;写回失败时重推。
- 刻意差异:界面切换等本窗 user-settings 写入全部回复后才发 setLocale(多一次 IPC 往返;连续快速切换时只推最后落定的值),
  换取写失败时不改任何东西;两个窗口同时改语言的跨窗竞争不在本契约内(VSCode 同为单一权威源最后写入者胜)。

## 缺陷(边界审计第 276 轮)

- `language-mount-stale-writeback.spec.tsx`:窗口 B 启动期间窗口 A「恢复默认」语言 —— B 的 getLocale 拿到落盘前的旧语言、删除覆盖的
  设置同步先于 B 挂载到达。B 的挂载对齐此前按「存储无值且 main ≠ 系统语言 → 写回存储」把旧语言写成显式覆盖,撤销了 A 的恢复默认。
  修:挂载补写只在启动记录不完整时做(首次从旧版本迁入 / 读盘失败 / 无 main);user-settings.json 本来就在时缺 key 即用户的选择,
  别的窗口不回写(VSCode)。
- 第 277 轮(上一条的回归):user-settings.json 本来就在、无语言覆盖,而 main 语言 ≠ 系统语言(settings.json 较旧:恢复默认后没来得及
  推 main 就退出 / 关着应用时手删覆盖)→ 由 main 建窗前对齐(`adoptNewerLocale` 返回系统语言,main 改用;`user-settings-main-store/
  user-settings-service.spec.ts`),不交给窗口挂载时推。
- `language-mount-stale-system-push-after-other-window-sets.spec.tsx`(第 279 轮):第 277 轮先改成挂载时按存储推系统语言,别的窗口
  恢复默认后又选了别的语言、本窗按过时快照启动时会把系统语言推上去、盖掉那次选择 → 挂载在存储无覆盖时不推(改由 main 建窗前对齐)。
