import { readFileSync, statSync } from 'node:fs';
import { createOidcRegistrationPlan, checkOidcRegistration } from '../registration/oidcRegistration.cjs';

const [command, environment, file, ...extra] = process.argv.slice(2);
try {
  if (command === 'draft' && !environment) console.log(JSON.stringify(createOidcRegistrationPlan(), null, 2));
  else if (command === 'check' && environment && file && extra.length === 0) {
    if (statSync(file).size > 65536) throw new Error('Export too large');
    const result = checkOidcRegistration(environment, JSON.parse(readFileSync(file, 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    if (!result.configurationMatches) process.exitCode = 1;
  } else throw new Error('Invalid command');
} catch {
  // Never echo JSON parser fragments, credentials, paths or the supplied export.
  console.error('Registration check rejected. Use: draft | check <development|release-evidence> <public-client.json>');
  process.exitCode = 1;
}
