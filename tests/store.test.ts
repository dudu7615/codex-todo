import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { TodoErrorCode } from "../contracts/todo";
import { parseTodoEnvironment } from "../src/config";
import { TodoError } from "../src/errors";
import { TodoFileSchema } from "../src/models";
import { normalizeScope, resolveStoreFromEnvironment, TodoStore } from "../src/store";

const FIXED_TIME = "2026-12-28T12:00:00.000Z";

function fixedNow(): Date {
  return new Date(FIXED_TIME);
}

function idSequence(prefix: string): () => string {
  let index = 0;
  return () => `${prefix}-${++index}`;
}

function expectTodoError(
  action: () => unknown,
  code: TodoErrorCode,
  messagePart?: string,
): void {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(TodoError);
  if (caught instanceof TodoError) {
    expect(caught.code).toBe(code);
    if (messagePart !== undefined) {
      expect(caught.message).toContain(messagePart);
    }
  }
}

describe("TodoStore", () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "codex-todo-store-"));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("adds, updates, deletes, and persists tasks", () => {
    const store = new TodoStore(directory, "thread-1", fixedNow, idSequence("task"));

    expect(store.snapshot()).toMatchObject({
      scope: "thread-1",
      total: 0,
      pending: 0,
      inProgress: 0,
      completed: 0,
    });

    const added = store.add({ title: "Write tests", priority: "high" });
    expect(added.tasks).toHaveLength(1);
    expect(added.tasks[0]).toMatchObject({
      id: "task-1",
      title: "Write tests",
      status: "pending",
      priority: "high",
      createdAt: FIXED_TIME,
      updatedAt: FIXED_TIME,
    });

    const updated = store.update({
      id: "task-1",
      status: "in_progress",
      priority: "low",
    });
    expect(updated.tasks[0]).toMatchObject({
      id: "task-1",
      status: "in_progress",
      priority: "low",
    });
    expect(updated.inProgress).toBe(1);
    expect(updated.pending).toBe(0);

    const persisted = new TodoStore(directory, "thread-1", fixedNow, idSequence("new"));
    expect(persisted.snapshot().tasks).toHaveLength(1);
    expect(persisted.snapshot().tasks[0]?.title).toBe("Write tests");

    const deleted = persisted.delete({ id: "task-1" });
    expect(deleted.total).toBe(0);
    expect(persisted.snapshot().tasks).toHaveLength(0);
  });

  it("replaces the list and clears completed tasks only", () => {
    const store = new TodoStore(directory, "thread-2", fixedNow, idSequence("task"));

    const replaced = store.replace({
      tasks: [
        { title: "Pending task", priority: "medium" },
        { title: "Active task", status: "in_progress", priority: "high" },
        { title: "Done task", status: "completed", priority: "low" },
      ],
    });

    expect(replaced).toMatchObject({
      total: 3,
      pending: 1,
      inProgress: 1,
      completed: 1,
    });

    const afterCompletedClear = store.clear({ completedOnly: true });
    expect(afterCompletedClear.total).toBe(2);
    expect(afterCompletedClear.completed).toBe(0);
    expect(afterCompletedClear.tasks.map((task) => task.title)).toEqual([
      "Pending task",
      "Active task",
    ]);

    const cleared = store.clear({});
    expect(cleared.total).toBe(0);
    expect(cleared.tasks).toEqual([]);
  });

  it("throws a typed error when a task is missing", () => {
    const store = new TodoStore(directory, "thread-3", fixedNow, idSequence("task"));
    expectTodoError(
      () => store.update({ id: "missing", status: "completed" }),
      "TODO_NOT_FOUND",
      "未找到任务：missing",
    );
    expectTodoError(
      () => store.delete({ id: "missing" }),
      "TODO_NOT_FOUND",
      "未找到任务：missing",
    );
  });

  it("keeps the todo file inside the base directory and rejects malformed files", () => {
    expect(normalizeScope("../bad/scope name")).toBe(".._bad_scope_name");
    expect(normalizeScope("   ")).toBe("global");

    const store = new TodoStore(directory, "bad/scope", fixedNow, idSequence("task"));
    expect(path.dirname(store.filePath)).toBe(directory);
    expect(path.basename(store.filePath)).toBe("bad_scope.json");

    writeFileSync(store.filePath, "{not-json", "utf8");
    expectTodoError(() => store.snapshot(), "TODO_FILE_INVALID", "不是有效的 JSON");

    writeFileSync(
      store.filePath,
      JSON.stringify({ version: 1, scope: "bad_scope", updatedAt: FIXED_TIME, tasks: [{ id: "x" }] }),
      "utf8",
    );
    expectTodoError(() => store.snapshot(), "TODO_FILE_INVALID", "Todo 文件格式无效");
  });

  it("distinguishes unreadable storage from malformed JSON", () => {
    const store = new TodoStore(directory, "directory-path", fixedNow, idSequence("task"));
    mkdirSync(store.filePath);
    expectTodoError(() => store.snapshot(), "TODO_STORAGE_ERROR", "无法读取 Todo 文件");
  });

  it("validates environment configuration before resolving the store", () => {
    expect(parseTodoEnvironment({
      CODEX_TODO_HOME: undefined,
      CODEX_HOME: undefined,
      CODEX_THREAD_ID: undefined,
      CODEX_SESSION_ID: undefined,
    })).toEqual({});
    expect(parseTodoEnvironment({ CODEX_THREAD_ID: " thread-trimmed " })).toEqual({
      CODEX_THREAD_ID: "thread-trimmed",
    });
    expectTodoError(
      () => parseTodoEnvironment({ CODEX_THREAD_ID: "   " }),
      "TODO_INVALID_CONFIGURATION",
      "CODEX_THREAD_ID",
    );
  });

  it("resolves the store directory and scope from the environment", () => {
    const base = path.join(directory, "custom-home");
    const store = resolveStoreFromEnvironment({
      CODEX_TODO_HOME: base,
      CODEX_THREAD_ID: "thread-from-env",
      CODEX_SESSION_ID: "session-from-env",
    });
    expect(store.scope).toBe("thread-from-env");
    expect(store.filePath).toBe(path.join(base, "thread-from-env.json"));

    const fallback = resolveStoreFromEnvironment({ CODEX_TODO_HOME: base, CODEX_SESSION_ID: "session-only" });
    expect(fallback.scope).toBe("session-only");

    const globalStore = resolveStoreFromEnvironment({ CODEX_TODO_HOME: base });
    expect(globalStore.scope).toBe("global");
  });

  it("writes mode-protected JSON atomically", () => {
    const store = new TodoStore(directory, "thread-4", fixedNow, idSequence("task"));
    store.add({ title: "Persisted task" });

    const raw: unknown = JSON.parse(readFileSync(store.filePath, "utf8"));
    const parsed = TodoFileSchema.safeParse(raw);
    expect(parsed.success).toBe(true);
    if (!parsed.success) {
      throw new Error(parsed.error.message);
    }
    expect(parsed.data.version).toBe(1);
    expect(parsed.data.scope).toBe("thread-4");
    expect(readdirSync(directory)).toEqual(["thread-4.json"]);
    if (process.platform !== "win32") {
      expect(statSync(store.filePath).mode & 0o777).toBe(0o600);
    }
  });
});
