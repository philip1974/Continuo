# leaf-name-guard(E274,E268 收口)

## 行为契约

单段 leaf 文件名校验收口到 `electron/shared/leaf-name.ts` 的 `leafNameRejectReason` / `isValidLeafName`,
作为 **plugin-fs 写路径 validateLeaf** 与 **Explorer drop/create/rename(isValidLeafName / main
assertValidBasename)** 的单一来源(消漂移)。

E268 初版只拒 空/`.`/`..`/分隔符/控制字符/超长;E274 补齐 plugin-fs validateLeaf 的最强规则集:
NTFS 8.3 短名(`~[0-9]`)、任意 `~`、`..` 子串、`:`(Windows ADS)、Windows 保留设备名(CON/NUL/...)、
尾随点/空格、非 NFC。策略(cross-platform-p0):POSIX 上虽合法的名也统一拒,保证工作区可移植。

非 NFC 拒绝保持 fail-closed(main 端 rename / create 收到 NFD 名 → `FS_BAD_NAME`)。Explorer 的用户输入 / 拖入目标名
由 renderer 先转 NFC 再提交(见 `filename-unicode-normalization` 写入侧一节),所以磁盘上 NFD 的原名照样能改名、
Finder 拖来的 NFD 名照样能写入;磁盘 NFD 原名 → 同形 NFC 名的改名按「改名到自身」放行(`isRenameOntoSelf`)。

边界审计第 100 轮:「任意 `~`」「`..` 子串」两条只留给 plugin-fs 写路径(`leafNameRejectReason(leaf, true)`,名字来自插件,纵深防御)。
Explorer / main fs(新建、改名、拖入、粘贴图片名)不再拒 —— 这两类名字在各平台都合法(`[...slug].tsx`、`a..b.txt`、`backup~`,
VSCode 都能建),不属于「可移植性」要挡的范围;NTFS 8.3 短名(`PROGRA~1`)、尾随点、整段 `.` / `..` 照旧拒。

### 规则

1. `isValidLeafName` 拒上述全部危险名;`leafNameRejectReason` 返回逐字与原 validateLeaf 一致的原因。
2. `path-resolve.helper.ts` 的 validateLeaf 委托共享 `leafNameRejectReason`(消漂移,接线守卫断言)。
