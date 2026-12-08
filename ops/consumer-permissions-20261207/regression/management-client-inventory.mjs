import {createRequire} from "node:module";
import {readdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, join, relative, resolve} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

// Record literal call sites separately from wrappers whose URL or verb is chosen at runtime.
const source=resolve(process.argv[2]);
const here = resolve(process.argv[3]);
const ts=createRequire(join(source,"package.json"))("typescript");
const load=path=>import(pathToFileURL(join(source,path)).href);
const {managementBookScope}=await load("server/candidates/management-book-reader.ts");
const {storeFileScope}=await load("server/candidates/store-file-authority.ts");
const {alipayPublicRoute,genericRefundPath,genericRefundReadPath}=await load("server/candidates/alipay-accounting-channel.ts");
const {managementRequestDomain}=await load("server/engines/management-identity.ts");
const uuid="11111111-1111-4111-8111-111111111111";
const found=new Map(),manual=[];
function files(path){
  return readdirSync(path,{withFileTypes:true}).flatMap(entry=>{
    const name=join(path,entry.name);
    return entry.isDirectory()?files(name):/\.[jt]sx?$/.test(name)&&!/[._-](test|spec)\./.test(name)?[name]:[];
  });
}
function pathOf(node,constants=new Map(),seen=new Set()){
  if(ts.isIdentifier(node)&&constants.has(node.text)&&!seen.has(node.text)){
    return pathOf(constants.get(node.text),constants,new Set([...seen,node.text]));
  }
  if(ts.isStringLiteralLike(node))return node.text;
  if(ts.isTemplateExpression(node))return node.head.text+node.templateSpans.map(s=>{
    const expr=s.expression;
    if(ts.isConditionalExpression(expr)&&[expr.whenTrue,expr.whenFalse].every(v=>{const value=pathOf(v);return value===""||value?.startsWith("?");}))return "?"+s.literal.text;
    return "{dynamic}"+s.literal.text;
  }).join("");
  return null;
}
for(const file of files(join(source,"src","app"))){
  const tree=ts.createSourceFile(file,readFileSync(file,"utf8"),ts.ScriptTarget.Latest,true);
  const constants=new Map(),ambiguous=new Set();
  function collect(node){
    if(ts.isVariableDeclaration(node)&&ts.isIdentifier(node.name)&&node.initializer&&
      ts.isVariableDeclarationList(node.parent)&&(node.parent.flags&ts.NodeFlags.Const)){
      const name=node.name.text;
      if(constants.has(name))ambiguous.add(name);
      constants.set(name,node.initializer);
    }
    ts.forEachChild(node,collect);
  }
  collect(tree);
  for(const name of ambiguous)constants.delete(name);
  const visit=node=>{
    if(ts.isCallExpression(node)&&node.arguments.length){
      const first=node.arguments[0], path=pathOf(first,constants)?.split("?")[0];
      if(path?.startsWith("/api/")){
        const name=node.expression.getText(tree), options=node.arguments[1];
        const direct=["apiRequest","apiRequestWithMetadata","request","fetch"].includes(name);
        const knownGet=["useManagementPage","requestPrivateImage"].includes(name);
        const crowdfundInit=file.endsWith(join("crowdfunding","api.ts")) && options && ts.isCallExpression(options) && options.expression.getText(tree)==="json";
        const methodProp=options&&ts.isObjectLiteralExpression(options)?options.properties.find(p=>p.name?.getText(tree)==="method"):null;
        const spread=options&&ts.isObjectLiteralExpression(options)&&options.properties.some(ts.isSpreadAssignment);
        const verb=knownGet?"GET":crowdfundInit?pathOf(options.arguments[0]):methodProp&&ts.isPropertyAssignment(methodProp)?pathOf(methodProp.initializer):direct&&!spread&&(!options||ts.isObjectLiteralExpression(options))?"GET":null;
        const location={file:relative(source,file).replaceAll("\\","/"),line:tree.getLineAndCharacterOfPosition(first.getStart(tree)).line+1,helper:name};
        // A resource type or action is a word in the URL. A UUID there selects no route.
        const samples=path.endsWith("/merchant/crowdfunding/{dynamic}/{dynamic}")
          ? ["submit","withdraw","end"].map(action=>path.replace("{dynamic}",uuid).replace("{dynamic}",action))
          : path.includes("/content-cases/{dynamic}/{dynamic}")
            ? ["creation","comment"].map(kind=>path.replace("{dynamic}",kind).replace("{dynamic}",uuid))
            : [path.replace("/policy-governance/{dynamic}","/policy-governance/brands").replaceAll("{dynamic}",uuid)];
        const sample=samples[0];
        const domain=managementRequestDomain(sample,undefined,verb??"GET");
        if(domain&&verb){
          const key=verb+" "+path;
          const scopes=samples.map(url=>managementBookScope(verb,url));
          const entry=found.get(key)??{domain,method:verb,path,managementScope:scopes.every(scope=>scope===scopes[0])?scopes[0]:null,
            storeFileScope:storeFileScope(verb,sample),paymentPath:alipayPublicRoute(sample)||genericRefundPath.test(sample)||genericRefundReadPath.test(sample),callSites:[]};
          entry.callSites.push(location);
          found.set(key,entry);
        }else if(/\/api\/(?:admin|merchant|products)(?:\/|$)/.test(path)&&!verb&&!/\.(?:startsWith|includes|endsWith)$/.test(name))manual.push({path,...location});
      }
    }
    ts.forEachChild(node,visit);
  };
  visit(tree);
}
const routes=[...found.values()].sort((a,b)=>a.path.localeCompare(b.path)||a.method.localeCompare(b.method));
const classification={};
for(const route of routes){
  const deferred=route.path.startsWith("/api/admin/takeover-");
  const key=deferred?"deferred-takeover":route.managementScope?"management":route.storeFileScope?"store-file":route.paymentPath?"payment-path":"other-dispatch";
  classification[key]=(classification[key]??0)+1;
}
writeFileSync(join(here,"management-client-inventory.json"),JSON.stringify({classification,routes,unresolvedCalls:manual},null,2)+"\n");
console.log(JSON.stringify({uniqueDirect:routes.length,classification,unresolvedCalls:manual.length}));
