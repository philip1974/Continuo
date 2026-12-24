# explorer-transfer-integrity(Explorer 批量移动/复制/删除/改名的完整性)

独立审计对 Explorer 报告的缺陷的行为契约。

## 行为契约

1. **嵌套选择只处理最外层**(`nested-selection.spec.ts`):一批路径同时含父目录 A 与其后代 A/B 时,
   批量移动/复制漏斗 `transferEntriesInto` 与批量删除漏斗 `removeItems` 先用 `outermostPaths`
   剔除「祖先也在批次里」的后代项(重复路径只留首个),再逐项执行 —— 复制不重复复制子树、移动不拆散
   层级也不对已随祖先移走的子项报 FS_NOT_FOUND、删除不对已随祖先删除的子项报错。`removeItems` 回报实际删掉的路径 `removed`,
   onTrash 经 `trashItemsAndCleanup` 只对它做「路径已删除」清理(关 editor tab / 剪除展开集合 / prune 剪贴板) —— 祖先删失败时被折叠的后代同样未删,不得当成功清理。祖先判断用
   `isSameOrInsidePath`(分隔符无关 + 平台感知大小写)。root-drop 把全部拖动路径交给漏斗
   (同父跳过在漏斗内),先剔后代再跳过同父项,不在漏斗外预先剔掉 root 下的祖先。
2. **跨盘移动 rm 失败须报错**(`move-exdev-rm-fail.spec.ts`):`moveEntry` 的 EXDEV fallback 中
   cp 成功但 rm(src) 失败 → 抛 rm 的映射 errno,消息说明目标已复制但源未能完全删除;不宣告成功。
   `transferEntriesInto` 某项 `ok:false` 时仍刷新目标目录(move 另刷新该项源父目录),让已复制 /
   部分写入的内容可见;但失败项不触发 `onMoved`。
3. **硬链接不算「改名到自身」**(`rename-hardlink-eexist.spec.ts`,plugin-fs 兄弟入口见
   `49-polish-bugfixes/plugin-fs-rename-no-overwrite.spec.ts`):目标与源同 inode 时,仅当两名字只差
   大小写 / Unicode 规范化(`isCaseOrNormalizationOnlyRename`)、且不是源、目标两个拼写都原样列在父目录里(`isOtherNameOnDisk`:
   大小写敏感的卷上 `foo.txt` / `Foo.txt` 互为硬链接是两个名字)才放行,否则 FS_EEXIST。
4. **唯一目标名按平台大小写口径**(`dest-picker-case-insensitive.spec.ts`):`makeNamePicker` 按 NFC + 平台大小写口径
   (`sameNameKey`:macOS / Windows 折叠大小写;Linux 大小写敏感不折叠,同 `isCaseSensitiveFsRuntime`)比较已存在名与同批已分配名;
   返回的实际文件名保持原大小写。Linux 上只差大小写不算同名:移动不弹替换框、外部拖入不列为冲突。
5. **复制 / 跨盘移动保留符号链接**(`copy-preserves-symlinks.spec.ts`;e2e `copy-paste-folder-recursive.spec.ts`):
   `copyEntry`(粘贴 / 拖动复制 / 重做复制)复制链接本身,链接文本原样(相对链接仍是相对的,编辑副本经链接只改副本、
   不改原件;悬空链接 / 指向文件夹外的绝对链接原样;单独复制一个链接同样原样)。绝对目标落在被复制文件夹内的链接改指到
   副本内对应位置(VSCode `pfs.ts` `doCopySymlink`)。`moveEntry` 跨盘(EXDEV)回退走同一复制:移动后相对链接与内容仍可用、
   源内绝对链接改指到新位置 —— 与同盘 rename 结果一致(刻意不同于 VSCode 跨盘时的解引用复制)。防覆盖(FS_EEXIST)不变。文件夹里的链接(改指的、相对的，以及单独复制 / 跨盘移动的链接本身)都按源链接指向的东西显式建成目录 / 文件链接(Windows 上不传类型时按目标此刻是否存在判，副本里目标目录还没复制出来会建成打不开的文件链接);改指的链接在只读子文件夹里照样复制成功(此前整棵树复制完才建链接，副本目录已恢复成只读 → 复制失败、留下半截副本)。

6. **经符号链接复制 / 移动到自身拒绝**(`copy-into-self-via-symlink.spec.ts`):`copyEntry` / `moveEntry` 的源是文件夹时按真实路径
   判目标父目录是否在源内(`L -> A/sub`,把 A 粘贴 / 拖到 L)→ `FS_MOVE_INTO_SELF`,不写盘。此前只按路径字符串判,`fs.cp` 一路复制出
   `A/sub/A/sub/…` 直到路径超长。复制单个文件 / 链接本身、复制到链接指向的别处照常。两边真实路径精确比较、不折叠大小写:大小写敏感的卷上
   `Proj` 复制到 `proj/x/` 照常。

- 目标父目录尚不存在时(第 147 轮):按最近的存在祖先的真实路径 + 余下各段判「是否在源内」—— 此前父目录不存在就放行,目标经别名(符号链接 / 大小写变体)落在源内时 `fs.cp` 的字面比较拦不住,一路自我复制到路径超长、在源里留下垃圾树。

- 目标路径含 `..`(第 148 轮):不按字面折叠 —— `L/../new`(L 是指向源内的符号链接)系统按链接目标解析、落点在源内,字面折叠会判到源外并在源里留下空目录。逐段向上交给 realpath 解析。

- 目标路径的解析(第 149 轮重写):从根向下逐段走 —— 存在的段交给 realpath,不存在的段之后按字面追加,`..` 在不存在区弹出一段、退回存在区后取真实路径的父目录并恢复解析。上一轮「逐段向上找最近的存在祖先」在 `nope/../L/new`(不存在的段 + `..` 出现在符号链接之前)时不解析后面的链接,守卫放行。

- 递归复制用守卫算出的规范落点作实际目标(第 150 轮):守卫与实际落点不会分叉,也不再沿字面路径建中间目录(`A/nope/../../B/copy` 此前在源 A 里留下空目录 nope 并被复制进副本)。
- 覆盖式复制(图片另存为)的源须是普通文件(第 150 轮):打开后被换成 FIFO / 设备链接的源 → `FS_NOT_FILE`,不交给 copyFile。

- 第 151 轮补充:副本里改指的绝对链接仍按用户写的目标路径拼(不写成 realpath 形式);目标路径中途是悬空链接 / 链接环时不当成「还不存在的目录」,交给系统照常报错;覆盖式复制的 `FS_NOT_FILE` 不再被映射成 `FS_IO`。

- 副本里改指的绝对链接(第 151–152 轮):沿用调用方写的目标路径(父目录是符号链接时不换成真实路径);目标路径带 `..` 段时改用规范路径 —— 字面折叠 `L/../copy`(L 是符号链接)会得到 L 的同级,而系统把副本放在 L 目标的上级,链接悬空。仅裸 IPC 可达(界面给的路径不带 `..`)。
