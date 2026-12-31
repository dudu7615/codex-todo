# Codex Todo

一个纯本地的 Codex Todo 插件，提供一组 MCP 数据工具和可独立打开的 Todo 面板。任务按当前 Codex 对话线程隔离，数据只保存在本机。

- 插件名：`codex-todo`
- MCP Server：`todo`
- 当前版本：`0.1.0`
- 许可证：MIT

## 功能

- 支持 `pending`、`in_progress`、`completed` 三种状态
- 支持 `low`、`medium`、`high` 三种优先级
- 支持整体替换、单条新增、标题/状态/优先级更新、删除和清理已完成任务
- 本地 JSON 原子写入，文件权限设置为 `0600`
- 按 Codex 对话线程隔离，多个对话互不影响
- 支持通过 `CODEX_TODO_HOME` 自定义数据目录
- 不需要第三方账号，不访问网络

## 工具

| 工具 | 类型 | 说明 |
| --- | --- | --- |
| `todo_list` | 数据工具 | 读取当前 Todo 清单、状态、优先级和统计信息 |
| `todo_replace` | 数据工具 | 用一组有序任务整体替换当前清单 |
| `todo_add` | 数据工具 | 在清单末尾添加一个任务 |
| `todo_update` | 数据工具 | 按任务 ID 更新标题、状态或优先级 |
| `todo_delete` | 数据工具 | 按任务 ID 删除任务 |
| `todo_clear` | 数据工具 | 清空清单；设置 `completedOnly: true` 时只清理已完成任务 |
| `todo_panel` | App-only UI 入口 | 由用户从当前对话的侧边栏打开，不由模型调用 |

`todo_list` 和所有修改工具只操作数据，不会在聊天消息中渲染 UI。

## 环境要求

- Node.js `>= 24`
- pnpm `12.21.0`
- 支持 MCP Apps `openai/ui` entrypoints 的 Codex Desktop，用于打开 Todo 面板

## 本地开发

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm check
```

`pnpm check` 会依次执行 lint、类型检查、测试和构建。

## 构建

```bash
pnpm build
```

构建会先清空项目内的 `dist/`，再生成：

1. `dist/codex-todo/dist/server.mjs`
2. `dist/codex-todo/dist/todo-widget.html`
3. `dist/codex-todo/` 下的插件清单、图标、Skill、README 和 LICENSE
4. `dist/codex-todo-preview.html`

所有产物都位于项目内，单个插件不会额外生成 marketplace 目录。

## 自动发布

合并或直接推送到 `main` 会自动触发 `.github/workflows/release.yml`：

1. 读取 `package.json` 的 `version`
2. 执行 `pnpm check`
3. 打包插件目录和预览页，并生成 `SHA256SUMS.txt`
4. 只有 `main` 上且该版本尚未完整发布时，才创建 GitHub Release 和对应的 `vX.Y.Z` 标签
5. 同一版本再次推送到 `main` 时只保留 CI 产物，不重复发布
6. 版本号带 `-` 后缀时自动标记为预发布

要发布新版本，更新 `package.json` 和 `.codex-plugin/plugin.json` 的版本后合并或推送到 `main` 即可，不需要手动推送 tag；构建步骤会校验两个文件的版本一致。

也可以通过 `workflow_dispatch` 手动验证打包流程：`main` 上的手动运行在版本未发布时会发布，其他分支只打包不发布。

发布附件：

- `codex-todo-<version>.zip`：解压后得到 `codex-todo/` 插件目录
- `codex-todo-<version>-preview.html`：独立预览页
- `SHA256SUMS.txt`：附件校验和

## 本地安装

Codex 的 `codex plugin add` 需要 marketplace 索引，但个人插件只需复用 `~/.agents/plugins/marketplace.json` 这一份个人索引，不需要在项目里再附带一个 marketplace。

构建后，把插件复制到个人插件目录：

```bash
mkdir -p ~/.codex/plugins
rm -rf ~/.codex/plugins/codex-todo
cp -R dist/codex-todo ~/.codex/plugins/codex-todo
```

在 `~/.agents/plugins/marketplace.json` 的 `plugins[]` 中加入下面条目（保留已有插件）：

```json
{
  "name": "codex-todo",
  "source": {
    "source": "local",
    "path": "./.codex/plugins/codex-todo"
  },
  "policy": {
    "installation": "AVAILABLE",
    "authentication": "ON_INSTALL"
  },
  "category": "Productivity"
}
```

如果个人 marketplace 的 `name` 是 `personal`，执行：

```bash
codex plugin add codex-todo@personal
```

安装或更新后重启 Codex Desktop。

## 打开 Todo 面板

1. 新开或打开一个已有对话。
2. 从当前对话的侧面栏/面板入口打开 **Todo 面板**。
3. 面板会在侧边栏中保持打开，并按约 5 秒的间隔刷新任务数据。

## 数据位置

数据目录按以下优先级解析：

1. `CODEX_TODO_HOME`
2. `$CODEX_HOME/todo`
3. `~/.codex/todo`

存储文件名优先使用 Codex MCP 请求中的 `_meta.threadId`；如果未提供，则依次回退到 `CODEX_THREAD_ID`、`CODEX_SESSION_ID` 和 `global`。

示例：

```text
~/.codex/todo/<thread-id>.json
```

## 项目结构

```text
codex-todo/
├── .codex-plugin/plugin.json
├── .github/workflows/release.yml
├── .mcp.json
├── .nvmrc
├── .oxlintrc.json
├── assets/todo.svg
├── contracts/
├── plans/
├── scripts/build.mjs
├── skills/todo/SKILL.md
├── src/
│   ├── config.ts
│   ├── errors.ts
│   ├── main.ts
│   ├── models.ts
│   ├── server.ts
│   └── store.ts
├── tests/
├── web/
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
├── tsconfig.json
└── tsconfig.ui.json
```

## 已知限制

- Todo 面板使用当前对话的侧边栏入口，不提供全局主导航入口
- 面板采用约 5 秒的本地轮询刷新，不是实时推送
- Todo 按对话线程隔离，暂不跨项目共享
- 暂不支持云同步、提醒通知和多人协作

## 许可证

本项目采用 MIT License，详见 [LICENSE](LICENSE)。
