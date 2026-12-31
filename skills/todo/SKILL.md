---
name: codex-todo
description: 在 Codex 对话中维护本地 Todo 数据。适用于用户要求创建、查看、更新、完成或清理任务，以及多步骤开发工作。
---

# Codex Todo

使用本插件的 MCP 工具维护当前对话的本地 Todo 清单。清单只保存在当前机器，并按 Codex 线程隔离。

## 工具

- `todo_list`：读取当前 Todo 数据，返回有序任务、状态、优先级和统计信息。
- `todo_replace`：用一组有序任务整体替换当前清单。
- `todo_add`：向清单末尾添加一个任务。
- `todo_update`：按 `id` 更新标题、状态或优先级。
- `todo_delete`：按 `id` 删除一个任务。
- `todo_clear`：清空清单；`completedOnly: true` 时只清除已完成任务。

## 使用规则

1. 简单问答不要创建 Todo。
2. 对需要多个步骤的工作，先用 `todo_replace` 建立 3–7 个可验证的具体步骤。任务标题使用用户当前语言。
3. 开始一个步骤前，用 `todo_update` 将其状态设为 `in_progress`；完成后设为 `completed`。
4. 需要任务 ID 或当前状态时调用 `todo_list`。
5. 新增单个步骤用 `todo_add`，不要为了一个小变化重写整个列表。
6. 删除或清空任务前确认用户意图；清理已完成任务可使用 `todo_clear` 并传入 `completedOnly: true`。
7. 只有工具成功返回后才能声称 Todo 已更新。工具返回 `isError` 时，向用户说明错误，不要假装成功。
8. 当前 v0.1 的 Todo 绑定当前对话线程，不跨项目同步。
