import { readFileSync } from "node:fs";
import { Writable } from "node:stream";

import { configure, drain, getLogger, getStreamSink } from "@logtape/logtape";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { parseTodoEnvironment } from "./config";
import { createTodoServer } from "./server";
import { resolveStoreFromEnvironment } from "./store";

const logger = getLogger(["codex-todo", "main"]);

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Todo 服务发生未知错误。";
}

async function configureLogging(): Promise<void> {
  await configure({
    sinks: {
      stderr: getStreamSink(Writable.toWeb(process.stderr), { closeStream: false }),
    },
    loggers: [
      {
        category: "codex-todo",
        lowestLevel: "info",
        sinks: ["stderr"],
      },
      {
        category: ["logtape", "meta"],
        lowestLevel: "warning",
        sinks: ["stderr"],
      },
    ],
  });
}

async function main(): Promise<void> {
  await configureLogging();

  const environment = parseTodoEnvironment({
    CODEX_TODO_HOME: process.env.CODEX_TODO_HOME,
    CODEX_HOME: process.env.CODEX_HOME,
    CODEX_THREAD_ID: process.env.CODEX_THREAD_ID,
    CODEX_SESSION_ID: process.env.CODEX_SESSION_ID,
  });
  const store = resolveStoreFromEnvironment(environment);
  const widgetPath = new URL("./todo-widget.html", import.meta.url);
  const widgetHtml = readFileSync(widgetPath, "utf8");
  const iconPath = new URL("../assets/todo.svg", import.meta.url);
  const iconSvg = readFileSync(iconPath, "utf8");
  const iconDataUri = `data:image/svg+xml;base64,${Buffer.from(iconSvg).toString("base64")}`;

  serveStdio(() => createTodoServer(store, widgetHtml, iconDataUri), {
    onerror: (error) => {
      logger.error("MCP 服务错误：{message}", { message: error.message });
    },
  });
}

async function run(): Promise<void> {
  try {
    await main();
  } catch (error) {
    logger.fatal("Todo 服务启动失败：{message}", { message: errorMessage(error) });
    await drain();
    process.exitCode = 1;
  }
}

await run();
