import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(OUT_DIR, "../..");
const LEGAL_SRC_DIR = join(REPO_ROOT, "docs/legal/2026-12-11");
const DEFAULT_ICP_NUMBER = "粤ICP备2025438621号-2A";

function resolveConfiguredIcpNumber() {
  const fromEnv = process.env.EXPO_PUBLIC_APP_ICP_NUMBER?.trim();
  if (fromEnv) return fromEnv;
  try {
    const eas = JSON.parse(readFileSync(join(REPO_ROOT, "apps/mobile/eas.json"), "utf8"));
    const fromEas = eas?.build?.["production-ios"]?.env?.EXPO_PUBLIC_APP_ICP_NUMBER?.trim();
    if (fromEas) return fromEas;
  } catch { /* fallback below */ }
  return DEFAULT_ICP_NUMBER;
}

const ICP_NUMBER = resolveConfiguredIcpNumber();

const PAGES = [
  { file: "terms.html", src: "terms.md", title: "具象用户协议" },
  { file: "app-privacy.html", src: "app-privacy.md", title: "具象 APP 隐私政策" },
  { file: "third-parties.html", src: "third-parties.md", title: "具象第三方服务与组件清单" },
  { file: "support.html", src: "support.md", title: "具象技术支持与客户服务" },
];

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderInline(line) {
  let html = escapeHtml(line);
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => {
    const normalizedHref = /^(?:\.\/)?[a-z0-9_-]+\.md$/iu.test(href)
      ? `./${href.replace(/^\.\//u, "").replace(/\.md$/iu, ".html")}`
      : href;
    const safeHref = /^(?:https:\/\/|mailto:|(?:\.\/)?[a-z0-9_-]+\.html)$/iu.test(normalizedHref)
      ? normalizedHref
      : "#";
    const rel = safeHref.startsWith("https://") ? ' target="_blank" rel="noopener noreferrer"' : "";
    return `<a href="${safeHref}"${rel}>${label}</a>`;
  });
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  return html;
}

function markdownToHtml(md) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let inList = false;
  let inTable = false;

  const closeBlocks = () => {
    if (inList) { out.push("</ul>"); inList = false; }
    if (inTable) { out.push("</tbody></table></div>"); inTable = false; }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      closeBlocks();
      continue;
    }
    if (/^---+$/.test(line.trim())) {
      closeBlocks();
      out.push("<hr />");
      continue;
    }
    const h = /^(#{1,3})\s+(.+)$/.exec(line);
    if (h) {
      closeBlocks();
      const level = h[1].length;
      out.push(`<h${level}>${renderInline(h[2])}</h${level}>`);
      continue;
    }
    if (line.startsWith("|") && line.endsWith("|")) {
      if (inList) { out.push("</ul>"); inList = false; }
      const cells = line.slice(1, -1).split("|").map((c) => c.trim());
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
      if (!inTable) {
        out.push('<div class="table-wrap"><table><thead><tr>');
        for (const c of cells) out.push(`<th>${renderInline(c)}</th>`);
        out.push("</tr></thead><tbody>");
        inTable = true;
      } else {
        out.push("<tr>");
        for (const c of cells) out.push(`<td>${renderInline(c)}</td>`);
        out.push("</tr>");
      }
      continue;
    }
    const li = /^(?:[-*•]|\d+\.)\s+(.+)$/.exec(line.trim());
    if (li) {
      if (inTable) { out.push("</tbody></table></div>"); inTable = false; }
      if (!inList) { out.push("<ul>"); inList = true; }
      out.push(`<li>${renderInline(li[1])}</li>`);
      continue;
    }
    closeBlocks();
    out.push(`<p>${renderInline(line.trim())}</p>`);
  }
  closeBlocks();
  return out.join("\n");
}

function wrapPage(title, bodyHtml, currentFile) {
  const nav = PAGES.map((p) => {
    const active = p.file === currentFile ? ' class="active"' : "";
    return `<a href="./${p.file}"${active}>${escapeHtml(p.title.replace(/^具象\s*/u, ""))}</a>`;
  }).join("");
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}｜具象</title>
  <style>
    :root { --bg:#f7f8fa; --card:#fff; --ink:#111827; --muted:#6b7280; --line:#e5e7eb; --brand:#1d4ed8; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",sans-serif; background:var(--bg); color:var(--ink); line-height:1.7; }
    header { background:var(--card); border-bottom:1px solid var(--line); position:sticky; top:0; z-index:10; }
    .nav { max-width:860px; margin:0 auto; padding:12px 16px; display:flex; flex-wrap:wrap; align-items:center; gap:12px; }
    .brand { font-weight:700; font-size:17px; color:var(--ink); text-decoration:none; margin-right:auto; }
    .nav a { font-size:14px; color:var(--muted); text-decoration:none; padding:4px 8px; border-radius:8px; }
    .nav a.active, .nav a:hover { color:var(--brand); background:#eff6ff; }
    main { max-width:860px; margin:20px auto 40px; padding:24px 20px; background:var(--card); border:1px solid var(--line); border-radius:16px; }
    h1 { font-size:24px; margin:0 0 12px; }
    h2 { font-size:18px; margin:24px 0 8px; padding-top:8px; border-top:1px solid var(--line); }
    h3 { font-size:16px; margin:16px 0 6px; }
    p, li { font-size:15px; color:#374151; }
    ul { padding-left:20px; }
    code { background:#f3f4f6; padding:1px 6px; border-radius:6px; font-size:13px; }
    a { color:var(--brand); }
    hr { border:none; border-top:1px solid var(--line); margin:16px 0; }
    .table-wrap { overflow-x:auto; margin:12px 0; }
    table { width:100%; border-collapse:collapse; font-size:14px; }
    th, td { border:1px solid var(--line); padding:8px 10px; text-align:left; vertical-align:top; }
    th { background:#f9fafb; font-weight:600; }
    footer { max-width:860px; margin:0 auto 32px; padding:0 16px; font-size:13px; color:var(--muted); text-align:center; }
  </style>
</head>
<body>
  <header><nav class="nav"><a class="brand" href="./index.html">具象 · 法律与合规中心</a>${nav}</nav></header>
  <main>${bodyHtml}</main>
  <footer>深圳市丰创智拓科技有限公司 · APP 备案号：${escapeHtml(ICP_NUMBER)} · 联系邮箱：<a href="mailto:19926587929@163.com">19926587929@163.com</a></footer>
</body>
</html>
`;
}

mkdirSync(OUT_DIR, { recursive: true });
const files = {};
for (const page of PAGES) {
  const rawMd = readFileSync(join(LEGAL_SRC_DIR, page.src), "utf8");
  const md = rawMd.replaceAll(DEFAULT_ICP_NUMBER, ICP_NUMBER);
  const html = wrapPage(page.title, markdownToHtml(md), page.file);
  writeFileSync(join(OUT_DIR, page.file), html, "utf8");
  files[page.file] = { bytes: Buffer.byteLength(html, "utf8"), sha256: createHash("sha256").update(html, "utf8").digest("hex") };
}

const indexBody = [
  "<h1>具象 · 法律文本与技术支持中心</h1>",
  `<p>运营主体：<strong>深圳市丰创智拓科技有限公司</strong>｜APP 名称：<strong>具象</strong>｜版本号：<strong>1.0.0</strong>｜APP 备案号：<strong>${escapeHtml(ICP_NUMBER)}</strong></p>`,
  "<ul>",
  ...PAGES.map((p) => `<li><a href="./${p.file}">${escapeHtml(p.title)}</a></li>`),
  "</ul>",
  '<p>官方客服与个人信息保护邮箱：<a href="mailto:19926587929@163.com">19926587929@163.com</a></p>',
].join("\n");
const indexHtml = wrapPage("具象法律与合规中心", indexBody, "index.html");
writeFileSync(join(OUT_DIR, "index.html"), indexHtml, "utf8");
files["index.html"] = { bytes: Buffer.byteLength(indexHtml, "utf8"), sha256: createHash("sha256").update(indexHtml, "utf8").digest("hex") };

const manifest = {
  format: "ido-legal-static-v1",
  version: "2026-12-11-v1",
  appName: "具象",
  bundleId: "com.fcztcx.mobile",
  icpNumber: ICP_NUMBER,
  operatorName: "深圳市丰创智拓科技有限公司",
  supportEmail: "19926587929@163.com",
  recommendedPublicBaseUrl: "https://api.fcztcx.com/legal",
  files,
};
writeFileSync(join(OUT_DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ ok: true, outDir: "ops/production-legal-20261211", fileCount: Object.keys(files).length }, null, 2));
