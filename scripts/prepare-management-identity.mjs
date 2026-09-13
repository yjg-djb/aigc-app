import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createManagementIdentityPackage, probeManagementIdentityPackage } from './management-identity-package.mjs';

// Explicit public inputs; no .env loading, login, migration, remote import or activation.
try {
  const [mode, input, output, ...extra] = process.argv.slice(2);
  if (!['--prepare','--probe'].includes(mode) || !input || extra.length || (mode==='--prepare' ? !output : output))
    throw Error('USAGE: --prepare public-input.json new-output-directory OR --probe public-input.json');
  const bytes=await readFile(input);
  if(bytes.length>8192)throw Error('PUBLIC_INPUT_TOO_LARGE');
  const pack=await createManagementIdentityPackage(JSON.parse(bytes.toString('utf8')));
  if(mode==='--probe'){
    const report=await probeManagementIdentityPackage(pack);
    console.log(JSON.stringify(report,null,2));if(!report.ready)process.exitCode=1;
  } else {
    const directory=resolve(output);
    await mkdir(directory); // A new directory only; never overwrite an existing identity package.
    for(const realm of pack.realms)await writeFile(join(directory,`${realm.realm}-realm.json`),JSON.stringify(realm,null,2)+'\n',{flag:'wx'});
    const env=value=>Object.entries(value).map(([key,item])=>`${key}=${item}`).join('\n')+'\n';
    await writeFile(join(directory,'api.identity.env'),env(pack.apiEnvironment),{flag:'wx'});
    await writeFile(join(directory,'web.identity.env'),env(pack.webEnvironment),{flag:'wx'});
    await writeFile(join(directory,'review.json'),JSON.stringify(pack,null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({prepared:true,directory,deploymentReady:false,remoteWrites:0},null,2));
  }
} catch(error){
  // Do not reflect user-supplied files, URLs, remote error bodies or credentials.
  console.error(error instanceof Error && error.message.startsWith('USAGE:') ? error.message : 'MANAGEMENT_IDENTITY_PREPARATION_FAILED');
  process.exitCode=1;
}
