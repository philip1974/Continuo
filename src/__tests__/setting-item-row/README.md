# SettingItemRow(单个设置项的通用渲染器)

行为契约:**根据 spec.type 渲染对应控件:**
- **boolean → design `Switch`(role=switch,aria-checked;见 `design-system-switch`)**
- **select → SegmentedControl,options 来自 spec.enum**
- **number → Input type=number + 可选 unit chip**
- **text → Input type=text**

**改动写入 useSettingsValuesStore;`stored !== undefined` 时显示 reset 按钮(↺ icon),
点 reset → store.reset(spec.id) 删 override 回到 default。**

## 已修改指示与 number 步长(第 56 轮)

- 有 override 的行:左侧主色竖条(`border-accent`,VSCode `.setting-item-modified-indicator`;悬停提示「此设置已修改。」)+ sr-only
  「已修改」,开关 / 分段控件 / 输入框经 aria-describedby 读到(对应 VSCode 行 aria-label 的 "Modified.";不进可访问名,改值不改控件名);无 override 都不显示
- number 输入框未给 `step` → `step="any"`(VSCode settingsTree 非整数设置 `inputBox.step='any'`):↑ / ↓ 一次 ±1、小数合法。
  `editor.lineHeight` / `terminal.integrated.lineHeight` / `window.zoomLevel` 不再带 0.1 / 1 步长(此前行高 0 ↑ 得 0.1 → 8px 行高文字重叠)


## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/settings/SettingItemRow.tsx` | UI |
| `src/plugins/settings/values-store.ts` | values + setValue/updateValue/reset |

## 关键行为

### 显示

- title + id chip(<code> 元素)同行
- description 存在 → 第二行
- 类型对应控件渲染
- 显示值 = coerceSettingValue(spec, stored ?? default),与消费者同一规整:越界 number 显示 clamp 值、
  非法 select 显示 default(不显示原始脏值);user-settings.json 手改成字符串的布尔 / 数字按类型规整(VSCode
  `editorOptions.ts` `boolean()` / `clampedInt` / `EditorFloatOption.float`:`"false"` → false、其它值按真值;数字字符串
  parseFloat 后夹取,解析不出 → default)。非 React 读口径 `getStoredSettingValue` 同样规整(spec 已注册且有存值时),
  生效值与设置页显示一致(第 279 轮 B2,`settings-values/values-store.spec.ts`,e2e `setting-file-type-coerce.spec.ts`)

### boolean

- 切换 → setValue(id, !value)
- design `Switch`(`wm-switch`)role=switch,aria-checked / data-checked 反映当前 value,aria-label = 设置标题

### select

- 当前 value === 选项 id → 该选项 active
- 点选项 → setValue(id, optionId)

### 输入框防抖提交(number / text,第 90 轮)

- 对齐 VSCode `settingsEditor2.onDidChangeSetting`(number / string 走 `SETTING_UPDATE_SLOW_DEBOUNCE` 1000ms Delayer):
  合法草稿停止键入 `SETTING_INPUT_COMMIT_DELAY_MS`(1000ms)后提交,新键入重新计时;文本项同样防抖(不每键重排编辑器 / 终端)
- 越界 / 非数字草稿不提交,并取消此前待提交的合法前缀:键入 `1000` 途中的 `10` 不会存盘(刻意背离 VSCode:其校验失败只是
  不触发 onChange,已排队的前缀仍写入)
- 失焦 / Enter 立即提交合法草稿(输入法组字中的 Enter —— `isComposing` / `keyCode 229` —— 是确认候选词,不提交组字中途的文字);防抖期间卸载(关闭设置页 / 切换类别)或窗口关闭 / 退出应用(`pagehide`)也立即提交,不丢
- 正在编辑(聚焦)时别处同步来的值不覆盖输入框(VSCode `renderTree` 跳过聚焦中的控件),失焦后显示新值
- 防抖期间「已修改」竖条 / 重置按钮按待提交值显示(改回默认值即显示未修改);点重置时输入框先失焦提交,再重置

### number

- 键入中的文本放本地草稿:越界的中间值不钳制回写(否则无法键入目标值);合法值按上节防抖提交
- 对齐 VSCode:越界 / 清空 / 非数字的草稿**不保存、不静默改值**(失焦 / Enter 也不钳制),行内(描述下方)用
  `text-error` 显示允许范围(「值须在 10–24 之间」;只有下限 / 上限时「值须不小于 / 不大于 N」;无范围「值须为数字」),
  输入框 `aria-invalid="true"` + `aria-describedby` 指向提示;改成合法值后提示与 aria 属性一并清除,按防抖提交
- 失焦 / Enter 时合法草稿丢弃,回显规整后的值
- 校验错误播报(VSCode settingsTree `renderValidations`:用户输入时 `aria.status`,渲染初始值不播):键入导致出现新的错误
  (或错误文本变化)时经 `src/lib/announce.ts` polite 播报错误文本;挂载 / 初始值不播;同一错误继续键入不重播,改成合法后再
  出错重新播。只在草稿文本变化(用户输入)时播:失焦后保留的非法草稿在切换界面语言 / 插件改 min·max 时错误文本变化,不播。刻意差异:VSCode 每次输入都播且前缀「Validation Error.」,此处只播错误文本(提示本身已说明允许范围)

### 描述与控件关联(VSCode 行 aria-label `ariaLabelSections`:标题. 已修改. 描述)

- 描述行带 id(`setting-description-<id>`);开关 / 分段控件 / 数字框 / 文本框的 `aria-describedby` 依次引用「已修改」说明与描述
  (无则省略,都没有时不设属性)
- 数字框出错时错误提示排最前:错误 → 已修改 → 描述(VSCode 把校验错误设在输入框外层 aria-label 上,先于行描述读到)

- spec.unit 存在 → 右侧 chip

### text

- Input value = 草稿 ?? String(value)
- 防抖提交 setValue(id, raw 字符串),超过 `SI_TEXT_VALUE_MAX` 的部分截断

### reset

- store.values 没该 id → reset 按钮 invisible(布局占位但不响应)
- 有 → 可见,点击 store.reset(id),删 override
- 悬停提示「恢复默认(默认值)」:select 显示选项文案,数字 / 文本显示原始值;布尔与空文本不带括注,只写「恢复默认」
  (第 212 轮:此前布尔显示 `true` / `false` 字面量、空文本显示空括号;不新增「开 / 关」文案,开关本身即值)

### 改回默认值即重置

- 对齐 VSCode `settingsEditor2.updateChangedSetting`:在设置行里把值改回默认值(按写端同一 `coerceSettingValue`
  规整后 `=== spec.default`)→ 等同「恢复默认」:删除 override(localStorage 键一并删除、跨窗同步、本窗重置通知),
  已修改竖条 / 读屏「已修改」/ 重置按钮消失
- 收口在 `store.updateValue`(VSCode `configurationService.updateValue` 未指定目标同:等于默认值写 undefined),设置行、
  内置命令(缩放 / 终端字号 / 切换自动保存 / 切换自动换行 / 切换明暗主题 / 布局开关)、颜色主题 / 显示语言选择器、欢迎页
  「启动时显示」共用:往返切回默认后不留等于默认值的 override,设置页不显示「已修改」、`@modified` 不列出(第 337 轮)
- `store.setValue` 是原样写入(同步外部权威源 / 迁移 / e2e 钩子用),写默认值仍保存 override
