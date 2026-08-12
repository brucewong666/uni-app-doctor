# uni-app-doctor

`uni-app-doctor` 是一个零运行时依赖、只读的 uni-app 项目健康检查器。它同时识别 CLI 的 `src/` 布局与 HBuilderX 的根目录布局，输出可操作的 `error`、`warning` 和 `info` 诊断。

> English summary: A zero-runtime-dependency, read-only health checker for uni-app CLI and HBuilderX projects. It reports safe relative paths and never prints file contents or credential values.

## 为什么做这个工具

uni-app 的 CLI 与 HBuilderX 项目结构不同，一些配置问题只会在特定构建目标中暴露。这个 MVP 把常见的结构、依赖与路由检查放进一个可在本地或 CI 运行的命令，同时把“确定错误”和“可能合法但值得确认”的情况分开。

## 安装与运行

需要 Node.js 18 或更高版本。

```bash
npx uni-app-doctor .
npx uni-app-doctor . --json
npx uni-app-doctor . --strict
```

从源码运行：

```bash
npm test
node src/cli.js /path/to/project
```

`--strict` 会在存在 warning 时返回退出码 1。非严格模式只有 error 会返回退出码 1；参数错误或内部失败返回 2。

## 当前检查项

- 识别 CLI `src/`、HBuilderX 根目录和误扫 `src` 子目录的情况。
- Vue 3 依赖与 `manifest.json` 的 `vueVersion` 缺失或不匹配。
- 带显式发布后缀的 `@dcloudio/*` 依赖是否对齐。
- 使用 SCSS 但没有声明 `sass`/`node-sass`。
- CLI 项目的 `build:h5` 与 `build:app`/`build:app-plus` 脚本。
- `pages`、`subPackages`/`subpackages` 路由对应的 Vue 文件。
- `tabBar` 页面是否存在于已配置路由中。
- 开启下拉刷新但页面中未发现 `onPullDownRefresh` 生命周期处理。
- `.gitignore` 是否覆盖常见生成产物。

部分合法项目会通过 mixin、自动注入或自定义构建完成同样的工作，因此这类情况只标为 warning。工具不会修改项目。

## 安全与隐私

- 扫描只执行文件读取与目录枚举。
- 文本与 JSON 输出中的路径均相对于扫描目标。
- 不输出源码片段、配置文件内容、环境变量、令牌或凭证值。
- 不跟随目录符号链接，并跳过 `.git`、`.hbuilderx`、`node_modules`、`dist` 和 `unpackage`。

安全问题请参阅 [SECURITY.md](SECURITY.md)。参与开发请参阅 [CONTRIBUTING.md](CONTRIBUTING.md)。

## English

### Usage

Run `uni-app-doctor [path]`, optionally with `--json` for structured output or `--strict` to fail on warnings. Node.js 18+ is required and there are no runtime dependencies.

### Scope

The MVP checks project layout, Vue 3 manifest alignment, DCloud release suffixes, Sass setup, CLI build scripts, routes and tab bars, pull-down refresh handlers, and generated-artifact ignore rules. It is intentionally conservative: potentially valid custom setups are warnings, while broken JSON and configured routes with missing files are errors.

## License

MIT
