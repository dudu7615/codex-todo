import { z } from "zod";

export const TaskStatusSchema = z
  .enum(["pending", "in_progress", "completed"])
  .describe("Task lifecycle status.");

export const TaskPrioritySchema = z
  .enum(["low", "medium", "high"])
  .describe("Task priority.");

export const TodoTaskSchema = z.strictObject({
  id: z.string().min(1).describe("Stable task identifier."),
  title: z.string().min(1).max(200).describe("Task title."),
  status: TaskStatusSchema,
  priority: TaskPrioritySchema,
  createdAt: z.iso.datetime().describe("Creation timestamp in ISO 8601 format."),
  updatedAt: z.iso.datetime().describe("Last update timestamp in ISO 8601 format."),
});

export const TodoSnapshotSchema = z.strictObject({
  scope: z.string().min(1).describe("Todo list scope identifier."),
  tasks: z.array(TodoTaskSchema).describe("Ordered task list."),
  total: z.number().int().nonnegative().describe("Total task count."),
  pending: z.number().int().nonnegative().describe("Pending task count."),
  inProgress: z.number().int().nonnegative().describe("In-progress task count."),
  completed: z.number().int().nonnegative().describe("Completed task count."),
  updatedAt: z.iso.datetime().describe("Last snapshot update timestamp."),
});

export const TodoToolOutputSchema = z.strictObject({
  ...TodoSnapshotSchema.shape,
  message: z.string().describe("Human-readable result message."),
});

export const TodoErrorCodeSchema = z
  .enum([
    "TODO_INVALID_REQUEST",
    "TODO_INVALID_CONFIGURATION",
    "TODO_NOT_FOUND",
    "TODO_FILE_INVALID",
    "TODO_STORAGE_ERROR",
  ])
  .describe("Stable error code for programmatic handling.");

export const TodoToolErrorSchema = z.strictObject({
  code: TodoErrorCodeSchema,
  message: z.string().min(1).describe("Human-readable error message."),
});

export const TodoAddInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).describe("Task title."),
  priority: TaskPrioritySchema.optional().describe("Optional priority; defaults to medium."),
  status: TaskStatusSchema.optional().describe("Optional initial status; defaults to pending."),
});

export const TodoUpdateInputSchema = z
  .strictObject({
    id: z.string().min(1).describe("Task identifier."),
    title: z.string().trim().min(1).max(200).optional().describe("New task title."),
    status: TaskStatusSchema.optional().describe("New task status."),
    priority: TaskPrioritySchema.optional().describe("New task priority."),
  })
  .refine(
    (value) => value.title !== undefined || value.status !== undefined || value.priority !== undefined,
    {
      message: "Provide at least one of title, status, or priority.",
    },
  );

export const TodoDeleteInputSchema = z.strictObject({
  id: z.string().min(1).describe("Task identifier."),
});

export const TodoReplaceItemSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).describe("Task title."),
  status: TaskStatusSchema.optional().describe("Optional initial status; defaults to pending."),
  priority: TaskPrioritySchema.optional().describe("Optional priority; defaults to medium."),
});

export const TodoReplaceInputSchema = z.strictObject({
  tasks: z.array(TodoReplaceItemSchema).max(100).describe("Ordered replacement task list."),
});

export const TodoClearInputSchema = z.strictObject({
  completedOnly: z.boolean().optional().describe("When true, remove only completed tasks."),
});

export const TodoListInputSchema = z.strictObject({});

export type TaskStatus = z.infer<typeof TaskStatusSchema>;
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;
export type TodoTask = z.infer<typeof TodoTaskSchema>;
export type TodoSnapshot = z.infer<typeof TodoSnapshotSchema>;
export type TodoToolOutput = z.infer<typeof TodoToolOutputSchema>;
export type TodoErrorCode = z.infer<typeof TodoErrorCodeSchema>;
export type TodoToolError = z.infer<typeof TodoToolErrorSchema>;
export type TodoAddInput = z.infer<typeof TodoAddInputSchema>;
export type TodoUpdateInput = z.infer<typeof TodoUpdateInputSchema>;
export type TodoDeleteInput = z.infer<typeof TodoDeleteInputSchema>;
export type TodoReplaceInput = z.infer<typeof TodoReplaceInputSchema>;
export type TodoClearInput = z.infer<typeof TodoClearInputSchema>;
export type TodoListInput = z.infer<typeof TodoListInputSchema>;
export type TodoReplaceItem = z.infer<typeof TodoReplaceItemSchema>;
