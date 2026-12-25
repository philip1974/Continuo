# 自动保存可配置(对照 VSCode `files.autoSave` / `files.autoSaveDelay`)

此前只有 Markdown 停手 2 秒自动保存(`autoSave.markdown.enabled` / `autoSave.delayMs`),代码文件无法开启自动保存。
对齐 VSCode(`src/vs/workbench/browser/parts/editor/editorAutoSave.ts`、`filesConfigurationService.ts`)加上全局自动保存设置,
**默认行为不变**:Markdown 仍停手 2 秒自动保存,代码默认不自动保存。

## 行为

### 1. 设置项(`auto-save-config.spec.ts`)

| id | 类型 | 默认 | 说明 |
|---|---|---|---|
| `files.autoSave` | select | `off` | `off` / `afterDelay` / `onFocusChange` / `onWindowChange`(VSCode 桌面版默认 off) |
| `files.autoSaveDelay` | number(ms) | 1000 | `afterDelay` 的延迟,夹取到 100–60000(VSCode 默认 1000,不设上限) |
| `autoSave.markdown.enabled` | boolean | true | **Markdown 的语言级覆盖**(相当于 VSCode `"[markdown]": { "files.autoSave": "afterDelay" }`):开 → Markdown 总在停手后自动保存,不看 `files.autoSave`;关 → Markdown 跟随 `files.autoSave` |
| `autoSave.delayMs` | number(ms) | 2000 | Markdown 覆盖的延迟(相当于 `"[markdown]": { "files.autoSaveDelay": 2000 }`),500–10000 |

沿用既有两个 Markdown 设置的 id(用户已保存的值不丢);设置页三语描述写明「Markdown 默认自动保存,不受上面的设置影响」。

每个文件的生效模式(`resolveAutoSave`):

- 无路径 / 无标题文件 → 不自动保存(VSCode:never auto save untitled)
- Markdown 且 Markdown 覆盖开启 → `afterDelay`(Markdown 延迟)
- 其它 → `files.autoSave`(`afterDelay` 用 `files.autoSaveDelay`)

### 2. 触发时机(`auto-save-triggers.spec.tsx`)

- `afterDelay`:内容停止变化 delay 后保存(既有 Markdown 行为推广到所有文件类型:代码、Markdown 编辑 / 源码模式、非 UTF-8 编码同一条保存路径)。
  **后台 tab 同样各自计时**(VSCode `editorAutoSave` 对每个变脏的工作副本单独排延迟保存,不论是否活动):从未激活的脏 tab
  (如复制带未保存修改的文件夹产生的副本)停止变化 delay 后保存;跳过无标题 / 已删除 / 删除确认中的;到点前被激活 → 交给活动 tab 的计时;
  关闭确认框开着时不保存(第 231 轮 B1)。**按文档计时**:同一文档在多个编辑器组打开时只排一个计时器——在任一组是活动 tab 由该组
  活动 tab 的计时负责,多组都为后台时只保存一次,任一含它的组开着关闭确认框时不保存(该组暂停 = 本组任何 tab 不自动保存)。
  后台 tab 保存失败后只在**它自己的内容再变化**时重新计时(别的 tab 编辑 / store 其它变化不触发重试);磁盘冲突 / 写保护失败不再自动
  重试,直到它变干净(显式保存 / 还原 / 重载)后再变脏(VSCode `textFileEditorModel.doSave` 在冲突 / 错误状态下忽略自动保存;
  第 232 轮 A1)。刻意差异:活动 tab 的计时仍按「出错后仍重试」(内容再变即重排,冲突 / 写保护也照常重试且只读盘比对不覆盖)
- **失败状态按 tab(文档)记录**,不随切 tab / 换计时器重置:活动 tab 自动保存失败后,只要内容自失败后未变,来回切 tab(afterDelay /
  onFocusChange / onWindowChange 同)不重试、不重新提示;内容再变 → 重新排队(仍失败不再提示);显式保存成功 / 还原 / 重载变干净后清除
  (外部状态恢复,如重新给写权限,按保存键即可)。VSCode `textFileEditorModel.doSave` 在冲突 / 错误状态下 AUTO / FOCUS_CHANGE /
  WINDOW_CHANGE 原因的保存直接返回(第 291 轮 B 组 2:此前每次激活新建计时器,失败去重从头开始且仍脏立即重排,切回就重试并重新弹提示)
- **排队中关掉自动保存**(`files.autoSave` → off、Markdown 覆盖关闭后跟随 off,含别的窗口改的)→ 取消排队的保存,不写盘、仍脏(VSCode
  计时器到点再查模式,off 不保存;第 231 轮 B2)。切走 tab / 关闭编辑器组仍立即保存被切走 tab 的待保存改动;改延迟或换成别的开启模式
  按下面「打开自动保存」立即保存
- `onFocusChange`:不按延迟保存;编辑器失焦(焦点移出该编辑器组面板:切到终端 / 资源管理器 / 别的编辑器组 / 命令面板)、切到同组另一个 tab、
  编辑器所在窗口失焦 → 保存(VSCode:活动编辑器切换 / 编辑器 onDidBlur / 窗口失焦 都触发 FOCUS_CHANGE 或 WINDOW_CHANGE)
- `onWindowChange`:只在编辑器所在窗口失焦时保存;切 tab / 焦点移到同窗的终端不保存
- 窗口失焦时保存该编辑器组里**全部**符合条件的脏 tab(VSCode saveAllDirtyAutoSaveables),不只活动 tab。同一文档在多个编辑器组
  打开时与后台计时同一口径:只保存一次(在任一组是活动 tab 由该组活动 tab 负责,否则由同一窗口里第一个含它的组负责),任一含它的组
  开着关闭确认框时不保存(第 233 轮 A1;下面「打开自动保存」同)
- popout 子窗里的编辑器:按它所在的子窗失焦判断(子窗 → 主窗也算该子窗失焦)
- 失焦保存前先把 Markdown 编辑视图尚未上抛的输入同步回写(否则最后 200ms 的输入不在保存内容里)
- **打开自动保存时立即保存已有的脏文件**(VSCode `editorAutoSave.onDidChangeAutoSaveConfiguration` → `saveAllDirtyAutoSaveables`):
  自动保存设置变化(命令 / 文件菜单切换、设置页修改,含别的窗口改的)后 `files.autoSave` 不是 `off` → 每个编辑器组立即保存组内全部
  生效模式不是 off 的脏 tab(活动 tab 与后台 tab),不等延迟 / 失焦;跳过无标题、已删除、删除确认中的;磁盘冲突 / 写保护照常不覆盖、
  只提示一次。切到 `off`、`files.autoSave` 仍为 `off` 时只改 Markdown 覆盖、窗口打开时已开启(挂载)都不触发;关闭确认框开着时不保存。
  同一文档在多个编辑器组打开时只保存一次
  多窗口各自保存自己的脏文件

### 3. 沿用既有规则(各触发方式一致)

无标题不自动保存;已删除(orphaned)暂停并提示一次;关闭脏 tab 确认框 / Explorer 删除确认期间暂停;磁盘被外部修改(冲突)不覆盖、
写保护不去写保护、不可编码字符等失败只在 ok→失败时提示一次(同一文件提示替换不叠加);tab 变干净(覆盖 / 还原 / 重载 / 放弃修改)
后去重重置,再失败会再提示(活动 tab 与窗口失焦批量保存的后台 tab 同;VSCode `setDirty(false)` 清除 inErrorMode / inConflictMode);预览 tab 自动保存后是否转常驻按既有保存逻辑。
不可编码字符(`FS_UNENCODABLE`)的提示同 ⌘S 写出尝试写入的编码名(失败结果的 `details.encoding`;计时保存与窗口失焦批量保存的后台 tab 同,第一百三十五轮)。
关窗时活动 tab 的待保存改动由关窗 flush 落盘(不计入「未保存」确认,同既有 Markdown);`countDirtyForClose` 按每个 tab 的生效模式判断。
**非活动的脏 tab 同样先自动保存**(onWindowChange 切走未保存、afterDelay 后台计时未到点等;VSCode `workingCopyBackupTracker`
`onBeforeShutdownWithModified` 关窗 / 退出前先以 AUTO 原因保存生效模式非 off 的脏文件,只对仍脏的弹框):生效模式非 off 的不计入确认,
关窗 flush 直接保存(`saveAutoSaveTabsForClose`),保存后仍脏的由最终脏检查中止关闭;无标题 / 不自动保存的 / 已删除 / 有写不进 Markdown 的
改动 / 有自动保存失败记录 / 删除确认中 / 所在组开着关闭确认框的照常计入确认(第 291 轮 B 组 3)。删除确认 / 组暂停开关时即时重新上报;
确认框里选了「不保存」的 tab 即使之后暂停解除也不在关窗时自动保存(第 292 轮 A1 复审;`saveAutoSaveTabsForClose(skip)` /
`flushPendingAutoSave(skip)`,`tests/e2e/files-auto-save.spec.ts`)。

### 4. 菜单与命令(`auto-save-menu.spec.ts`)

- 命令 `workbench.action.toggleAutoSave`(「文件:切换自动保存」/ File: Toggle Auto Save / 파일: 자동 저장 설정/해제):`files.autoSave` 为
  `afterDelay` / `onFocusChange` / `onWindowChange` → `off`,否则 → `afterDelay`(VSCode filesConfigurationService.toggleAutoSave);
  切回默认 `off` 时删掉覆盖(store `updateValue`,设置页不显示「已修改」)
- 文件菜单「全部保存」后分隔线 + 「自动保存」勾选项:勾选 = `files.autoSave` ≠ off(VSCode `toggled: config.files.autoSave != off`);
  点击执行上面的命令。勾选状态由 renderer 推给 main(`window:set-menu-checked`),设置变化(含别的窗口改的)后菜单随之重建
- Markdown 覆盖不影响勾选状态(VSCode 的语言级覆盖同样不影响该菜单项)

### 5. 多窗口

设置值经 localStorage 跨窗同步(既有 values-store),各窗口的编辑器即时按新模式工作,菜单勾选随之更新。

### 6. 关闭脏 tab 时直接保存(`auto-save-close-tab.spec.tsx`)

对照 VSCode `editorGroupView.doHandleCloseConfirmation`:

- 生效模式为 `onFocusChange` → 关闭(× / ⌘W / 中键 / 右键批量关闭)时**直接保存后关闭,不弹「是否保存」**(VSCode:对话框会抢走焦点,
  microsoft/vscode#108752)
- `onWindowChange` → 只在 Windows / Linux 直接保存(VSCode:原生对话框会让窗口失焦,#134250);**macOS 照常弹框**
- `afterDelay`(含 Markdown 语言级覆盖)/ `off` / 无标题 → 照常弹框
- 保存失败(无权限等)/ 磁盘已被外部修改 / 写保护 → **tab 不关**,改弹「是否保存」确认框(VSCode 自动保存失败后以
  `skipAutoSave` 重新确认);不覆盖外部修改、不去写保护。无权限等提示保存失败;**磁盘冲突不另弹提示**(同显式保存遇冲突走确认框、不 toast;
  确认框选「保存」→ 覆盖确认框。第五十一轮审计 A5:此前 toast 主进程的英文原文与完整路径)
- **保存期间又变脏 → 同样弹框**:保存写盘完成后先把编辑器里保存期间新打、尚未上抛的输入(Markdown 编辑模式的延迟回写)刷进 store
  再判定(VSCode 保存后再查 `editor.isDirty()`);确认框选「保存」、覆盖确认后保存、批量「全部保存」逐个保存同样如此 —— 仍脏的 tab
  不关、为它重新确认。第五十一轮审计 A1:此前按 store 的旧脏态判定直接关闭,保存期间打的字丢失。关窗「保存」同理:最终脏检查前先回写,
  仍脏 → 不关窗(`src/__tests__/dirty-close-confirm/dockshell-save-on-close.spec.tsx`)
- 全部保存(⌥⌘S)弹过一个确认框后,其余 tab 遇磁盘冲突只提示:提示按语言本地化并填保存键,不显示完整路径
- 已删除(orphaned)→ 不自动重建,弹框由用户决定(沿用本仓「已删除暂停自动保存」;VSCode 此处会按路径重建文件)
- 批量关闭:直接保存的 tab 不进合并确认框;合并框只列其余脏文件,选「不保存」只丢弃列出的文件,直接保存的照常保存;
  需要确认的只剩 1 个 → 只为它弹单文件框;某个直接保存失败 → 为它弹单文件框,取消则整批不关
- 关窗:沿用第 3 条(生效模式 ≠ off 的活动 tab 由关窗 flush 落盘,非活动的脏 tab 关窗前直接自动保存,都不计入「未保存」确认)

## 与 VSCode 的差异

- 语言级覆盖只做 Markdown 这一项(专用设置,不做通用 `[lang]` 语法)
- 不做 `files.autoSaveWorkspaceFilesOnly`、`files.autoSaveWhenNoErrors`
- 切到同组别的 tab 时(afterDelay / onFocusChange)立即保存被切走的 tab 的待保存改动(VSCode afterDelay 下切 tab 不保存、仍按延迟);
  onFocusChange / onWindowChange 下后台 tab 的改动在窗口失焦时保存,afterDelay 下后台 tab 各自按延迟保存

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/settings/core-setting-specs.ts` | `FILES_AUTO_SAVE` / `FILES_AUTO_SAVE_DELAY` 设置 spec |
| `src/panels/Editor/auto-save-config.ts` | `resolveAutoSave` / `useAutoSaveSettings` / `toggleAutoSave` / 命令 spec |
| `src/panels/Editor/auto-save.ts` | 调度器(`delayMs: null` = 只在 flush 时保存) |
| `src/panels/Editor/useAutoSave.ts` | 失焦 / 窗口失焦触发 |
| `src/panels/Editor/EditorPanel.tsx` | 按活动 tab 的生效模式驱动 useAutoSave,跟踪 popout 搬移后的所在窗口 |
| `src/shell/dock/dirty-close.ts` | 关窗计数按生效模式 |
| `electron/main/menu-checked.ts`、`electron/main/app-menu.ts` | 菜单勾选状态 |
| `src/shell/menu-commands.ts` | 推送勾选状态 |

## E2E

`tests/e2e/files-auto-save.spec.ts`:默认 md 自动 / ts 不自动;Markdown 覆盖关 + off → md 不写盘;afterDelay 下 ts 自动写盘;
onFocusChange 切 tab / 终端时保存;onFocusChange 下 ⌘W 关闭脏 tab 不弹框且已保存;onWindowChange 窗口失焦保存;
afterDelay 写保护失败后来回切 tab 不再提示;onWindowChange 切走的脏 tab 关主窗直接保存、不弹框;菜单 / 命令切换;打开自动保存(命令 / 设置页)立即保存已有脏文件,多窗口各自保存;afterDelay 排队中切换为 off → 不写盘仍脏。
`tests/e2e/copy-paste-unsaved.spec.ts`:afterDelay 下复制文件夹产生的后台脏副本到点后落盘、不再脏。

## 保存在途时 tab 不在了(`inflight-tab-gone.spec.tsx`,边界审计第 177 轮)

- 自动保存的读盘比对在途时 tab 被关闭(不保存)或另存为换到新路径 → `saveFile` 返回 `TAB_NOT_FOUND`:没有可保存的内容,不算自动保存失败,
  不提示、不留失败记录(此前弹「自动保存失败 a.ts：找不到标签页」;到点前就已关闭的早有同一口径)。活动 tab 的计时保存与后台 tab 的保存同口径。
- `inflight-tab-closed-blocked.spec.tsx`(第 178 轮):同一时间窗里读盘结果先被判成「磁盘已更改」/ 读错误(返回的不是 `TAB_NOT_FOUND`)→
  以 tab 此刻还在不在为准,已关闭同样不提示、不留记录;tab 仍在时的真失败照常提示 1 次。
- `saveas-onto-open-inflight.spec.tsx`(第 178 轮):脏 tab 的保存读盘在途时,别的 tab 另存为覆盖到它的路径(它随之变干净)→ 读到的是覆盖前的旧内容,
  不算「磁盘已更改」,不提示(此前对一个与磁盘一致的干净 tab 报自动保存失败)。
  只认基线确实被换过的:用户自己撤销回干净、而磁盘确实被外部改了的,照常报「磁盘已更改」(第 179 轮收紧)。
- `save-with-encoding-inflight-clean.spec.ts`(第 180 轮):显式选了编码的保存(通过编码保存)不走上述捷径 —— 否则返回成功却没写盘,所选编码被静默丢掉。
- `two-groups-single-write.spec.tsx`(第 181 轮):同一文档在两个组都是活动 tab(「向右拆分」的默认结果)时,两个组的 scheduler 各排一次保存 ——
  轮到执行时 tab 已不脏就不读盘、不写盘(`saveFile` 的 `onlyIfDirty`,只有自动保存传);此前写盘有耗时时每次编辑写两遍(内容相同)。
- `blur-skips-failed-background.spec.tsx`(第 183 轮):窗口失焦 /「打开自动保存」的批量保存跳过「上次自动保存失败、内容未变(或冲突 / 写保护)」的后台 tab,
  同后台计时与关窗自动保存的口径。此前每次失焦都重试;关窗确认框开着时失焦且失败原因恰好消失,选「不保存」的改动已被写进磁盘。
- `save-all-inflight-autosave-single-write.spec.tsx` / `close-tab-save-inflight-single-write.spec.tsx`(第 185 / 186 轮):全部保存(⌥⌘S)、关 tab / 关组确认框的「保存」
  轮到某个 tab 时它已不脏(自动保存写盘在途、这次排在它后面)→ 不再写一遍。显式 ⌘S、按编码保存、覆盖确认仍是「干净也写」。
