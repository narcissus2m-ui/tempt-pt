// 빌드: app/head.html(머리·CSS·로고) + app/app.jsx → index.html (GitHub Pages가 main 브랜치 맨 위 폴더를 공개)
// 사용: npm i && npm run build
import { readFileSync, writeFileSync } from "node:fs";
import { transformSync } from "esbuild";
const at = (p) => new URL("../" + p, import.meta.url);
const head = readFileSync(at("app/head.html"), "utf8");
const js = transformSync(readFileSync(at("app/app.jsx"), "utf8"), { loader: "jsx", target: "es2019", legalComments: "none" }).code;
writeFileSync(at("index.html"), head + "<script>\n" + js + "</script></body></html>\n");
console.log("ok", (head.length + js.length) / 1024 | 0, "KB");
