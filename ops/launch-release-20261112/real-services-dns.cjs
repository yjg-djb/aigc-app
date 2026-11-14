// Isolated-test transport only. All other DNS lookups retain normal behavior.
const dns = require('node:dns');
const lookup = dns.lookup.bind(dns);
const mapped = new Set(['staging.fcztcx.com', 'ido-ai-private-staging-34bcd682.oss-cn-shenzhen-internal.aliyuncs.com']);
dns.lookup = (host, ...args) => lookup(mapped.has(host) ? 'edge' : host, ...args);
