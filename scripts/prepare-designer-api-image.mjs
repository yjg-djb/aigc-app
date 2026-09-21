import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
const git = (...args) => execFileSync('git', args, { maxBuffer: 16777216 });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
if (git('status', '--porcelain').toString().trim()) throw Error('CLEAN_SOURCE_REQUIRED');
const commit = git('rev-parse', 'HEAD').toString().trim();
const base = 'sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e', baseTag = 'ido-management-api:7b4a76a12a5a';
if (execFileSync('docker', ['image', 'inspect', baseTag, '--format', '{{.Id}}'], { encoding: 'utf8' }).trim() !== base) throw Error('BASE_IMAGE_CHANGED');
const parent = resolve('.tmp/business-release'); mkdirSync(parent, { recursive: true });
const directory = join(parent, 'designer-image-' + commit.slice(0, 12)); mkdirSync(directory);
const archive = join(directory, 'source.tar');
git('archive', '--format=tar', '--output=' + archive, commit, 'server', 'scripts/management-app-upgrade.mjs');
execFileSync('tar', ['-xf', archive, '-C', directory]);
const paths = git('ls-tree', '-r', '--name-only', commit, 'server', 'scripts/management-app-upgrade.mjs').toString().trim().split('\n');
const files = paths.map(path => { const bytes = readFileSync(join(directory, path)); return { path, bytes: bytes.length, sha256: sha(bytes) }; });
const manifest = JSON.stringify({ format: 'ido-designer-image-v1', sourceCommit: commit, baseImage: base, files });
writeFileSync(join(directory, 'designer-source-manifest.json'), manifest);
const verifier = `import {readFile,readdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const m=JSON.parse(await readFile('/app/designer-source-manifest.json'));
for(const f of m.files){const b=await readFile('/app/'+f.path);if(b.length!==f.bytes||sha(b)!==f.sha256)throw Error('SOURCE_MISMATCH');}
const found=[];async function walk(p){for(const n of await readdir('/app/'+p)){const q=p+'/'+n,s=await lstat('/app/'+q);if(s.isSymbolicLink())throw Error('SOURCE_LINK');if(s.isDirectory())await walk(q);else found.push(q);}}
await walk('server');if(JSON.stringify(found.sort())!==JSON.stringify(m.files.map(f=>f.path).filter(p=>p.startsWith('server/')).sort()))throw Error('SOURCE_SET_MISMATCH');
const {designerOrderIntentsMigrations:migrations}=await import('./server/candidates/designer-order-intents-migrations.ts');
if(migrations.length!==127||migrations.at(-1).id!=='0138_designer_order_intents')throw Error('SCHEMA_MISMATCH');
await import('./server/candidates/agent-app-experience-entry.mjs');
const {designerDeploymentEnabled}=await import('./server/candidates/designer-deployment-profile.mjs');
if(designerDeploymentEnabled({})!==false)throw Error('DEFAULT_ADMISSION_CHANGED');
console.log(JSON.stringify({sourceCommit:m.sourceCommit,sourceFilesVerified:m.files.length,schema:migrations.at(-1).id,networkRequests:0,releaseReady:false}));
`;
writeFileSync(join(directory, 'verify-designer-image.mjs'), verifier);
writeFileSync(join(directory, '.dockerignore'), 'source.tar\n');
writeFileSync(join(directory, 'Dockerfile'), `FROM ${baseTag}
USER root
RUN rm -rf /app/server
COPY --chown=1000:1000 server /app/server
COPY --chown=1000:1000 scripts/management-app-upgrade.mjs /app/scripts/management-app-upgrade.mjs
COPY --chown=1000:1000 designer-source-manifest.json verify-designer-image.mjs /app/
LABEL org.opencontainers.image.revision="${commit}" io.ido.designer.base="${base}" io.ido.designer.source-manifest="${sha(manifest)}" io.ido.designer.scope="prepared-not-deployed"
USER 1000:1000
ENV APP_RELEASE_SHA=${commit} APP_SCHEMA_VERSION=0138_designer_order_intents
RUN node /app/verify-designer-image.mjs
CMD ["node","server/api/app-api.mjs"]
`);
console.log(JSON.stringify({ directory, tag: 'ido-designer-api:' + commit.slice(0, 12), sourceCommit: commit, manifestSha256: sha(manifest), files: files.length }));
