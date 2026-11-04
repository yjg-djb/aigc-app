/** Local, deterministic review pages only. Deliberately has no publish/install mode. */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const source = resolve(root, 'docs/legal/2026-11-01');
const out = resolve(process.argv[2] ?? resolve(root, 'deliverables/legal-policy-20261101/preview'));
// Uses an already installed renderer; no project dependency or native SDK changes.
const rendererPath = process.env.IDO_MARKED_PATH;
const { marked } = rendererPath ? await import(pathToFileURL(rendererPath).href) : await import('marked');
const manifest = JSON.parse(await readFile(resolve(source, 'publication.json'), 'utf8'));
if (manifest.status !== 'draft' || !manifest.publicationBlockers.length) throw new Error('REVIEW_MANIFEST_REQUIRED');
const escape = x => String(x).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sha = x => createHash('sha256').update(x).digest('hex');
const searchScript = `const input=document.getElementById('legal-search'),status=document.getElementById('search-status');const sections=[...document.querySelectorAll('[data-legal-section]')];input.addEventListener('input',()=>{const q=input.value.trim().toLocaleLowerCase();let n=0;for(const section of sections){const visible=!q||section.textContent.toLocaleLowerCase().includes(q);section.hidden=!visible;if(visible)n++;}status.textContent=q?'匹配 '+n+' 个章节；清空搜索可查看全文。':'正在显示全文。';});`;
const scriptHash = createHash('sha256').update(searchScript).digest('base64');
const css = `:root{color-scheme:light;font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;color:#222b38;background:#f6f7f9}*{box-sizing:border-box}body{margin:0}main{max-width:960px;margin:24px auto;background:white;padding:36px 48px;border:1px solid #dbe0e7;border-radius:12px}header{border-bottom:1px solid #dbe0e7;padding-bottom:18px}nav{display:flex;flex-wrap:wrap;gap:16px}a{color:#12519b;overflow-wrap:anywhere}h1{font-size:30px;line-height:1.4;margin-top:32px}h2{font-size:23px;margin-top:40px}h3{font-size:19px;margin-top:28px}p,li{line-height:1.9;font-size:16px;overflow-wrap:anywhere}li{padding-left:3px;margin:8px 0}strong{font-weight:750}blockquote{margin:20px 0;padding:12px 20px;background:#fff6df;border-left:4px solid #aa6b08}.notice{background:#fff6df;border:1px solid #dcb86d;border-radius:8px;padding:14px 18px;margin:20px 0;line-height:1.7}.table-wrap{overflow-x:auto;margin:20px 0}table{border-collapse:collapse;width:100%;font-size:15px;line-height:1.7}th,td{border:1px solid #dbe0e7;padding:12px;vertical-align:top;min-width:135px;overflow-wrap:anywhere}th{background:#eef2f7;text-align:left}footer{margin-top:36px;border-top:1px solid #dbe0e7;padding-top:20px;font-size:14px;line-height:1.8}.toc{display:block;padding:14px 20px;background:#f6f7f9;border-radius:8px}.toc a{display:block;padding:4px 0}a:focus-visible{outline:3px solid #ca8a04;outline-offset:4px}@media(max-width:600px){main{margin:0;padding:20px 18px;border:0;border-radius:0}h1{font-size:25px}h2{font-size:21px}ol,ul{padding-left:24px}table{min-width:620px}.table-wrap::before{content:"表格可左右滑动查看全部列";display:block;color:#596274;font-size:13px;margin-bottom:8px}.toc{padding:12px}}.search{margin:24px 0;padding:16px;background:#eef2f7;border-radius:8px}.search label{display:block;font-weight:700;margin-bottom:8px}.search input{width:100%;min-height:44px;font:inherit;padding:10px;border:1px solid #6b7280;border-radius:4px}.search p{font-size:14px;margin-bottom:0}@media print{.search{display:none}section[hidden]{display:block!important}body{background:white}main{max-width:none;border:0;padding:0}nav,.toc{display:none}a{color:inherit}h2,h3{break-after:avoid}tr,blockquote{break-inside:avoid}.table-wrap{overflow:visible}table{min-width:0;font-size:11px}th,td{min-width:0;padding:6px}.notice{border:2px solid #555}}`;
await mkdir(out, {recursive:true});
const files=[];
for (const doc of manifest.documents) {
  if (basename(doc.source)!==doc.source || basename(doc.preview)!==doc.preview) throw new Error('DOCUMENT_PATH_INVALID');
  const md=await readFile(resolve(source,doc.source),'utf8');
  // These are repository-owned documents, not arbitrary HTML input.
  if (/<\/?(?:script|iframe|style|img|object|link)\b|javascript:/i.test(md)) throw new Error('ACTIVE_CONTENT_REFUSED');
  let body=marked.parse(md,{async:false,gfm:true});
  const documentHeading=body.match(/<h1>.*?<\/h1>/s)?.[0];
  if(!documentHeading)throw new Error('DOCUMENT_HEADING_MISSING');
  body=body.replace(documentHeading,'');
  const headings=[];
  body=body.replace(/<h2>(.*?)<\/h2>/g,(_,title)=>{const id=`section-${headings.length+1}`;headings.push({id,title});return `<h2 id="${id}">${title}</h2>`;});
  body=body.replace(/(<h2 id=)/g,'</section><section data-legal-section>$1').replace('</section>','')+'</section>';
  body=body.replace(/<table>/g,'<div class="table-wrap" role="region" aria-label="信息处理清单" tabindex="0"><table>').replace(/<\/table>/g,'</table></div>');
  const html=`<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${scriptHash}'; base-uri 'none'; form-action 'none'"><title>${escape(doc.title)} · 审阅预览</title><style>${css}</style></head><body><main><header><b>IDO造物 · 协议审阅</b><nav aria-label="协议导航"><a href="terms.html">用户协议</a><a href="app-privacy.html">APP 隐私政策</a></nav></header><aside class="notice" role="note"><strong>尚未发布，不能用于线上注册同意。</strong><br>V1.0 为拟定版本；素材训练规则等事项仍待确认。这里不会发送短信、提交同意或更改账号。</aside>${documentHeading}<nav class="toc" aria-label="本文目录">${headings.map(h=>`<a href="#${h.id}">${h.title}</a>`).join('')}</nav><div class="search"><label for="legal-search">检索本文</label><input id="legal-search" type="search" maxlength="200" autocomplete="off" placeholder="输入关键词，例如注销、定制、保存期限"><p id="search-status" role="status" aria-live="polite">正在显示全文。</p><a href="${escape(doc.source)}" download>下载本文审阅稿（Markdown）</a></div><article>${body}</article><footer>深圳市丰创智拓科技有限公司<br>客服与个人信息保护：<a href="mailto:17570010408@163.com">17570010408@163.com</a><br>本页为本地审阅预览。</footer></main><script>${searchScript}</script></body></html>\n`;
  await writeFile(resolve(out,doc.preview),html,'utf8');
  await writeFile(resolve(out,doc.source),md,'utf8');
  files.push({name:doc.preview,source:doc.source,sourceSha256:sha(md),sha256:sha(html),bytes:Buffer.byteLength(html)});
}
await writeFile(resolve(out,'preview-manifest.json'),JSON.stringify({format:'ido-legal-review-preview-v1',status:'draft',publishable:false,version:manifest.proposedVersion,files},null,2)+'\n');
console.log(JSON.stringify({status:'review-preview-built',publishable:false,output:out,files:files.map(x=>x.name)}));
