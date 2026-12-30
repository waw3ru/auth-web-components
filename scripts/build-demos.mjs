// Compiles the shared demo-page SCSS (examples/_shared/demo.scss) to a plain
// demo.css beside every demo page that serves it. The compiled CSS is
// committed so the example servers can run without a build step; re-run
// `npm run build:demos` after editing the SCSS.
import { compile } from "sass";
import { copyFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "examples/_shared/demo.scss");
const css = compile(src, { style: "compressed" }).css;

const targets = [
  "apps/auth-server/static/demo.css",
  "examples/node-bun-app/static/demo.css",
  "examples/python-fastapi/static/demo.css",
  "examples/python-flask/static/demo.css",
  "examples/go-fiber/static/demo.css",
  "examples/go-echo/static/demo.css",
];
for (const t of targets) {
  writeFileSync(path.join(root, t), css);
  // Keep the SCSS source beside every compiled stylesheet.
  copyFileSync(src, path.join(root, t.replace(/\.css$/, ".scss")));
  console.log("built", t);
}
