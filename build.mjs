// 构建：把 src/ 下模块按文件名顺序拼回单文件 _worker.js（Pages Advanced Mode 部署方式不变）。
// 05/06/07 是页面模板 String.raw 的三个片段（样式/标记/脚本），拼回后与拆分前逐字节一致。
// 用法：node build.mjs          写出 _worker.js
//       node build.mjs --check  只校验 _worker.js 与 src 拼接结果一致，不写文件
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const parts = readdirSync(join(root, "src")).filter((f) => f.endsWith(".js")).sort();
if (!parts.length) { console.error("src/ 下没有模块"); process.exit(1); }
const built = parts.map((f) => readFileSync(join(root, "src", f), "utf8")).join("");

if (process.argv.includes("--check")) {
  const cur = readFileSync(join(root, "_worker.js"), "utf8");
  if (cur !== built) { console.error("不一致：_worker.js 与 src 拼接结果不同，先跑 node build.mjs"); process.exit(1); }
  console.log(`一致：${parts.length} 个模块拼回 ${built.length} 字符`);
} else {
  writeFileSync(join(root, "_worker.js"), built);
  console.log(`已构建 _worker.js：${parts.join(" + ")} = ${built.length} 字符`);
}
