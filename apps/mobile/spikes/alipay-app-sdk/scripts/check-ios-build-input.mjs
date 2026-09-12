import { readFile } from 'node:fs/promises';
import config from '../app.config.mjs';
import { resolveSpikeConfiguration } from '../configuration.cjs';
import { assertIosBuildInput } from '../buildConfiguration.cjs';

try {
  const json = async name => JSON.parse(await readFile(new URL(`../${name}`, import.meta.url), 'utf8'));
  const [eas, input] = await Promise.all([json('eas.json'), json('spike.public.json')]);
  console.log(JSON.stringify(assertIosBuildInput(config, eas.build['alipay-ios-release'], resolveSpikeConfiguration(input))));
} catch {
  console.error('ALIPAY_IOS_BUILD_INPUT_NOT_READY');
  process.exitCode = 1;
}
