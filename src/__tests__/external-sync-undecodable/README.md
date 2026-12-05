# 外部改成解不了码的内容(GBK / 二进制)

第八十八轮审计 B 组:干净 tab 的文件被外部进程改成按当前编码解不了码的内容后,外部同步重读失败被静默跳过 —— tab 停在旧内容、
没有任何提示;之后编辑再保存,保存前的读盘比对失败,提示却是打开语境的「文件不是 UTF-8 编码,请选择编码后打开」。

## 行为(`undecodable-reload.spec.tsx`)

- 外部同步重读干净 tab 得到 `FS_UNKNOWN_ENCODING`(不是 UTF-8)/ `FS_DECODE_FAILED`(所选编码不可逆)→ 提示一次
  「“name” 在磁盘上被改成了无法按当前编码读取的内容,编辑器仍显示之前的内容」,附「通过编码重新打开」按钮(现有编码选择器的同一步);
  这是 warning,带按钮也按 12s 自动消失(第 303 轮,VSCode 只有带操作的 error 常驻),之后从状态栏编码项 / 命令面板「更改文件编码」
  的第一步同样可「通过编码重新打开」;`FS_NOT_UTF8`(二进制)→ 同样提示一次(二进制文案),不附编码按钮
- 第 262 轮 A1:`.code-search`(搜索编辑器)不支持编码(VSCode SearchEditorInput 同;`openReopenWithEncoding` 对它不执行)→ 只提示
  (可关闭),不附「通过编码重新打开」(e2e `external-change-notices.spec.ts`)
- 按文件合并(同 `external-sync-too-large` 的做法):同一文件同一失败码不重复提示;读成功即清除记录,之后再出现再提示;tab 内容不动
- 第八十九轮审计 A:失败码变了(先二进制、再 GBK)→ 按新情况再提示(同一合并键,替换旧提示,GBK 附编码按钮);tab 不再显示提示时的
  内容(通过编码重新打开 / 保存 / 外部重载换了内容或编码)或已关闭(之后重开)→ 清除记录,下一次改坏再提示;文件恢复可读(读成功)
  或记录被清除 → 关掉该提示(`notify.dismissKey`),不再留着「仍显示之前的内容」
- 其它读失败(无权限等)维持原样不提示
- 保存失败报这三个码时换保存语境文案「磁盘上的文件已被修改,无法再按当前编码读取,未覆盖磁盘上的版本」(en / zh / ko);打开 / 恢复语境
  文案不变
- 第 167 轮(37d0d4f7)起,编辑后 ⌘S 时保存前读盘比对读到这三个码 = 磁盘已不是 tab 加载 / 保存时的内容 → 不再报保存失败,改弹「文件已在
  磁盘上更改」确认(覆盖 / 比较 / 放弃,见 `49-polish-bugfixes` P2-BL;VSCode `fileService.validateWriteFile` 按 mtime / etag 判磁盘
  较新报 `FILE_MODIFIED_SINCE`,不解码磁盘内容);不写盘、不出现打开语境的「请选择编码后打开」(e2e `external-change-notices.spec.ts`)

## 与 VSCode 的差异

VSCode 已解析的模型外部变化时照常按当前编码重载(`textFileEditorModel.resolveFromFile`:`allowBinary = this.isResolved()`),可能显示
乱码但不会停在旧内容。本仓读取入口拒绝有损解码(防保存把替换字符写回、损坏原文件),所以无法重载,改为明确提示并给出「通过编码重新打开」。
tab 不另加「与磁盘不一致」标记(没有现成机制,只提示)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/useExternalFileSync.ts` | 重读失败码判定、按文件去重提示 |
| `src/plugins/editor-encoding/encoding-actions.ts` | `openReopenWithEncoding`:直接进入「通过编码重新打开」的编码选择 |
| `src/notifications/notify-open-failed.ts` | `saveFailureReason` 保存语境文案 |
