# file-name-invisible-chars(文件名里的双向控制 / 零宽字符可见化)

打开不可信项目时,文件名可以带 `U+202E`(RLO):`invoice‮txt.exe` 显示成 `invoiceexe.txt`;只差一个零宽字符的两个文件名看起来一样。
资源管理器行、编辑器 tab(及标题栏 / 状态栏 / 经 `editorTabTitle` 取名的确认框与提示)、Quick Open 等选择器(`highlightMatches`)、
搜索结果的文件行、确认框标题与资源管理器确认框的名字列表,把这些字符各显示成「�」(`src/lib/untrusted-text.tsx`
`revealInvisibleChars`,与授权弹窗的可见化同源)。

## 行为(`file-name-invisible-chars.spec.tsx`)

- 替换:控制字符(含换行 / Tab)、双向控制 U+202A–202E / U+2066–2069 / U+200E / 200F / U+061C、零宽 U+200B、U+2060–2064、BOM
- 不替换:正常文字(中文、韩文)、emoji ZWJ 组合、ZWNJ(波斯文 / 印地文)
- 等长替换:Quick Open 的匹配高亮下标照旧对得上;只改显示,实际路径、匹配与排序不变

## 关窗 / 退出确认框(`dirty-close-dialog.spec.ts`)

main 原生对话框列出未保存文件的名字(`dirtyIdFileName`)同样经 `revealInvisibleChars`(同工作区信任框):此前原样显示,`invoice‮fdp.js`
显示成 `invoicesj.pdf`,文件名里的换行让多文件列表看起来多出一个文件。

窗口原生标题(`formatWindowTitle`,主窗与 popout 子窗共用;显示在 Dock / 窗口菜单 / 任务切换器里)同样可见化:此前标题栏 DOM 已处理,
`document.title` 里的文件夹名仍原样带 RLO / 换行。

## 空格照原样显示(`file-name-whitespace.spec.tsx`、e2e `tests/e2e/file-name-whitespace.spec.ts`)

文件名 / 路径开头、结尾的空格与连续空格不再被 HTML 空白折叠吞掉(VSCode `iconlabel.css` `.label-name` / `.label-description`
`white-space: pre`):` lead.txt` 比 `lead.txt` 宽,`a  b.txt` 与 `a b.txt` 显示不同;超长照旧省略号截断。共用
`FILE_NAME_TEXT_CLASS`(`overflow-hidden text-ellipsis whitespace-pre`;`TruncateStart` 显示的路径用 `FILE_PATH_PRE_STYLE`)。
文本先经 `revealInvisibleChars`(换行已换成「�」,不会折行)。覆盖:资源管理器行与根名标题、编辑器 tab 标题与描述、mac 标题栏的文件名 /
文件夹名(分隔符不受影响)、Quick Open 文件行(名称 + 目录)/ 工作区符号行的路径 / 最近文件夹、搜索结果文件行(名称 + 目录)、
「打开最近的文件」、欢迎页与空资源管理器的最近文件夹、资源管理器「最近打开」菜单、资源管理器确认框的名字列表、调试面板的源位置、
关闭未保存文件确认框的文件名列表、状态栏的文件夹名与当前文件名、资源管理器新建输入框旁的父目录、保存冲突对比的两侧标题、
转到定义 / 查找文件引用结果行的「文件名:行号」与目录(各自的 spec 断言类名)。
不处理:窗口切换列表(显示的是窗口标题)、原生菜单 / 原生对话框 / document.title(由系统绘制)。

## 与 VSCode 的差异

刻意增强:VSCode 的资源管理器 / tab / Quick Open 原样显示文件名(不处理双向控制字符)。
- 文件名里的 LRM / RLM / ALM 同样替换(编辑器 Markdown / 纯文本正文里则保留、只加框):文件名是标识符,只差一个方向标记的两个名字
  要显示得不同,且方向标记能挪动扩展名前后标点 / 数字的显示位置;文件名里正常使用方向标记的情况少见

- 行 / 段分隔符(第 172 轮):U+2028 / U+2029 属 Zl / Zp、不在 `\p{Cc}` 里,之前漏掉;现在同样换成「�」。
