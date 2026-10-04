from pathlib import Path
stage=Path(__file__).resolve().parent
s=(stage/'check-staged-types.cjs').read_text(encoding='utf-8')
start=s.index('const options = '); end=s.index('const host = ',start)
s=s[:start]+'''const configPath = path.join(actual, 'apps/mobile/tsconfig.json');
const config = ts.readConfigFile(configPath, ts.sys.readFile);
if (config.error) throw Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\\n'));
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath), { noEmit: true });
const options = parsed.options;
''' + s[end:]
s=s.replace('entries.map(name => path.join(actual, name)), options, host', 'parsed.fileNames, options, host')
(stage/'check-staged-mobile-types.cjs').write_text(s,encoding='utf-8')
runner=(stage/'run-staged.py').read_text(encoding='utf-8').replace("['types', 'lint', 'unit']", "['types', 'lint', 'unit', 'mobile-types']")
(stage/'run-staged.py').write_text(runner,encoding='utf-8')
