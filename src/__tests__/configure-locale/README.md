# 配置显示语言(workbench.action.configureLocale)

行为契约:**命令面板「配置显示语言」弹出语言选择器,当前语言标「当前」并初始选中,选定后写设置 `general.language`(与设置页
「语言」同一路径,立即生效)。**

## VSCode 参考

- `src/vs/workbench/contrib/localization/common/localizationsActions.ts` ConfigureDisplayLanguageAction:id
  `workbench.action.configureLocale`,标题「Configure Display Language」(无类别、无默认键),Quick Pick 占位「Select Display Language」,
  选中 → `localeService.setLocale`。
- `src/vs/platform/languagePacks/common/languagePacks.ts` createQuickPickItem:标签为语言自称,当前语言的描述追加「 (Current)」。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/locale-picker/locale-commands.ts` | 命令 + `openLocalePicker`(与其它选择器互斥,选中当前语言) |
| `src/plugins/locale-picker/LocalePickerModal.tsx` | 选择器(共享 usePickerList;过滤匹配自称与代码) |
| `src/core-plugins/WindowPlugin.ts` / `src/shell/PickerModals.tsx` | 注册命令 / 挂载选择器(popout 子窗里打开画在子窗) |

## 关键行为

- 列表 = 设置页「语言」的选项(English / 中文(简体)/ 한국어,自称不随界面语言变化);当前语言行尾「当前」并初始选中。
- Enter / 单击:选了别的语言 → 写 `general.language`(LanguageFromSettings 推给 main 持久化、界面立即切换);选当前语言 → 只关闭。
  选的是默认语言(系统语言)→ 删掉覆盖并发本窗重置通知(store `updateValue`,同设置页改回默认;LanguageFromSettings 据此把默认语言推给 main)。
- 刻意差异:VSCode 装语言包后提示重启,还列可从市场安装的语言;Continuo 内置三种界面语言、即时切换。
- 三语:Configure Display Language / 配置显示语言 / 표시 언어 구성;占位 Select Display Language / 选择显示语言 / 표시 언어 선택。
