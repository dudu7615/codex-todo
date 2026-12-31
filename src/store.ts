import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import type {
  TodoAddInput,
  TodoClearInput,
  TodoDeleteInput,
  TodoReplaceInput,
  TodoSnapshot,
  TodoTask,
  TodoUpdateInput,
} from "../contracts/todo";
import type { TodoEnvironment } from "./config";
import { TodoError, TodoNotFoundError } from "./errors";
import { TodoFileSchema, type TodoFile } from "./models";

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

export function normalizeScope(scope: string): string {
  const sanitized = scope
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return sanitized.length > 0 ? sanitized : "global";
}

export class TodoStore {
  readonly filePath: string;
  readonly scope: string;

  private readonly baseDir: string;
  private readonly now: () => Date;
  private readonly createId: () => string;

  constructor(
    baseDir: string,
    scope: string,
    now: () => Date = () => new Date(),
    createId: () => string = () => `todo-${randomUUID()}`,
  ) {
    this.baseDir = baseDir;
    this.scope = normalizeScope(scope);
    this.filePath = path.join(baseDir, `${this.scope}.json`);
    this.now = now;
    this.createId = createId;
  }

  withScope(scope: string): TodoStore {
    return new TodoStore(this.baseDir, scope, this.now, this.createId);
  }

  snapshot(): TodoSnapshot {
    const file = this.load();
    const tasks = file?.tasks ?? [];
    const updatedAt = file?.updatedAt ?? this.now().toISOString();
    return this.buildSnapshot(tasks, updatedAt);
  }

  add(input: TodoAddInput): TodoSnapshot {
    const current = this.load();
    const timestamp = this.now().toISOString();
    const task = this.newTask(input.title, input.status ?? "pending", input.priority ?? "medium", timestamp);
    const tasks = [...(current?.tasks ?? []), task];
    return this.persist(tasks, timestamp);
  }

  update(input: TodoUpdateInput): TodoSnapshot {
    const current = this.load();
    const tasks = current?.tasks ?? [];
    const existing = tasks.find((task) => task.id === input.id);
    if (!existing) {
      throw new TodoNotFoundError(input.id);
    }

    const timestamp = this.now().toISOString();
    const updated: TodoTask = {
      id: existing.id,
      title: input.title ?? existing.title,
      status: input.status ?? existing.status,
      priority: input.priority ?? existing.priority,
      createdAt: existing.createdAt,
      updatedAt: timestamp,
    };
    const nextTasks = tasks.map((task) => (task.id === input.id ? updated : task));
    return this.persist(nextTasks, timestamp);
  }

  delete(input: TodoDeleteInput): TodoSnapshot {
    const current = this.load();
    const tasks = current?.tasks ?? [];
    if (!tasks.some((task) => task.id === input.id)) {
      throw new TodoNotFoundError(input.id);
    }

    const timestamp = this.now().toISOString();
    const nextTasks = tasks.filter((task) => task.id !== input.id);
    return this.persist(nextTasks, timestamp);
  }

  replace(input: TodoReplaceInput): TodoSnapshot {
    const timestamp = this.now().toISOString();
    const tasks = input.tasks.map((item) =>
      this.newTask(
        item.title,
        item.status ?? "pending",
        item.priority ?? "medium",
        timestamp,
      ),
    );
    return this.persist(tasks, timestamp);
  }

  clear(input: TodoClearInput): TodoSnapshot {
    const current = this.load();
    const tasks = current?.tasks ?? [];
    const nextTasks = input.completedOnly === true
      ? tasks.filter((task) => task.status !== "completed")
      : [];
    const timestamp = this.now().toISOString();
    return this.persist(nextTasks, timestamp);
  }

  private newTask(
    title: string,
    status: TodoTask["status"],
    priority: TodoTask["priority"],
    timestamp: string,
  ): TodoTask {
    return {
      id: this.createId(),
      title,
      status,
      priority,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  }

  private load(): TodoFile | undefined {
    let raw: string;
    try {
      raw = readFileSync(this.filePath, "utf8");
    } catch (error) {
      if (isErrnoException(error) && error.code === "ENOENT") {
        return undefined;
      }
      throw new TodoError(
        `无法读取 Todo 文件：${this.filePath}`,
        "TODO_STORAGE_ERROR",
        { cause: error },
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch (error) {
      throw new TodoError(
        `Todo 文件不是有效的 JSON：${this.filePath}`,
        "TODO_FILE_INVALID",
        { cause: error },
      );
    }

    const parsed = TodoFileSchema.safeParse(parsedJson);
    if (!parsed.success) {
      const details = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ");
      throw new TodoError(`Todo 文件格式无效：${details}`, "TODO_FILE_INVALID");
    }
    return parsed.data;
  }

  private persist(tasks: TodoTask[], updatedAt: string): TodoSnapshot {
    const file: TodoFile = {
      version: 1,
      scope: this.scope,
      updatedAt,
      tasks,
    };
    this.write(file);
    return this.buildSnapshot(file.tasks, file.updatedAt);
  }

  private buildSnapshot(tasks: TodoTask[], updatedAt: string): TodoSnapshot {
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
      scope: this.scope,
      tasks: [...tasks],
      total: tasks.length,
      pending,
      inProgress,
      completed,
      updatedAt,
    };
  }

  private write(file: TodoFile): void {
    const tempPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      mkdirSync(path.dirname(this.filePath), { recursive: true });
      writeFileSync(tempPath, `${JSON.stringify(file, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      renameSync(tempPath, this.filePath);
    } catch (error) {
      try {
        rmSync(tempPath, { force: true });
      } catch {
        // Ignore cleanup errors and rethrow the original write failure.
      }
      throw new TodoError(
        `无法写入 Todo 文件：${this.filePath}`,
        "TODO_STORAGE_ERROR",
        { cause: error },
      );
    }
  }
}

export function resolveStoreFromEnvironment(env: TodoEnvironment): TodoStore {
  const explicitBaseDir = env.CODEX_TODO_HOME;
  const codexHome = env.CODEX_HOME || path.join(homedir(), ".codex");
  const baseDir = explicitBaseDir || path.join(codexHome, "todo");
  const scope = env.CODEX_THREAD_ID || env.CODEX_SESSION_ID || "global";
  return new TodoStore(baseDir, scope);
}
