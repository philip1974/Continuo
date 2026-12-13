# 工作区会话写盘失败提示

工作区会话(explorer.json 的窗口段:工作区、展开的目录、打开的文件 / 编辑器组 …)由 `src/lib/persist/explorer-persist.ts`
防抖写盘。写盘失败(`{ok:false}` 或 IPC reject,如 userData 只读 / 磁盘满)时:

- 用户可见 `notify.error`「保存工作区状态失败」(三语 `errors.explorer.session_save_failed`),不再只有 `console.warn` ——
  否则重启后打开的标签静默丢失。
- 与 dock 布局写盘失败(`errors.dock.layout_save_failed`)同一限流机制(`src/lib/persist/save-failure-notify.ts`):
  同一类失败 5 秒内只提示一次,避免每次防抖写盘都弹;写盘恢复成功后重置,之后再失败立即提示。
- 关窗 / 退出的立即落盘走同一写链,失败同样提示。

e2e:`tests/e2e/session-save-failure-readonly.spec.ts`(userData 下的 explorer.json 只读时打开文件出现提示)。
