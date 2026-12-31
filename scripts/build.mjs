import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

import { configure, drain, getLogger, getStreamSink } from "@logtape/logtape";
import { build } from "esbuild";

import pluginManifest from "../.codex-plugin/plugin.json" with { type: "json" };
import packageJson from "../package.json" with { type: "json" };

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

const logger = getLogger(["codex-todo", "build"]);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputRoot = path.join(root, "dist");
const pluginRoot = path.join(outputRoot, "codex-todo");
const pluginDist = path.join(pluginRoot, "dist");
const previewPath = path.join(outputRoot, "codex-todo-preview.html");

const previewTasks = [
  {
    id: "preview-1",
    title: "梳理 Todo 插件需求",
    status: "completed",
    priority: "high",
    createdAt: "2026-12-28T23:00:00.000Z",
    updatedAt: "2026-12-28T23:12:00.000Z",
  },
  {
    id: "preview-2",
    title: "实现 MCP 工具与本地存储",
    status: "in_progress",
    priority: "high",
    createdAt: "2026-12-28T23:00:00.000Z",
    updatedAt: "2026-12-28T23:20:00.000Z",
  },
  {
    id: "preview-3",
    title: "实现独立 Todo 面板",
    status: "in_progress",
    priority: "medium",
    createdAt: "2026-12-28T23:00:00.000Z",
    updatedAt: "2026-12-28T23:21:00.000Z",
  },
  {
    id: "preview-4",
    title: "安装到 Codex 并验证显示",
    status: "pending",
    priority: "medium",
    createdAt: "2026-12-28T23:00:00.000Z",
    updatedAt: "2026-12-28T23:00:00.000Z",
  },
  {
    id: "preview-5",
    title: "后续：增加跨项目 Todo 列表",
    status: "pending",
    priority: "low",
    createdAt: "2026-12-28T23:00:00.000Z",
    updatedAt: "2026-12-28T23:00:00.000Z",
  },
];

const previewData = {
  scope: "preview",
  tasks: previewTasks,
  total: previewTasks.length,
  pending: 2,
  inProgress: 2,
  completed: 1,
  updatedAt: "2026-12-28T23:21:00.000Z",
  message: "Todo 列表已加载。",
};

async function buildPlugin() {
  await rm(outputRoot, { recursive: true, force: true });
  await mkdir(pluginDist, { recursive: true });

  await build({
    entryPoints: [path.join(root, "src/main.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    outfile: path.join(pluginDist, "server.mjs"),
    banner: { js: "#!/usr/bin/env node" },
    legalComments: "none",
    sourcemap: false,
  });

  const widgetBuild = await build({
    entryPoints: [path.join(root, "web/todo-widget.ts")],
    bundle: true,
    platform: "browser",
    format: "esm",
    target: ["es2022"],
    write: false,
    legalComments: "none",
    sourcemap: false,
    minify: true,
  });

  const widgetJs = widgetBuild.outputFiles[0]?.text;
  if (!widgetJs) {
    throw new Error("Widget bundle was not produced.");
  }

  const widgetCss = await readFile(path.join(root, "web/todo-widget.css"), "utf8");
  const htmlTemplate = await readFile(path.join(root, "web/todo-widget.html"), "utf8");
  const iconSvg = await readFile(path.join(root, "assets/todo.svg"), "utf8");
  const favicon = `<link rel="icon" href="data:image/svg+xml;base64,${Buffer.from(iconSvg).toString("base64")}" />`;
  const escapedWidgetJs = widgetJs.replace(/<\/script/gi, "<\\/script");
  const widgetHtml = htmlTemplate
    .replace("<!--__FAVICON__-->", () => favicon)
    .replace("/*__WIDGET_CSS__*/", () => widgetCss)
    .replace("/*__WIDGET_JS__*/", () => escapedWidgetJs);

  await writeFile(path.join(pluginDist, "todo-widget.html"), widgetHtml, "utf8");

  const previewScript = `<script id="todo-preview-data" type="application/json">${JSON.stringify(previewData).replace(/</g, "\\u003c")}</script>\n    `;
  const previewHtml = widgetHtml.replace(
    '<script type="module">',
    () => `${previewScript}<script type="module">`,
  );

  await writeFile(previewPath, previewHtml, "utf8");

  await cp(path.join(root, ".codex-plugin"), path.join(pluginRoot, ".codex-plugin"), { recursive: true, force: true });
  await cp(path.join(root, ".mcp.json"), path.join(pluginRoot, ".mcp.json"));
  await cp(path.join(root, "assets"), path.join(pluginRoot, "assets"), { recursive: true, force: true });
  await cp(path.join(root, "skills"), path.join(pluginRoot, "skills"), { recursive: true, force: true });
  await cp(path.join(root, "README.md"), path.join(pluginRoot, "README.md"));
  await cp(path.join(root, "LICENSE"), path.join(pluginRoot, "LICENSE"));
}

try {
  if (pluginManifest.version !== packageJson.version) {
    throw new Error(
      `Plugin manifest version ${pluginManifest.version} does not match package version ${packageJson.version}.`,
    );
  }
  await buildPlugin();
  logger.info("已构建插件运行时和预览文件：{output}", { output: outputRoot });
} finally {
  await drain();
}
