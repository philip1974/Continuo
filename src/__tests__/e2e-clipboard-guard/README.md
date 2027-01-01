# e2e 不留下系统剪贴板改动

e2e 用例会经主进程 Electron `clipboard`、渲染进程 `navigator.clipboard`、编辑器原生 ⌘C / ⌘X 写**真实系统剪贴板**
(编辑器复制、终端粘贴清洗、复制路径、右键菜单「复制」等)。此前跑完 e2e,用户剪贴板里留的是测试数据。

## 为什么不是内存桩

原生 ⌘C / ⌘X / ⌘V(CodeMirror / ProseMirror / xterm 的 copy / paste 事件)由 Chromium 经浏览器进程 `ui::Clipboard`
直接读写系统剪贴板(macOS `NSPasteboard generalPasteboard`),Electron 没有把它换成内存实现的开关;只桩住主进程 `clipboard`
会让「原生复制 → 主进程读回」两边看到不同的剪贴板,测试失去意义。所以改为**快照 + 退出时还原**。

## 模块

| 文件 | 职责 |
|---|---|
| `electron/main/e2e-clipboard-guard.ts` | 仅 `CONTINUO_E2E=1`:启动时快照系统剪贴板,退出清理时若被改过就写回 |
| `electron/main/e2e-clipboard-mac.ts` | macOS:经 osascript(JXA)按 NSPasteboard 原样保存 / 比较 / 还原(每个条目、每个有数据的类型的字节);快照目录建在 userData 下(`mac-store-dir.spec.ts`:进程被强杀时随用例的 userData 删除,不在系统临时目录留下) |
| `electron/main/index.ts` | 应用就绪即安装(macOS 传入原样存取);`before-quit` 的 awaited 退出清理里等还原完成 |

## 行为(`e2e-clipboard-guard.spec.ts`;e2e:`tests/e2e/e2e-clipboard-restore.spec.ts`)

1. 非 E2E(`CONTINUO_E2E` 不是 `'1'`):不安装,不读、不写剪贴板 —— 正常使用行为不变
2. E2E:应用就绪时快照剪贴板全部条目的全部类型(Electron `clipboard.read()`);退出时与快照比较(类型 + 内容字节)
   - 没变 → 什么都不写
   - 变了 → 一次写回快照的全部类型(多类型并存);有平台原始格式(`electron application/osclipboard;format=…`)时不写派生的
     `text/uri-list`(macOS 由原始格式再派生一份文件 URL,两样都写,Finder 复制的文件引用读回成两条;第一百零一轮审计 A 组 2);
     写不回、或写回后读回与快照不同(按类型排序比较)时退回只写标准类型(文本 / HTML / RTF / 文件 URL / PNG / 书签);
     快照为空剪贴板 → 清空
   - **macOS 只用平台层原样存取**(第三百二十八轮审计):经 Electron 写回会改变条目 / 类型 —— 单张 PNG 变成两条两张图
     (Chromium 写 `image/png` 另起一个条目,原始 PNG 又被系统派生出 TIFF)、HTML 被 Chromium 加 `<meta charset>` 前缀导致比对
     必然不一致而退回标准类型、「文本 + HTML + RTF + 文件 URL + PNG」退回后图片丢失且拆成两条;而 `clipboard.read()` 只返回第一条,
     比对看不出条目数变化。安装时同步保存(测试可能立刻写剪贴板),退出时条目数 / 类型 / 字节有任何不同就原样写回;
     写后读回仍不同再写,至多 5 次(实测含文件 URL 的剪贴板写入后,另一进程读回偶发少一个文件 URL,直接用 AppKit 写也一样);
     还原脚本退出前在本进程读回一次(写完直接退出时偶发丢条目 / 类型);第 5 次写后也读回比对,仍不同就记下(第一百零四轮);
     保存失败(osascript 不可用)才退回上面的 Electron 路径
   - **不可还原的类型**(第一百零四轮):指向已删除文件的文件引用(`public.file-url` / `NSFilenamesPboardType`)写回后被系统
     丢掉 —— 此前 5 次比对都不同,只有文件引用的剪贴板最后为空。还原时跳过它们并记下;条目因此一个类型都不剩时留下引用路径的
     文本;比对以「去掉不可还原类型后要还原成的样子」为准。整体写不进时退回标准类型(文本 / RTF / HTML / PNG / TIFF / URL /
     文件 URL),不留空剪贴板
3. 每个 e2e 实例各自快照 / 还原(Playwright `app.close()` 走 `app.quit()`,进 `before-quit` 退出清理);进程被强杀
   (teardown 超时)时无法还原
4. 守护 e2e:启动 → 读剪贴板 → 写入随机内容(主进程写 + 编辑器原生 ⌘C)→ 关闭 → 重新启动读回,与启动前一致;
   macOS 另按常见组合(纯文本 / 富文本 / Finder 单文件 / 文件 URL / 两个文件 / PNG / TIFF / HTML + PNG / 文本 + 文件 + PNG /
   全部)用 AppKit 构造剪贴板,还原后在 NSPasteboard 层比较条目、类型与字节;另构造文件引用后删除被引用的文件(单文件 / 两个
   文件 / 文本 + 文件 + PNG),还原后文件引用被跳过、其余类型原样、只剩文件引用的条目留下路径文本;用例前后原样保存 / 还原开发者
   本人的剪贴板
