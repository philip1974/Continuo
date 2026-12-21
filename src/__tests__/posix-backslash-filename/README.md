# posix-backslash-filename(macOS / Linux 上文件名含 `\`)

行为契约:macOS / Linux 上 `\` 是合法文件名字符(`a\b.txt` 是一个文件)。编辑器 tab、窗口标题、状态栏、资源管理器的名字
与父目录计算**只按 `/` 切分**;只有 Windows 运行时(`navigator.platform` 以 Win 开头,renderer 平台工具 `isWindowsRuntime`)
或路径本身是 Windows 形态(盘符 `C:` / UNC `\\`)时 `\` 才算分隔符。

对齐 VSCode:`vs/base/common/path` 按运行平台选 posix / win32 实现,posix 的 basename / dirname 只认 `/`。

## 模块

| 文件 | 职责 |
|---|---|
| `src/lib/path-cross.ts` | `backslashIsSeparator` / `lastSeparatorIndex` / `splitPathSegments`(单一来源);`basename` / `dirname` / `joinPath` 用它 |
| `src/lib/path-label.ts` `basenameForChrome` | tab / 标题 / 状态栏展示名 |
| `src/panels/Explorer/path-utils.ts` `basenamePreserveTrailing` | 资源管理器确认框 / toast 里的名字 |
| `src/panels/Editor/tab-label-description.ts` | 同名 tab 的父目录后缀 |
| `src/panels/Explorer/tree-config.ts` `isHiddenWithinRoot`、FolderTree 自动定位排除目录 | 相对路径切段 |
| `CodeEditor.languageDescriptionFor`、`link-resolve` 当前文件目录 | 同类切分 |

## 关键行为

- macOS:`/w/a\b.txt` 的名字是 `a\b.txt`,父目录是 `/w`;在 `/w/x\y` 下新建 `f` → `/w/x\y/f`。
- `/w/x\.y`(名字是 `x\.y`,不以 `.` 开头)不算隐藏项。
- 路径归属(`isSameOrInsidePath` / `stripRootPrefix` / 批量归属索引 `someContainmentCandidate`)同样只按 `/`:`/w/proj\notes.txt` 不在 `/w/proj` 内(删除 proj 不会连带关掉它的 tab、复制相对路径不出错)。
- 相对路径(`stripRootPrefix`)只剥 `/`:`/w/\x.txt` → `\x.txt`(复制相对路径、git 装饰、搜索结果的键不会落到 `x.txt` 上)。
- 在文件中查找：已打开编辑器结果的 relPath 保留 `\`(`a\b.txt`),与 main 磁盘结果同键，同一文件不重复出现。
- 外部改名 / 移动目录:main 广播的名字(`x\y`)与打开的 tab / Markdown 图片的相对路径首段按同一口径切分，子树内照样重读(`editor-hooks-react/use-external-file-sync.spec.tsx`)。
- Windows 运行时 / Windows 形态路径:`C:\w\a.txt` 的名字仍是 `a.txt`(行为不变)。
- 以 `\` 结尾的目录名(`/u/proj\`)不被当尾分隔符削掉：打开它不会变成打开 `/u/proj`;「最近打开」里它与 `/u/proj` 是两项，删一个不连带删另一个(`recent-roots-cross-window/main-touch.spec.ts`)。
- Markdown 相对链接 / 预览图片 / 路径补全(`resolveLink`):文档目录或链接里的 `\` 是名字的一部分(`/w/x\y/cur.md` 里的 `other.md` → `/w/x\y/other.md`);当前文档是 Windows 形态时照旧当分隔符。
