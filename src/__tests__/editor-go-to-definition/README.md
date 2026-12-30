# TS / JS 转到定义(F12 / ⌘ 单击 / ⌘ 悬停),接真实 TypeScript 语言服务

VSCode 迁移用户在 TS / JS 文件里按 F12、⌘ 单击标识符,期望跳到定义;此前 Continuo 没有语言服务,只提示「未找到定义」。
本主题对齐 VSCode 内置 `typescript-language-features` 的转到定义:语言服务进程跑**内置** typescript 的 LanguageService
(不做 `typescript.tsdk` 版本选择),编辑器里未保存的内容同步给它。

## 适用范围

- 语言:`.ts` `.tsx` `.mts` `.cts` `.js` `.jsx` `.mjs` `.cjs`(含 `.d.ts`)、有磁盘路径的文件,且位于窗口打开的文件夹之内。
- 其它文件(Markdown 源码模式、JSON、无标题文件…)、Markdown 代码块:行为不变 —— F12 仍是「未找到 'x' 的定义」提示,⌘ 单击
  照旧(Markdown 源码模式 ⌘ 单击打开链接、终端 ⌘ 单击打开链接都不受影响)。

## 行为

1. **F12 / 右键「转到定义」/ 命令面板 `editor.action.revealDefinition`**:按光标处请求定义。
   - 一个结果:跳转。同文件 → 光标移到定义名开头;别的文件 → 在当前编辑器组打开(走 `openFileInEditor` / `openFileByPath`,
     已打开则切换)并定位。滚动不居中:定义已在视口内竖直不滚,在视口外滚到靠上(上方留 max(5 行, 视口 20%);VSCode
     `goToCommands` `_openReference` 的 `NearTopIfOutsideViewport`,新打开的视图量完首轮布局再判断);横向总滚到光标可见
     (VSCode `_revealRange` revealHorizontal —— 定义在可见行上但在屏幕左右之外也会横向滚过去)。跳转前记下来处,
     **⌃-(后退)回到跳转前的位置**。
   - **请求在途时编辑器状态变了 → 结果丢弃**(不跳转、不提示;VSCode `EditorStateCancellationTokenSource(Value | Position)`):
     移动光标 / 改选区、编辑(含光标不动的编辑)、按 Esc(VSCode `editor.cancelOperation`)、编辑器关掉(切标签 / 关闭)。
   - 多个结果(如声明合并的 interface):选择器列出每个定义(该行预览 + `文件名:行` + 相对目录),可过滤,Enter / 单击跳到所选。
     VSCode 默认 `editor.gotoLocation.multipleDefinitions: peek`(内联 peek 视图);本项目没有 peek,以选择器代替,不提供该设置。
     选择器与 Markdown 文件引用共用,选中项打开后居中(不改)。
   - 没有结果 / 不在标识符上 / 服务不可用:VSCode 文案「未找到 'x' 的定义」(不在单词上「未找到定义」)。
   - 右键菜单(TS / JS 文件):顶部「转到定义 F12」+ 分隔线(VSCode 编辑器右键菜单同);右键处不在选区内时光标先移到右键处。
2. **⌘ 单击(mac)/ Ctrl 单击(Windows / Linux)**:按下照常放置光标,松开且没拖动 → 按该处请求;有定义则同 1 跳转,没有则静默
   (VSCode `muteMessage`)。不在单词上不做事、不加光标;⌥ 单击加光标不变。请求在途时状态变了同 1 丢弃,基准是单击后的
   编辑器状态(VSCode 先 `setPosition` 再请求)。
3. **按住 ⌘ / Ctrl 悬停**:鼠标所在单词有定义 → 该标识符(语言服务给的区间)加下划线 + 手型指针;松开修饰键、移开、失焦、编辑、
   滚动(VSCode `clickLinkGesture` `onDidScrollChange`)→ 消失,之后鼠标再移动按当前位置重新判断。悬停请求与命令请求各占一槽,
   同槽新请求取消旧请求,迟到的结果丢弃。
4. **定义解析**(TypeScript LanguageService `getDefinitionAndBoundSpan`):同文件、跨文件 import、import 路径字符串(→ 目标文件开头)、
   默认导出、重导出(barrel → 原始声明)、类成员方法、node_modules 包的 `.d.ts`、内置 `lib.*.d.ts`。
5. **未保存内容**:编辑器里所有未保存的 TS / JS 标签随每个请求同步(按版本去重;服务重启 / 换工作区后自动补全文),定位按未保存的
   内容算(本文件与别的文件的修改都生效)。已保存的文件服务自己按磁盘内容读(mtime 变化即重读),不需要文件监听。
6. **项目**:文件就近的 `tsconfig.json` / `jsconfig.json`;该配置不含此文件 → 依次看其 project references、上一级配置;都没有 →
   推断项目(VSCode inferred project 默认选项:`module: preserve`、`moduleResolution: bundler`、`target: ES2022`、`jsx: react-jsx`、
   `allowJs`、`strict` …)。
7. **服务进程生命周期**:Electron `utilityProcess`,每个主窗一个(popout 子窗共用其主窗的),堆上限 3072 MB(VSCode
   `typescript.tsserver.maxTsServerMemory` 默认值)。打开第一个 TS / JS 文件时启动并预热(加载其项目);关窗 / 重载 → 结束;换工作区 →
   下个请求按新根重启。**崩溃** → 提示「JS/TS 语言服务已崩溃。」,下个请求自动重启并恢复未保存内容;5 分钟内崩溃 5 次 → 提示后
   不再重启(重载窗口 / 换文件夹后恢复)。单个请求 30 秒超时。
8. **安全**:服务进程只读工作区、工作区及其祖先目录的 `node_modules`、内置 typescript 的 lib 目录,其余路径一律当作不存在;
   不执行项目代码 —— `compilerOptions.plugins` 不加载(用 `ts.createLanguageService`,不存在插件加载路径;VSCode 对不受信任的
   工作区同样不加载),不做自动类型获取。IPC 走 safe-handle 管线(frame 信任 + zod 限幅),根取自发送窗口的工作区。

## 规范文件

- `tests/e2e/editor-go-to-definition.spec.ts`:真实应用里的 ⌘ 单击 / F12 / ⌘ 悬停,含大工程慢应答期间移动光标 / 键入后不跳转、
  视口内定义不滚 / 视口外靠上、可见行上屏幕右侧之外的定义横向滚到可见、悬停下划线滚动后消失。
- `go-to-definition.spec.ts`:1–5、7 的端到端行为 —— CodeMirror 视图 + 编辑器 store + 导航历史 + renderer 客户端 + main 的
  ts-language.service + 进程内消息循环 + 真实 TypeScript,在临时工程上跑(进程本身用同进程替身,崩溃由替身模拟)。
- 模块级 TDD:`electron/main/__tests__/ts-language-core.test.ts`(项目选择 / overlay / 只读范围 / 插件不加载)、
  `electron/main/__tests__/ts-language-service.test.ts`(懒启动 / 版本同步 / 取消 / 超时 / 崩溃上限 / 生命周期 / 消息循环)。
- 右键菜单项:`src/__tests__/edit-context-menu/`。

## 扩展点(本次未做)

⇧F12 引用、⌥F12 peek、F2 重命名、悬停提示、⇧⌘O 文件符号:在 `ts-server-protocol` 加请求类型、`ts-language-core` 调对应的
LanguageService 方法(`getReferencesAtPosition` / `getQuickInfoAtPosition` / `getNavigationTree` / `findRenameLocations`),
renderer 侧复用 `requestTsLanguage`(文档同步、槽位取消)与 `showLocations` / `goToLocation`(多位置选择器、带导航记录的跳转)。

## 补充(第 99 轮)

- ⌘ 悬停 / ⌘ 单击只认鼠标在文字上的位置:行尾右侧的空白、最后一行之下不触发(VSCode 要求鼠标目标是 CONTENT_TEXT;CodeMirror `posAtCoords` 会把这些位置夹到行尾,命中行末的单词)。Markdown 源码里 ⌘ 单击链接同此。`pos-on-text.spec.ts`。
- 语言服务读未打开 / 已保存的文件用 `ts.sys.readFile`(去 UTF-8 BOM、认 UTF-16 BOM);此前按 utf8 原样读,BOM 文件第 1 行列号偏一位。

- 被引用的文件 / 包后来才出现(装依赖、codegen、git pull;边界审计第 133 轮):跳转落空或落在 import 语句自身时,对请求文件重算一次模块解析再查(TS 只在文件版本变了才重算,纯浏览不编辑会一直跳不到)。
  - 触发条件(第 134 轮复审):结果落空或只落在请求文件内,且该文件有解析不到的模块引用(import / export-from / require / 动态 import)—— 能解析的引用(含 `import * as ns` 的使用处、import 关键字)不重建程序。
  - 判据改按**解析结果**(第 135 轮复审):无声明的资源以外,「解析得到但没有符号」的引用(无 export 的文件、无类型的 JS 包)不算解析不到;说明符取自程序已收集的引用表(不做词法扫描,正则 / 模板里的引用之后也认)。真解析不到的(没装的包、无声明的 css)重算后集合没变 → 2 秒内不再重算。点在未解析的相对说明符字符串上(TS 返回未核实的路径)也触发重算。
  - 环境声明的模块(`@types/node` 的 `node:fs`、`declare module '*.css'`)没有解析结果但有符号,不算解析不到(第 136 轮复审;否则 Node / Electron 代码里每隔 2 秒以上的文件内跳转都重建程序)。未覆盖:只有模块扩充 `declare module './late'` 引用的文件后来才出现。

- tsconfig 的 `extends` / `files` 指向非普通文件(FIFO / 设备文件,第 149 轮):语言服务当它读不到(此前同步读它:挂死或读到内存耗尽,该窗口的跳转定义此后不可用)。

- 行列换算只认 CR / LF(第 170 轮):TypeScript 把 U+2028 / U+2029 也当换行,编辑器不当;文件里有这两个字符(JS 字符串里合法)时其后所有行的请求位置与返回的定义位置都偏一行。语言服务一侧改为自己按 `\r\n` / `\r` / `\n` 算行起点。
- 已保存的非 UTF-8 文件(第 170 轮):磁盘编码不是 UTF-8(GBK / Shift JIS / UTF-16 …)的已打开文件,即使没有未保存修改也把编辑器里解码后的文本带给语言服务 —— 服务自己读盘只认 UTF-8,多字节字符读成替换字符后同一行其后的列全部错位(转到定义落空)。仍受单文档 / 文档数上限约束。
- 待定(未处理):未保存的 TS / JS 标签超过 128 个时按标签顺序截断,请求所在的文件可能不在同步之列(只读得出)。
- `location-out-of-range.spec.ts`(边界审计第 198 轮):转到定义 / 定义选择器 / 查找文件引用的位置超出目标文档(取位置之后文件变短)→ 夹到末行 / 行尾,
  不再打开后原地不动。

- 多定义选择框的预览行截到 200 码元时不切开代理对(行尾不显示 �)。(边界审计第 384 轮,`definition-preview-surrogate`)
