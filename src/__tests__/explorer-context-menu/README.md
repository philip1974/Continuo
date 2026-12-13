# explorer-context-menu(资源管理器右键菜单 plugin 贡献点 V1)

行为契约:**plugin 通过 `registerExplorerContextMenuItem(spec)` 给资源管理器
右键菜单贡献额外项**。内置 4 项(新建文件 / 新建文件夹 / 重命名 / 删除)
不可被 plugin 覆盖,plugin 项追加显示。

> V1 范围(2026-05):
> - group 是字符串(不限 enum,plugin 可任意填),内置约定 4 类:
>   `new` / `edit` / `plugin`(默认) / `danger`
> - 同步 when(返 boolean),抛错视为 false + warn
> - 上下文 3 字段:`target` / `selectedPaths` / `rootPath`
> - icon: ReactNode(可选)
> - fn: void | Promise<void>(可同步可异步)
> - **不支持** plugin 覆盖内置项 / 子菜单 / 异步 when(API 形态预留兼容,
>   将来加新字段不破坏老 plugin)

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/registries/ExplorerContextMenuRegistry.ts` | Registry + filterVisible 纯函数 |
| `src/plugins/types.ts` | CoApp / CoPluginApp 加 `explorerContextMenu` 字段(透传,无 scoped 闭包) |
| `src/plugins/scoped-app.ts` | 透传(无权限层) |
| `src/plugins/Plugin.ts` | `protected registerExplorerContextMenuItem(spec): Disposable` proxy |
| `src/panels/Explorer/FolderTree.tsx` | 一次 `useRegistry(explorerContextMenu)`,把全量快照作 `pluginItems` 下传给根菜单与每个 FileRow(打磨 R10:避免 N+1 份订阅) |
| `src/panels/Explorer/ContextMenu.tsx` | 接收 `pluginItems` prop,**仅菜单打开时**按当前 ctx 做 `filterVisible` + 按 group 排序渲染(打磨 R13:未打开不评估 when) |

需 export 的形态:

```ts
export interface ExplorerContextMenuItemContext {
  readonly target: FileEntry | null;     // 右键的 entry,null=空白
  readonly selectedPaths: ReadonlySet<string>;
  readonly rootPath: string;
}

export interface ExplorerContextMenuItemSpec {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  /** 分组:'new' / 'edit' / 'plugin'(默认) / 'danger',或自定义 string. */
  readonly group?: string;
  /** 同步谓词,抛错视为 false. */
  readonly when?: (ctx: ExplorerContextMenuItemContext) => boolean;
  /** 升序,默认 100(同 EditorAction). */
  readonly priority?: number;
  readonly fn: (ctx: ExplorerContextMenuItemContext) => void | Promise<void>;
}

export class ExplorerContextMenuRegistry {
  register(spec): Disposable;
  getAll(): readonly ExplorerContextMenuItemSpec[];   // 按 priority 升序
  subscribe(listener): () => void;
}

export function filterVisible(
  items: readonly ExplorerContextMenuItemSpec[],
  ctx: ExplorerContextMenuItemContext,
): ExplorerContextMenuItemSpec[];
```

## 关键行为

### Registry

- `register(spec)` 同 id 后入赢 + warn(同 EditorActionRegistry 模式)
- `dispose()` 摘掉自己注册的(若仍是当前 spec 引用)
- `getAll()` 返按 priority 升序的副本
- `subscribe(listener)` 增删都 notify

### filterVisible

- 无 `when` → 始终可见
- `when(ctx)` 返 false → 隐藏
- `when(ctx)` 抛错 → 视为 false + console.warn(不让 plugin 异常拖崩 UI)
- **调用时机**(打磨 R13):`ContextMenu` 只在菜单 `open` 后才跑 `filterVisible`/
  `groupPluginItems`。虚拟列表里每个可见 FileRow 都挂一个菜单,常规滚动/hover/
  剪贴板变化触发的行重渲染不会评估 `when`,只有真正弹出时才按当前 ctx 计算。

### group 排序约定(渲染层)

内置 group 顺序:`new` → `edit` → `plugin` → `danger`。
不在内置 4 类的自定义 group → 紧跟 `plugin` 后,按字母序。
group 之间渲染分隔线(Radix Separator)。

### Plugin proxy

`Plugin.registerExplorerContextMenuItem(spec)` 同步返回 Disposable,
入 `disposables`,_deactivate 时 LIFO 清理。

### 内置 4 项不变

ContextMenu UI 里的内置 4 项(新建文件 / 新建文件夹 / 重命名 / 删除)
保留硬编码,**不通过 registry 注册**。Plugin 不能覆盖它们;只能追加。

## 不在本主题验证

- ContextMenu UI 渲染细节(Radix Menu / Portal / 分隔线 dom 结构)— 由
  现有 ContextMenu 自身的隐式 spec 持有(无对应 BDD topic);本 topic
  仅测 registry + filterVisible 纯函数 + Plugin proxy 集成
- Plugin 生命周期(registerExplorerContextMenuItem 拿到的 Disposable
  会被 _deactivate LIFO 清理)— 由 plugin-base topic 持有

## 内置项分组与顺序(`context-menu-items.spec.tsx`,第 190 轮)

照 VSCode `fileActions.contribution.ts`(`MenuId.ExplorerContext`)的组序 navigation ─ 4_search ─ 5_cutcopypaste ─ 6_copypath
─ 7_modification(插件项仍在其后,按上文 group 分隔):

| 右键处 | 菜单 |
|---|---|
| 文件夹 | 新建文件… / 新建文件夹… / 在 Finder 中显示 / 在集成终端中打开 ─ 在文件夹中查找… ─ 剪切 / 复制 / 粘贴 ─ 复制路径 / 复制相对路径 ─ 重命名… / 移到废纸篓 |
| 文件 | 在侧边打开 / 在 Finder 中显示 ─ [查找文件引用] ─ 剪切 / 复制 ─ 复制路径 / 复制相对路径 ─ 重命名… / 移到废纸篓 |
| 空白处(= 根) | 新建文件… / 新建文件夹… ─ 在文件夹中查找… ─ 粘贴 |

- 「粘贴」只在文件夹 / 空白处(VSCode `when: ExplorerFolderContext`),**常显**,资源管理器剪贴板为空时置灰(`aria-disabled`,
  选不中、键盘跳过;VSCode `precondition: FileCopiedContext`)。
- 「新建文件… / 新建文件夹… / 重命名…」带省略号(与命令标题一致,VSCode `NEW_FILE_LABEL` / `TRIGGER_RENAME_LABEL`)。
- 「在 Finder 中显示」「在集成终端中打开」多选时作用于全部选中项(右键项在选中集中时;VSCode `getMultiSelectedResources`),
  见 `explorer-open-in-terminal`。
- 多选「复制路径 / 复制相对路径」每行一个路径,Windows 用 `\r\n`、其它 `\n` 连接(VSCode `fileCommands` `resourcesToClipboard`;
  `49-polish-bugfixes/dest-picker-batch-unique.spec.ts`)。
- 刻意差异(既有):「在集成终端中打开」只在文件夹上出现(VSCode 文件也有,取所在目录);空白处不列「在 Finder 中显示」「在集成
  终端中打开」「复制路径」(VSCode 空白处按根文件夹);无 Open With / 比较 / 下载上传等功能。

## 菜单项外观(`context-menu-items.spec.tsx`)

- 菜单项 = Radix `ContextMenu.Item asChild` 包 design `MenuItem`(与 DropdownMenu 同一实现),全部 `.wm-menu-item`
- 键盘漫游 / Enter 选中 / 关闭焦点还原 / 越界定位仍由 Radix 负责(MenuItem 透传 Radix 注入的 ref 与事件)
- 菜单容器 `shadow-popover`(两主题各有取值,不用 Tailwind 默认 `shadow-xl`)
- 重命名项快捷键 `F2`、多选计数走 `MenuItem` `trailing`;「移到废纸篓」为 `danger` 变体
- 关闭焦点还原:普通项(剪切等)关闭后还原到打开前的焦点;「移到废纸篓」跳过还原(会打开自聚焦的删除确认框,
  Radix 的 setTimeout 还原会把焦点抢回遮罩后的树行),焦点由 `onTrash` 的实现方(FolderTree)负责

## 触摸 / 笔长按

长按行 = 右键该行:只出行菜单(不再同时出空白处菜单),作用集按行上 contextmenu 登记(多选后改选别处再长按原多选中的行 →
只作用于该行)。机制见 `src/__tests__/tab-context-menu/README.md`「触摸 / 笔长按」。
