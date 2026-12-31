import { z } from "zod";

import {
  TaskPrioritySchema,
  TodoAddInputSchema,
  TodoClearInputSchema,
  TodoDeleteInputSchema,
  TodoToolErrorSchema,
  TodoToolOutputSchema,
  TodoUpdateInputSchema,
  type TaskPriority,
  type TaskStatus,
  type TodoErrorCode,
  type TodoTask,
  type TodoToolOutput,
} from "../contracts/todo";
import { APP_VERSION } from "../contracts/version";

const RpcErrorSchema = z
  .object({
    code: z.number().int(),
    message: z.string(),
    data: z.unknown().optional(),
  })
  .passthrough();

const RpcResponseSchema = z
  .object({
    jsonrpc: z.literal("2.0"),
    id: z.union([z.string(), z.number().int()]),
    result: z.unknown().optional(),
    error: RpcErrorSchema.optional(),
  })
  .passthrough();

const RpcNotificationSchema = z
  .object({
    jsonrpc: z.literal("2.0"),
    method: z.string(),
    params: z.unknown().optional(),
  })
  .passthrough();

const IncomingRpcSchema = z.union([RpcResponseSchema, RpcNotificationSchema]);

const HostContextSchema = z
  .object({
    theme: z.enum(["light", "dark"]).optional(),
    styles: z
      .object({
        variables: z.record(z.string(), z.union([z.string(), z.null()])).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const InitializeResultSchema = z
  .object({
    hostContext: HostContextSchema.optional(),
  })
  .passthrough();

const ToolTextContentSchema = z
  .object({
    type: z.literal("text"),
    text: z.string(),
  })
  .passthrough();

const ToolCallResultSchema = z
  .object({
    content: z.array(ToolTextContentSchema).optional(),
    structuredContent: z.unknown().optional(),
    isError: z.boolean().optional(),
  })
  .passthrough();

const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: "待处理",
  in_progress: "进行中",
  completed: "已完成",
};

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: "低优先级",
  medium: "中优先级",
  high: "高优先级",
};

const RPC_TIMEOUT_MS = 15_000;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timeoutId: number;
}

class TodoToolCallError extends Error {
  readonly code: TodoErrorCode;

  constructor(code: TodoErrorCode, message: string) {
    super(message);
    this.name = "TodoToolCallError";
    this.code = code;
  }
}

function requireButton(id: string): HTMLButtonElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`Missing button element: ${id}`);
  }
  return element;
}

function requireInput(id: string): HTMLInputElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLInputElement)) {
    throw new Error(`Missing input element: ${id}`);
  }
  return element;
}

function requireSelect(id: string): HTMLSelectElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLSelectElement)) {
    throw new Error(`Missing select element: ${id}`);
  }
  return element;
}

function requireForm(id: string): HTMLFormElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLFormElement)) {
    throw new Error(`Missing form element: ${id}`);
  }
  return element;
}

function requireDiv(id: string): HTMLDivElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLDivElement)) {
    throw new Error(`Missing div element: ${id}`);
  }
  return element;
}

function requireSpan(id: string): HTMLSpanElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLSpanElement)) {
    throw new Error(`Missing span element: ${id}`);
  }
  return element;
}

function requireList(id: string): HTMLUListElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLUListElement)) {
    throw new Error(`Missing list element: ${id}`);
  }
  return element;
}

function requireMain(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLElement)) {
    throw new Error(`Missing main element: ${id}`);
  }
  return element;
}

const todoCard = requireMain("todo-card");
const progressTrack = requireDiv("progress-track");
const progressFill = requireDiv("progress-fill");
const progressCount = requireSpan("progress-count");
const addForm = requireForm("add-form");
const titleInput = requireInput("new-task-title");
const prioritySelect = requireSelect("new-task-priority");
const addButton = requireButton("add-button");
const taskSummary = requireSpan("task-summary");
const clearCompletedButton = requireButton("clear-completed");
const emptyState = requireDiv("empty-state");
const taskList = requireList("task-list");
const statusLine = requireSpan("status-line");
const previewBadge = requireSpan("preview-badge");

let latestOutput: TodoToolOutput | undefined;
let previewMode = false;
let busy = false;
let refreshing = false;
let stateVersion = 0;
let rpcId = 0;
const pendingRequests = new Map<string, PendingRequest>();

function setStatus(message: string): void {
  statusLine.textContent = message;
}

function applyHostContext(hostContext: unknown): void {
  const parsed = HostContextSchema.safeParse(hostContext);
  if (!parsed.success) {
    return;
  }

  if (parsed.data.theme) {
    document.documentElement.dataset.theme = parsed.data.theme;
  }

  const variables = parsed.data.styles?.variables;
  if (!variables) {
    return;
  }

  for (const [name, value] of Object.entries(variables)) {
    if (name.startsWith("--") && typeof value === "string") {
      document.documentElement.style.setProperty(name, value);
    }
  }
}

function rpcNotify(method: string, params: unknown): void {
  window.parent.postMessage({ jsonrpc: "2.0", method, params }, "*");
}

function rpcRequest(method: string, params: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (window.parent === window) {
      reject(new Error("请在 Codex 中打开此卡片。"));
      return;
    }

    const id = `rpc-${++rpcId}`;
    const timeoutId = window.setTimeout(() => {
      const pending = pendingRequests.get(id);
      if (!pending) {
        return;
      }
      pendingRequests.delete(id);
      pending.reject(new Error(`宿主请求超时：${method}`));
    }, RPC_TIMEOUT_MS);
    pendingRequests.set(id, { resolve, reject, timeoutId });
    window.parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  });
}

function extractToolError(content: z.infer<typeof ToolTextContentSchema>[] | undefined): string {
  if (!content || content.length === 0) {
    return "Todo 工具调用失败。";
  }
  return content.map((item) => item.text).join("\n");
}

function acceptOutput(output: TodoToolOutput): void {
  latestOutput = output;
  stateVersion += 1;
  setStatus(output.message);
  render();
}

function applyToolResult(raw: unknown): boolean {
  const envelope = ToolCallResultSchema.safeParse(raw);
  if (envelope.success) {
    if (envelope.data.isError === true) {
      const parsedError = TodoToolErrorSchema.safeParse(envelope.data.structuredContent);
      setStatus(parsedError.success ? parsedError.data.message : extractToolError(envelope.data.content));
      render();
      return false;
    }
    const parsedOutput = TodoToolOutputSchema.safeParse(envelope.data.structuredContent);
    if (parsedOutput.success) {
      acceptOutput(parsedOutput.data);
      return true;
    }
  }

  const directOutput = TodoToolOutputSchema.safeParse(raw);
  if (directOutput.success) {
    acceptOutput(directOutput.data);
    return true;
  }
  return false;
}

function nextStatus(status: TaskStatus): TaskStatus {
  switch (status) {
    case "pending":
      return "in_progress";
    case "in_progress":
      return "completed";
    case "completed":
      return "pending";
  }
}

function nextPriority(priority: TaskPriority): TaskPriority {
  switch (priority) {
    case "low":
      return "medium";
    case "medium":
      return "high";
    case "high":
      return "low";
  }
}

function createTaskRow(task: TodoTask): HTMLLIElement {
  const row = document.createElement("li");
  row.className = "task-row";
  row.dataset.status = task.status;
  row.dataset.priority = task.priority;

  const checkButton = document.createElement("button");
  checkButton.type = "button";
  checkButton.className = "check-button";
  checkButton.dataset.status = task.status;
  const isCompleted = task.status === "completed";
  checkButton.setAttribute("aria-label", isCompleted ? `将“${task.title}”恢复为待处理` : `将“${task.title}”标记为已完成`);
  checkButton.title = isCompleted ? "恢复为待处理" : "标记为已完成";
  checkButton.addEventListener("click", () => {
    void mutate("todo_update", {
      id: task.id,
      status: isCompleted ? "pending" : "completed",
    });
  });

  const content = document.createElement("div");
  content.className = "task-content";

  const title = document.createElement("div");
  title.className = "task-title";
  title.textContent = task.title;

  const meta = document.createElement("div");
  meta.className = "task-meta";

  const statusButton = document.createElement("button");
  statusButton.type = "button";
  statusButton.className = "pill status-pill";
  statusButton.dataset.status = task.status;
  statusButton.textContent = STATUS_LABELS[task.status];
  statusButton.title = "点击切换状态";
  statusButton.setAttribute("aria-label", `状态：${STATUS_LABELS[task.status]}，点击切换`);
  statusButton.addEventListener("click", () => {
    void mutate("todo_update", {
      id: task.id,
      status: nextStatus(task.status),
    });
  });

  const priorityButton = document.createElement("button");
  priorityButton.type = "button";
  priorityButton.className = "pill priority-pill";
  priorityButton.dataset.priority = task.priority;
  priorityButton.textContent = PRIORITY_LABELS[task.priority];
  priorityButton.title = "点击切换优先级";
  priorityButton.setAttribute("aria-label", `优先级：${PRIORITY_LABELS[task.priority]}，点击切换`);
  priorityButton.addEventListener("click", () => {
    void mutate("todo_update", {
      id: task.id,
      priority: nextPriority(task.priority),
    });
  });

  meta.append(statusButton, priorityButton);
  content.append(title, meta);

  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "icon-button";
  deleteButton.textContent = "×";
  deleteButton.title = "删除任务";
  deleteButton.setAttribute("aria-label", `删除任务：${task.title}`);
  deleteButton.addEventListener("click", () => {
    void mutate("todo_delete", { id: task.id });
  });

  row.append(checkButton, content, deleteButton);
  return row;
}

function render(): void {
  const tasks = latestOutput?.tasks ?? [];
  const total = latestOutput?.total ?? 0;
  const pending = latestOutput?.pending ?? 0;
  const inProgress = latestOutput?.inProgress ?? 0;
  const completed = latestOutput?.completed ?? 0;
  const percent = total === 0 ? 0 : Math.round((completed / total) * 100);

  progressCount.textContent = `${completed} / ${total}`;
  progressFill.style.width = `${percent}%`;
  progressTrack.setAttribute("aria-valuenow", String(percent));
  taskSummary.textContent = latestOutput === undefined
    ? "正在加载..."
    : total === 0
      ? "暂无任务"
      : `${pending} 待处理 · ${inProgress} 进行中 · ${completed} 已完成`;
  clearCompletedButton.hidden = completed === 0;
  emptyState.hidden = latestOutput === undefined || tasks.length !== 0;
  taskList.hidden = tasks.length === 0;
  taskList.replaceChildren();

  for (const task of tasks) {
    taskList.append(createTaskRow(task));
  }

  todoCard.setAttribute("aria-busy", busy ? "true" : "false");
}

function buildPreviewOutput(tasks: TodoTask[], message: string): TodoToolOutput {
  let pending = 0;
  let inProgress = 0;
  let completed = 0;
  for (const task of tasks) {
    if (task.status === "pending") {
      pending += 1;
    } else if (task.status === "in_progress") {
      inProgress += 1;
    } else {
      completed += 1;
    }
  }
  return {
    scope: latestOutput?.scope ?? "preview",
    tasks,
    total: tasks.length,
    pending,
    inProgress,
    completed,
    updatedAt: new Date().toISOString(),
    message,
  };
}

function previewToolCall(name: string, args: Readonly<Record<string, unknown>>): TodoToolOutput {
  const current = latestOutput;
  if (!current) {
    throw new Error("Todo 数据尚未加载。");
  }

  if (name === "todo_list") {
    return { ...current, message: "Todo 列表已加载。" };
  }

  const timestamp = new Date().toISOString();

  if (name === "todo_add") {
    const parsed = TodoAddInputSchema.safeParse(args);
    if (!parsed.success) {
      throw new Error("新增任务参数无效。");
    }
    const task: TodoTask = {
      id: `preview-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title: parsed.data.title,
      status: parsed.data.status ?? "pending",
      priority: parsed.data.priority ?? "medium",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    return buildPreviewOutput([...current.tasks, task], `已添加任务：${task.title}`);
  }

  if (name === "todo_update") {
    const parsed = TodoUpdateInputSchema.safeParse(args);
    if (!parsed.success) {
      throw new Error("更新任务参数无效。");
    }
    const existing = current.tasks.find((task) => task.id === parsed.data.id);
    if (!existing) {
      throw new Error(`未找到任务：${parsed.data.id}`);
    }
    const updated: TodoTask = {
      id: existing.id,
      title: parsed.data.title ?? existing.title,
      status: parsed.data.status ?? existing.status,
      priority: parsed.data.priority ?? existing.priority,
      createdAt: existing.createdAt,
      updatedAt: timestamp,
    };
    const nextTasks = current.tasks.map((task) => (task.id === updated.id ? updated : task));
    return buildPreviewOutput(nextTasks, `已更新任务：${updated.title}`);
  }

  if (name === "todo_delete") {
    const parsed = TodoDeleteInputSchema.safeParse(args);
    if (!parsed.success) {
      throw new Error("删除任务参数无效。");
    }
    if (!current.tasks.some((task) => task.id === parsed.data.id)) {
      throw new Error(`未找到任务：${parsed.data.id}`);
    }
    const nextTasks = current.tasks.filter((task) => task.id !== parsed.data.id);
    return buildPreviewOutput(nextTasks, "已删除任务。");
  }

  if (name === "todo_clear") {
    const parsed = TodoClearInputSchema.safeParse(args);
    if (!parsed.success) {
      throw new Error("清空任务参数无效。");
    }
    const nextTasks = parsed.data.completedOnly === true
      ? current.tasks.filter((task) => task.status !== "completed")
      : [];
    return buildPreviewOutput(
      nextTasks,
      parsed.data.completedOnly === true ? "已清除已完成任务。" : "已清空任务列表。",
    );
  }

  throw new Error(`Unsupported preview tool: ${name}`);
}

async function callTool(name: string, args: Readonly<Record<string, unknown>>): Promise<TodoToolOutput> {
  const raw = await rpcRequest("tools/call", { name, arguments: args });
  const envelope = ToolCallResultSchema.safeParse(raw);
  if (!envelope.success) {
    throw new Error("宿主返回了无效的工具结果。");
  }
  if (envelope.data.isError === true) {
    const parsedError = TodoToolErrorSchema.safeParse(envelope.data.structuredContent);
    if (parsedError.success) {
      throw new TodoToolCallError(parsedError.data.code, parsedError.data.message);
    }
    throw new Error(extractToolError(envelope.data.content));
  }
  const parsedOutput = TodoToolOutputSchema.safeParse(envelope.data.structuredContent);
  if (!parsedOutput.success) {
    throw new Error("Todo 工具返回了无效的数据。");
  }
  return parsedOutput.data;
}

async function refreshFromServer(silent: boolean): Promise<void> {
  if (previewMode || busy || refreshing) {
    return;
  }

  const versionBefore = stateVersion;
  refreshing = true;
  try {
    const output = await callTool("todo_list", {});
    if (versionBefore !== stateVersion || busy) {
      return;
    }
    latestOutput = output;
    stateVersion += 1;
    if (!silent) {
      setStatus(output.message);
    }
    render();
  } catch (error) {
    if (!silent) {
      setStatus(error instanceof Error ? error.message : "刷新 Todo 失败。");
    }
  } finally {
    refreshing = false;
  }
}

async function mutate(name: string, args: Readonly<Record<string, unknown>>): Promise<boolean> {
  if (busy) {
    return false;
  }

  busy = true;
  addButton.disabled = true;
  todoCard.setAttribute("aria-busy", "true");

  try {
    const output = previewMode ? previewToolCall(name, args) : await callTool(name, args);
    latestOutput = output;
    stateVersion += 1;
    setStatus(output.message);
    return true;
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "操作失败。");
    return false;
  } finally {
    busy = false;
    addButton.disabled = false;
    todoCard.setAttribute("aria-busy", "false");
    render();
  }
}

async function initializeBridge(): Promise<void> {
  const raw = await rpcRequest("ui/initialize", {
    appInfo: { name: "codex-todo-widget", version: APP_VERSION },
    appCapabilities: {},
    protocolVersion: "2026-01-26",
  });
  const parsed = InitializeResultSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error("宿主返回了无效的初始化结果。");
  }
  applyHostContext(parsed.data.hostContext);
  rpcNotify("ui/notifications/initialized", {});
}

window.addEventListener(
  "message",
  (event: MessageEvent<unknown>) => {
    if (event.source !== window.parent) {
      return;
    }

    const parsedMessage = IncomingRpcSchema.safeParse(event.data);
    if (!parsedMessage.success) {
      return;
    }

    const message = parsedMessage.data;
    if ("id" in message) {
      const pending = pendingRequests.get(String(message.id));
      if (!pending) {
        return;
      }
      pendingRequests.delete(String(message.id));
      window.clearTimeout(pending.timeoutId);
      const rpcError = RpcErrorSchema.safeParse(message.error);
      if (rpcError.success) {
        pending.reject(new Error(rpcError.data.message));
        return;
      }
      pending.resolve(message.result);
      return;
    }

    if (message.method === "ui/notifications/tool-result") {
      applyToolResult(message.params);
      return;
    }

    if (message.method === "ui/notifications/host-context-changed") {
      applyHostContext(message.params);
    }
  },
  { passive: true },
);

addForm.addEventListener("submit", (event: SubmitEvent) => {
  event.preventDefault();
  const title = titleInput.value.trim();
  if (!title) {
    setStatus("请输入任务标题。");
    titleInput.focus();
    return;
  }
  const priority = TaskPrioritySchema.safeParse(prioritySelect.value);
  if (!priority.success) {
    setStatus("请选择有效的优先级。");
    return;
  }

  void mutate("todo_add", { title, priority: priority.data }).then((ok) => {
    if (ok) {
      titleInput.value = "";
      titleInput.focus();
    }
  });
});

clearCompletedButton.addEventListener("click", () => {
  void mutate("todo_clear", { completedOnly: true });
});

function readPreviewData(): TodoToolOutput | undefined {
  const element = document.getElementById("todo-preview-data");
  if (!(element instanceof HTMLScriptElement)) {
    return undefined;
  }
  const raw = element.textContent ?? "";
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const parsed = TodoToolOutputSchema.safeParse(parsedJson);
  return parsed.success ? parsed.data : undefined;
}

async function start(): Promise<void> {
  const preview = readPreviewData();
  if (preview) {
    previewMode = true;
    previewBadge.hidden = false;
    latestOutput = preview;
    setStatus("本地预览模式：操作只保存在当前页面。");
    render();
    return;
  }

  if (window.parent === window) {
    setStatus("请在 Codex 中打开此卡片。");
    render();
    return;
  }

  try {
    await initializeBridge();
    const output = await callTool("todo_list", {});
    latestOutput = output;
    stateVersion += 1;
    setStatus(output.message);
    render();

    window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshFromServer(true);
      }
    }, 5000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        void refreshFromServer(true);
      }
    });
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "无法连接 Codex 宿主。");
    render();
  }
}

render();
void start();
