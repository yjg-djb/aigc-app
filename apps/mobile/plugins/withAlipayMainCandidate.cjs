const { withInfoPlist } = require('expo/config-plugins');
const { assertCandidateExpoConfig } = require('../config/alipay-main-candidate.cjs');

function configureInfoPlist(info, config) {
  const c = assertCandidateExpoConfig(config);
  const types = info.CFBundleURLTypes ?? [], queries = info.LSApplicationQueriesSchemes ?? [];
  // Expo's default setScheme runs before this mod in the full CLI pipeline. It emits
  // one unnamed entry containing root schemes followed by the exact bundle ID.
  const isExpoRootEntry = t => Object.keys(t).length === 1
    && JSON.stringify(t.CFBundleURLSchemes) === JSON.stringify([c.loginScheme, c.paymentScheme, c.bundleId]);
  if (!Array.isArray(types) || types.some(t => !t || !Array.isArray(t.CFBundleURLSchemes) || t.CFBundleURLSchemes.some(s => typeof s !== 'string'))
    || !Array.isArray(queries) || queries.some(q => typeof q !== 'string')
    || types.some(t => t.CFBundleURLSchemes.includes(c.paymentScheme)
      && !(t.CFBundleURLName === 'ido.alipay.payment' && JSON.stringify(t.CFBundleURLSchemes) === JSON.stringify([c.paymentScheme]))
      && !isExpoRootEntry(t))
    || (info.IdoAlipayCallbackScheme && info.IdoAlipayCallbackScheme !== c.paymentScheme)) throw new Error('ALIPAY_CALLBACK_CONFLICT');
  return { ...info, IdoAlipayCallbackScheme: c.paymentScheme, IdoAlipayCandidateId: c.id,
    ...(c.expiresAt ? { IdoAlipayCandidateExpiresAt: c.expiresAt } : {}),
    IdoAlipayCandidateEnvironment: c.environment,
    IdoAlipayCandidateProductionEligible: c.productionEligible === true,
    NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: false },
    LSApplicationQueriesSchemes: [...new Set([...queries, 'alipay', 'alipays'])],
    CFBundleURLTypes: [...types.filter(t => t.CFBundleURLName !== 'ido.alipay.payment')
      .map(t => isExpoRootEntry(t) ? { CFBundleURLSchemes: [c.loginScheme, c.bundleId] } : t),
      { CFBundleURLName: 'ido.alipay.payment', CFBundleURLSchemes: [c.paymentScheme] }],
  };
}
module.exports = config => { assertCandidateExpoConfig(config); return withInfoPlist(config, mod => {
  mod.modResults = configureInfoPlist(mod.modResults, config); return mod;
}); };
module.exports.configureInfoPlist = configureInfoPlist;
