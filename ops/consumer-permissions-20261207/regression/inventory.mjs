import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve, relative, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const source = resolve(process.argv[2]);
const target = resolve(process.argv[3]);
const ts = createRequire(join(source, 'package.json'))('typescript');
function files(dir) {
  return readdirSync(dir, {withFileTypes: true}).flatMap(e =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]);
}
const routes = [], sql = [], inventory = [], dynamic = [];
const relation = /\b(delete\s+from|insert\s+into|truncate(?:\s+table)?|update|from|join|references|alter\s+table|create\s+table(?:\s+if\s+not\s+exists)?)\s+(?:only\s+)?((?:"[\w$]+"|[a-z_][\w$]*)(?:\.(?:"[\w$]+"|[a-z_][\w$]*))?)(?=\s|[(),;]|$)/gi;
function scan(text, path, line) {
  const ctes = new Set([...text.matchAll(/(?:\bwith\s+(?:recursive\s+)?|,)\s*([a-z_]\w*)(?:\s*\([^)]*\))?\s+as\s+(?:not\s+materialized\s+|materialized\s+)?\(/gi)].map(m=>m[1].toLowerCase()));
  for (const match of text.matchAll(relation)) {
    const name = match[2].toLowerCase();
    if (['select','lateral','set','if','on','the','update','case','current','information','unnest','jsonb_array_elements','pg_catalog'].includes(name) || ctes.has(name)) continue;
    sql.push({path, line: line + text.slice(0,match.index).split('\n').length-1, operation: match[1].toUpperCase().replace(/\s+/g,' '), name});
  }
}
const fileSet = files(join(source,'server')).filter(f=>/\.(?:tsx?|m?js|sql)$/.test(f)&&!f.endsWith('.d.mts'));
for (const f of fileSet) {
  const path=relative(source,f).replaceAll('\\','/'), body=readFileSync(f,'utf8');
  inventory.push({path,sha256:createHash('sha256').update(body).digest('hex')});
  if(f.endsWith('.sql')) {scan(body,path,1);continue;}
  const tree=ts.createSourceFile(f,body,ts.ScriptTarget.Latest,true);
  function visit(n) {
    const template=ts.isTemplateExpression(n), literal=ts.isStringLiteralLike(n), regex=n.kind===ts.SyntaxKind.RegularExpressionLiteral;
    if(template||literal||regex){
      const value=template||regex?n.getText(tree):n.text, line=1+tree.getLineAndCharacterOfPosition(n.getStart(tree)).line;
      if (/(?:^|\/)api\//.test(value.replaceAll('\\/','/')) && value.length<650 && (path.startsWith('server/api/')||path.startsWith('server/candidates/'))) {
        let enclosing=n.parent;
        while(enclosing&&!ts.isIfStatement(enclosing)&&!ts.isVariableDeclaration(enclosing)&&!ts.isCallExpression(enclosing)) enclosing=enclosing.parent;
        const methods=enclosing?[...new Set([...enclosing.getText(tree).matchAll(/["'](GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)["']/g)].map(m=>m[1]))]:[];
        routes.push({path,line,expression:value,methods,methodReview:methods.length===0});
      }
      if(!regex&&/\b(?:select|from|join|insert|update|delete|truncate|create\s+table|alter\s+table|references)\b/i.test(value)) {
        scan(value,path,line);
        if(template) dynamic.push({path,line,expressions:n.templateSpans.map(s=>s.expression.getText(tree).slice(0,200))});
      }
    }
    ts.forEachChild(n,visit);
  }
  visit(tree);
}
function save(name, items){ writeFileSync(join(target,name),JSON.stringify(items,null,2)+'\n'); }
save('server-files.json',inventory);save('route-candidates.json',routes);save('sql-references.json',sql);save('dynamic-sql.json',dynamic);
console.log(JSON.stringify({files:inventory.length,routeExpressions:routes.length,sqlReferences:sql.length,dynamicFragments:dynamic.length}));
