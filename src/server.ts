import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/server";
import type { CallToolResult, ServerContext } from "@modelcontextprotocol/server";

import {
  TodoAddInputSchema,
  TodoClearInputSchema,
  TodoDeleteInputSchema,
  TodoListInputSchema,
  TodoReplaceInputSchema,
  TodoToolOutputSchema,
  TodoUpdateInputSchema,
  type TodoAddInput,
  type TodoClearInput,
  type TodoDeleteInput,
  type TodoListInput,
  type TodoReplaceInput,
  type TodoSnapshot,
  type TodoToolError,
  type TodoToolOutput,
  type TodoUpdateInput,
} from "../contracts/todo";
import { APP_VERSION } from "../contracts/version";
import { TodoError } from "./errors";
import { McpRequestMetaSchema } from "./models";
import type { TodoStore } from "./store";

export const WIDGET_URI = "ui://codex-todo/todo-widget.html";
export const SERVER_NAME = "codex-todo";
export const SERVER_VERSION = APP_VERSION;

function toolResult(snapshot: TodoSnapshot, message: string): CallToolResult {
  const output: TodoToolOutput = { ...snapshot, message };
  return {
    content: [{ type: "text", text: message }],
    structuredContent: output,
  };
}

function toolError(error: TodoError): CallToolResult {
  const output: TodoToolError = { code: error.code, message: error.message };
  return {
    content: [{ type: "text", text: error.message }],
    structuredContent: output,
    isError: true,
  };
}

function execute(action: () => CallToolResult): CallToolResult {
  try {
    return action();
  } catch (error) {
    if (error instanceof TodoError) {
      return toolError(error);
    }
    throw error;
  }
}

function storeForRequest(store: TodoStore, context: ServerContext): TodoStore {
  const rawMeta = context.mcpReq._meta;
  if (rawMeta === undefined) {
    return store;
  }

  const parsedMeta = McpRequestMetaSchema.safeParse(rawMeta);
  if (!parsedMeta.success) {
    throw new TodoError("MCP 请求元数据格式无效。", "TODO_INVALID_REQUEST");
  }

  const scope = parsedMeta.data.threadId ?? parsedMeta.data.sessionId;
  return scope ? store.withScope(scope) : store;
}

function countMessage(snapshot: TodoSnapshot): string {
  if (snapshot.total === 0) {
    return "Todo 列表为空。";
  }
  return `已加载 ${snapshot.total} 个任务（已完成 ${snapshot.completed} 个）。`;
}

export function createTodoServer(
  store: TodoStore,
  widgetHtml: string,
  iconDataUri?: string,
): McpServer {
  const serverInfo = iconDataUri
    ? {
        name: SERVER_NAME,
        title: "Todo",
        description: "Local Todo list for Codex conversations.",
        version: SERVER_VERSION,
        icons: [
          {
            src: iconDataUri,
            mimeType: "image/svg+xml",
            sizes: ["64x64"],
          },
        ],
      }
    : {
        name: SERVER_NAME,
        title: "Todo",
        description: "Local Todo list for Codex conversations.",
        version: SERVER_VERSION,
      };

  const server = new McpServer(serverInfo);

  registerAppResource(
    server,
    "Codex Todo Widget",
    WIDGET_URI,
    {
      _meta: {
        ui: {
          prefersBorder: true,
          availableDisplayModes: ["inline", "fullscreen"],
          csp: {
            connectDomains: [],
            resourceDomains: [],
          },
        },
        "openai/widgetDescription": "Persistent local Todo panel for Codex conversations.",
      },
    },
    async () => ({
      contents: [
        {
          uri: WIDGET_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: widgetHtml,
          _meta: {
            ui: {
              prefersBorder: true,
              availableDisplayModes: ["inline", "fullscreen"],
              csp: {
                connectDomains: [],
                resourceDomains: [],
              },
            },
          },
        },
      ],
    }),
  );

  // App-only entrypoint: the model never sees this tool, so it cannot create
  // inline Todo panels during normal conversation turns.
  registerAppTool(
    server,
    "todo_panel",
    {
      title: "Todo 面板",
      description:
        "Open the persistent Todo side panel for this conversation. This is an app-only entrypoint opened by the user from the thread side panel.",
      inputSchema: TodoListInputSchema,
      outputSchema: TodoToolOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
      _meta: {
        ui: {
          resourceUri: WIDGET_URI,
          visibility: ["app"],
        },
        "openai/ui": {
          entrypoints: [{ type: "thread" }],
        },
      },
    },
    (_input: TodoListInput, context: ServerContext) => execute(() => {
      const snapshot = storeForRequest(store, context).snapshot();
      return toolResult(snapshot, countMessage(snapshot));
    }),
  );

  // Data-only tools below intentionally have no UI resource metadata. Tool
  // results therefore update the data silently and never append inline panels
  // to every message.

  server.registerTool(
    "todo_list",
    {
      title: "Todo list",
      description:
        "Read the current local todo list data without rendering a panel. Use this to inspect task IDs, statuses, and counts.",
      inputSchema: TodoListInputSchema,
      outputSchema: TodoToolOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    (_input: TodoListInput, context: ServerContext) => execute(() => {
      const snapshot = storeForRequest(store, context).snapshot();
      return toolResult(snapshot, countMessage(snapshot));
    }),
  );

  server.registerTool(
    "todo_replace",
    {
      title: "Replace todo list",
      description:
        "Replace the entire todo list with a new ordered task list. Changes appear in the open Todo side panel on its next refresh.",
      inputSchema: TodoReplaceInputSchema,
      outputSchema: TodoToolOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    (input: TodoReplaceInput, context: ServerContext) => execute(() => {
      const snapshot = storeForRequest(store, context).replace(input);
      return toolResult(snapshot, `已更新任务列表，共 ${snapshot.total} 项。`);
    }),
  );

  server.registerTool(
    "todo_add",
    {
      title: "Add todo",
      description:
        "Add a single task to the end of the local todo list. Changes appear in the open Todo side panel on its next refresh.",
      inputSchema: TodoAddInputSchema,
      outputSchema: TodoToolOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    (input: TodoAddInput, context: ServerContext) => execute(() => {
      const snapshot = storeForRequest(store, context).add(input);
      return toolResult(snapshot, `已添加任务：${input.title}`);
    }),
  );

  server.registerTool(
    "todo_update",
    {
      title: "Update todo",
      description:
        "Update a task's title, status, or priority. Use status 'in_progress' when starting a task and 'completed' when it is done. Changes appear in the open Todo side panel on its next refresh.",
      inputSchema: TodoUpdateInputSchema,
      outputSchema: TodoToolOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    (input: TodoUpdateInput, context: ServerContext) => execute(() => {
      const snapshot = storeForRequest(store, context).update(input);
      const updated = snapshot.tasks.find((task) => task.id === input.id);
      return toolResult(snapshot, `已更新任务：${updated?.title ?? input.id}`);
    }),
  );

  server.registerTool(
    "todo_delete",
    {
      title: "Delete todo",
      description:
        "Delete one task from the local todo list by its identifier. Changes appear in the open Todo side panel on its next refresh.",
      inputSchema: TodoDeleteInputSchema,
      outputSchema: TodoToolOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    (input: TodoDeleteInput, context: ServerContext) => execute(() => {
      const snapshot = storeForRequest(store, context).delete(input);
      return toolResult(snapshot, "已删除任务。");
    }),
  );

  server.registerTool(
    "todo_clear",
    {
      title: "Clear todos",
      description:
        "Clear the todo list. Use completedOnly=true to remove only completed tasks, or omit it to clear every task. Changes appear in the open Todo side panel on its next refresh.",
      inputSchema: TodoClearInputSchema,
      outputSchema: TodoToolOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    (input: TodoClearInput, context: ServerContext) => execute(() => {
      const snapshot = storeForRequest(store, context).clear(input);
      return toolResult(
        snapshot,
        input.completedOnly === true
          ? "已清除已完成任务。"
          : "已清空任务列表。",
      );
    }),
  );

  return server;
}
