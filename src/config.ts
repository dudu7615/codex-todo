import { z } from "zod";

import { TodoError } from "./errors";

export const TodoEnvironmentSchema = z.strictObject({
  CODEX_TODO_HOME: z.string().trim().min(1).optional(),
  CODEX_HOME: z.string().trim().min(1).optional(),
  CODEX_THREAD_ID: z.string().trim().min(1).optional(),
  CODEX_SESSION_ID: z.string().trim().min(1).optional(),
});

export type TodoEnvironment = z.infer<typeof TodoEnvironmentSchema>;

export function parseTodoEnvironment(input: unknown): TodoEnvironment {
  const parsed = TodoEnvironmentSchema.safeParse(input);
  if (!parsed.success) {
    const fields = parsed.error.issues
      .map((issue) => issue.path.join(".") || "root")
      .join(", ");
    throw new TodoError(`Todo 环境配置无效：${fields}`, "TODO_INVALID_CONFIGURATION");
  }
  return parsed.data;
}
