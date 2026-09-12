import { readFileSync, statSync } from 'node:fs';
import { runAlipayServicePreflight } from '../registration/servicePreflight.mjs';

const [file, ...extra] = process.argv.slice(2);
try {
  if (!file || extra.length || statSync(file).size > 65536) throw new Error('Invalid public configuration');
  const result = await runAlipayServicePreflight(JSON.parse(readFileSync(file, 'utf8')));
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'passed') process.exitCode = 2;
} catch {
  // Do not echo parser fragments, file paths, credentials, response bodies or connection errors.
  console.error(JSON.stringify({ status: 'blocked', code: 'PUBLIC_PAYMENT_PREFLIGHT_REJECTED' }));
  process.exitCode = 1;
}
