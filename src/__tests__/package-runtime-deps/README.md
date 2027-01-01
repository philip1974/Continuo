# package-runtime-deps

安装包只带主进程 / preload 运行时真正加载的生产依赖。

## 背景

electron-builder 把 `package.json` 的 `dependencies` 连同其传递依赖整份装进 `app.asar`,`devDependencies` 不装。
main / preload 构建(`externalizeDepsPlugin`)把 `dependencies` 留作运行时外部模块;renderer 则不论放在哪一组都由
Vite 打进 bundle。renderer 专用的包(React、CodeMirror、Milkdown、mermaid、xterm 等)放在 `dependencies` 里只会让
asar 多出一份永远不被加载的源码(0.2.16 asar 约 248MB,node_modules 约 1.7 万个文件)。electron-vite 文档同样建议
renderer 依赖装成 `devDependencies`。

## 行为

- `dependencies` 恰好等于 main / preload 构建产物在运行时 `import` / `require` 的外部包集合(Node 内置与 `electron` 除外)。
  - 多出的包 → 进 asar 却不被加载(包体积回退)。
  - 缺少的包 → 产物运行时要加载、安装包却没有(启动即 `Cannot find module`)。
- 新增依赖:主进程 / preload 运行时要用 → `dependencies`;只在 renderer、测试、构建脚本用 → `devDependencies`。
- 守卫读构建产物 `out/`:未构建时跳过;CI 的 secret-scan job 在 `pnpm build` 之后实跑。
- 运行时包内只打包运行用得到的文件(`electron-builder.yml` `files`):typescript 去掉编译器 CLI / 诊断本地化 / 类型声明
  (见 `editor-go-to-definition/`);zod 去掉 TS 源码 `src/`(仅自定义 exports 条件 `@zod/source` 指向)与 `*.d.ts` / `*.d.cts`。
