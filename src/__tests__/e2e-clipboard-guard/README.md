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
| `electron/main/index.ts` | 应用就绪即安装;`before-quit` 的 awaited 退出清理里等还原完成 |

## 行为(`e2e-clipboard-guard.spec.ts`;e2e:`tests/e2e/e2e-clipboard-restore.spec.ts`)

1. 非 E2E(`CONTINUO_E2E` 不是 `'1'`):不安装,不读、不写剪贴板 —— 正常使用行为不变
2. E2E:应用就绪时快照剪贴板全部条目的全部类型(Electron `clipboard.read()`);退出时与快照比较(类型 + 内容字节)
   - 没变 → 什么都不写
   - 变了 → 一次写回快照的全部类型(多类型并存);平台私有类型写不回时退回只写标准类型(文本 / HTML / RTF / PNG / 书签);
     快照为空剪贴板 → 清空
3. 每个 e2e 实例各自快照 / 还原(Playwright `app.close()` 走 `app.quit()`,进 `before-quit` 退出清理);进程被强杀
   (teardown 超时)时无法还原
4. 守护 e2e:启动 → 读剪贴板 → 写入随机内容(主进程写 + 编辑器原生 ⌘C)→ 关闭 → 重新启动读回,与启动前一致
