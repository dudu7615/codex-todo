import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  TodoToolErrorSchema,
  TodoToolOutputSchema,
  type TodoToolError,
  type TodoToolOutput,
} from "../contracts/todo";
import { APP_VERSION } from "../contracts/version";
import { createTodoServer, WIDGET_URI } from "../src/server";
import { TodoStore } from "../src/store";

const FIXED_TIME = "2026-12-28T12:00:00.000Z";
const TEST_ICON_URI = "data:image/svg+xml;base64,PHN2Zy8+";

function fixedNow(): Date {
  return new Date(FIXED_TIME);
}

function idSequence(prefix: string): () => string {
  let index = 0;
  return () => `${prefix}-${++index}`;
}

function parseOutput(result: CallToolResult): TodoToolOutput {
  const parsed = TodoToolOutputSchema.safeParse(result.structuredContent);
  expect(parsed.success).toBe(true);
  if (!parsed.success) {
    throw new Error(parsed.error.message);
  }
  return parsed.data;
}

function parseError(result: CallToolResult): TodoToolError {
  const parsed = TodoToolErrorSchema.safeParse(result.structuredContent);
  expect(parsed.success).toBe(true);
  if (!parsed.success) {
    throw new Error(parsed.error.message);
  }
  return parsed.data;
}


describe("todo MCP server", () => {
  let directory: string;
  let client: Client | undefined;
  let server: ReturnType<typeof createTodoServer> | undefined;

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "codex-todo-server-"));
  });

  afterEach(async () => {
    await client?.close();
    await server?.close();
    client = undefined;
    server = undefined;
    rmSync(directory, { recursive: true, force: true });
  });

  async function connect(): Promise<{ client: Client; server: ReturnType<typeof createTodoServer> }> {
    const store = new TodoStore(directory, "test-thread", fixedNow, idSequence("task"));
    server = createTodoServer(store, "<!doctype html><html><body>todo widget</body></html>", TEST_ICON_URI);
    client = new Client({ name: "codex-todo-test", version: APP_VERSION }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return { client, server };
  }

  it("registers data tools, an app-only side-panel entrypoint, and the app resource", async () => {
    const { client: connectedClient } = await connect();
    const listed = await connectedClient.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();

    expect(names).toEqual([
      "todo_add",
      "todo_clear",
      "todo_delete",
      "todo_list",
      "todo_panel",
      "todo_replace",
      "todo_update",
    ]);

    const panelTool = listed.tools.find((tool) => tool.name === "todo_panel");
    expect(panelTool?._meta).toMatchObject({
      ui: {
        resourceUri: WIDGET_URI,
        visibility: ["app"],
      },
      "openai/ui": {
        entrypoints: [{ type: "thread" }],
      },
    });

    for (const name of ["todo_list", "todo_add", "todo_update", "todo_delete", "todo_replace", "todo_clear"]) {
      const tool = listed.tools.find((candidate) => candidate.name === name);
      const meta = tool?._meta;
      expect(meta?.ui).toBeUndefined();
      expect(meta?.["ui/resourceUri"]).toBeUndefined();
      expect(meta?.["openai/outputTemplate"]).toBeUndefined();
      expect(meta?.["openai/ui"]).toBeUndefined();
    }

    const serverVersion = connectedClient.getServerVersion();
    expect(serverVersion?.version).toBe(APP_VERSION);
    expect(serverVersion?.icons?.[0]?.src).toBe(TEST_ICON_URI);

    const resource = await connectedClient.readResource({ uri: WIDGET_URI });
    expect(resource.contents).toHaveLength(1);
    const first = resource.contents[0];
    expect(first?.mimeType).toBe("text/html;profile=mcp-app");
    expect(first && "text" in first ? first.text : "").toContain("todo widget");

    const panelResult = await connectedClient.callTool({
      name: "todo_panel",
      arguments: {},
      _meta: { threadId: "test-thread" },
    });
    expect(parseOutput(panelResult).total).toBe(0);
    expect(panelResult._meta?.["openai/outputTemplate"]).toBeUndefined();
  });

  it("adds, updates, replaces, and clears todos through MCP", async () => {
    const { client: connectedClient } = await connect();

    const addedResult = await connectedClient.callTool({
      name: "todo_add",
      arguments: { title: "Write tests", priority: "high" },
    });
    const added = parseOutput(addedResult);
    expect(added).toMatchObject({ total: 1, pending: 1, completed: 0 });
    expect(added.tasks[0]).toMatchObject({
      id: "task-1",
      title: "Write tests",
      status: "pending",
      priority: "high",
    });

    const updatedResult = await connectedClient.callTool({
      name: "todo_update",
      arguments: { id: "task-1", status: "completed" },
    });
    const updated = parseOutput(updatedResult);
    expect(updated.tasks[0]?.status).toBe("completed");
    expect(updated.completed).toBe(1);

    const replacedResult = await connectedClient.callTool({
      name: "todo_replace",
      arguments: {
        tasks: [
          { title: "Step one", priority: "medium" },
          { title: "Step two", status: "in_progress", priority: "high" },
        ],
      },
    });
    const replaced = parseOutput(replacedResult);
    expect(replaced.total).toBe(2);
    expect(replaced.inProgress).toBe(1);
    expect(replaced.tasks.map((task) => task.title)).toEqual(["Step one", "Step two"]);

    const clearedResult = await connectedClient.callTool({
      name: "todo_clear",
      arguments: { completedOnly: true },
    });
    const cleared = parseOutput(clearedResult);
    expect(cleared.total).toBe(2);

    const listResult = await connectedClient.callTool({ name: "todo_list", arguments: {} });
    const listed = parseOutput(listResult);
    expect(listed.total).toBe(2);
  });

  it("isolates todos per Codex threadId request metadata", async () => {
    const { client: connectedClient } = await connect();

    await connectedClient.callTool({
      name: "todo_add",
      arguments: { title: "Thread A task" },
      _meta: { threadId: "thread-a" },
    });
    await connectedClient.callTool({
      name: "todo_add",
      arguments: { title: "Thread B task" },
      _meta: { threadId: "thread-b" },
    });

    const threadA = parseOutput(
      await connectedClient.callTool({ name: "todo_list", arguments: {}, _meta: { threadId: "thread-a" } }),
    );
    const threadB = parseOutput(
      await connectedClient.callTool({ name: "todo_list", arguments: {}, _meta: { threadId: "thread-b" } }),
    );

    expect(threadA.tasks.map((task) => task.title)).toEqual(["Thread A task"]);
    expect(threadB.tasks.map((task) => task.title)).toEqual(["Thread B task"]);
  });

  it("returns stable error codes instead of crashing", async () => {
    const { client: connectedClient } = await connect();
    const result = await connectedClient.callTool({
      name: "todo_update",
      arguments: { id: "missing", status: "completed" },
    });
    expect(result.isError).toBe(true);
    expect(parseError(result)).toEqual({
      code: "TODO_NOT_FOUND",
      message: "未找到任务：missing",
    });
    const first = result.content[0];
    expect(first && "text" in first ? first.text : "").toContain("未找到任务：missing");
  });

  it("rejects malformed request metadata without falling back to another scope", async () => {
    const { client: connectedClient } = await connect();
    const result = await connectedClient.callTool({
      name: "todo_list",
      arguments: {},
      _meta: { threadId: 42 },
    });

    expect(result.isError).toBe(true);
    expect(parseError(result)).toEqual({
      code: "TODO_INVALID_REQUEST",
      message: "MCP 请求元数据格式无效。",
    });
  });
});
