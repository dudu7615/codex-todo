import type { TodoErrorCode } from "../contracts/todo";

export class TodoError extends Error {
  readonly code: TodoErrorCode;

  constructor(message: string, code: TodoErrorCode, options?: ErrorOptions) {
    super(message, options);
    this.name = "TodoError";
    this.code = code;
  }
}

export class TodoNotFoundError extends TodoError {
  constructor(id: string) {
    super(`未找到任务：${id}`, "TODO_NOT_FOUND");
    this.name = "TodoNotFoundError";
  }
}
