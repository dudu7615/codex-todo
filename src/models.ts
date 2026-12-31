import { z } from "zod";

import { TodoTaskSchema } from "../contracts/todo";

export const TodoFileSchema = z.strictObject({
  version: z.literal(1),
  scope: z.string().min(1),
  updatedAt: z.iso.datetime(),
  tasks: z.array(TodoTaskSchema),
});

export const McpRequestMetaSchema = z
  .object({
    threadId: z.string().min(1).optional(),
    sessionId: z.string().min(1).optional(),
  })
  .passthrough();

export type TodoFile = z.infer<typeof TodoFileSchema>;
export type McpRequestMeta = z.infer<typeof McpRequestMetaSchema>;
