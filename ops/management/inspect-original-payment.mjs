// Executed inside the pinned API container. The host supplies one evidence-bound
// query via the placeholder; no IDs, credentials, raw response or signed request
// are printed. There is no database client or mutation capability in this file.
import { constants, createHash, createPublicKey, verify } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import { loadAlipayServerConfiguration } from '/app/server/candidates/alipay-server-configuration.ts';
import { createAlipayOrderQuery } from '/app/server/integrations/alipay-order-query.ts';
import { alipaySignedJson } from '/app/server/integrations/alipay-signed-json.ts';

const input = /* EVIDENCE_BOUND_INPUT */ null;
// Optional reviewed transport source is evaluated in this short-lived process,
// without replacing files or restarting the live API.
const transportSource = /* REVIEWED_TRANSPORT_SOURCE */ null;
const { createAlipayOrderQueryHttpTransport } = transportSource === null
  ? await import('/app/server/integrations/alipay-order-query-http.ts')
  : await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(transportSource)).toString('base64'));
let exchanges = 0;
const diagnostic = { responseReceived: false, signatureValid: false, code: null, subCode: null, tradeStatus: null };
const report = { format: 'ido-original-payment-query-inspection-v1', readOnly: true, databaseWrites: 0,
  paymentCreationCalls: 0, refundCalls: 0, evidenceMatched: true, diagnostic };
report.transportSourceSha256 = transportSource === null ? null : createHash('sha256').update(transportSource).digest('hex');
try {
  const configuration = loadAlipayServerConfiguration(process.env);
  if (!configuration || !input) throw Error('PAYMENT_INSPECTION_INPUT_MISSING');
  const options = configuration.options();
  const direct = createAlipayOrderQueryHttpTransport({ ...options, timeoutMs: 5000,
    fetcher: async (...args) => {
      if (++exchanges !== 1) throw Error('PAYMENT_INSPECTION_REPLAY_REFUSED');
      try {
        const response = await fetch(...args);
        diagnostic.httpStatus = response.status;
        diagnostic.directUrlMatched = response.url === 'https://openapi.alipay.com/gateway.do';
        diagnostic.redirected = response.redirected;
        const type = response.headers.get('content-type') ?? '';
        diagnostic.jsonContentTypeAccepted = /^application\/json(?:\s*;\s*charset=(?:utf-8|"utf-8"))?$/iu.test(type);
        diagnostic.contentTypeFamily = type.toLowerCase().startsWith('application/json') ? 'application/json'
          : type.toLowerCase().startsWith('text/html') ? 'text/html' : 'other';
        return response;
      } catch (error) {
        const code = error?.cause?.code;
        diagnostic.networkErrorCode = typeof code === 'string' && /^[A-Z0-9_]{1,80}$/u.test(code) ? code : 'NETWORK_REQUEST_FAILED';
        throw error;
      }
    } });
  const query = createAlipayOrderQuery({ ...options, transport: async (command, signal) => {
    const response = await direct(command, signal);
    diagnostic.responseReceived = true;
    diagnostic.responseSha256 = createHash('sha256').update(response.rawBody).digest('hex');
    const envelope = alipaySignedJson(response.rawBody, 'alipay_trade_query_response');
    const signature = envelope.sign;
    diagnostic.signatureValid = (envelope.signType === undefined || envelope.signType === 'RSA2')
      && typeof signature === 'string' && /^[A-Za-z0-9+/]{342}==$/u.test(signature)
      && verify('RSA-SHA256', envelope.signedBytes, { key: createPublicKey(options.alipayPublicKeyPem), padding: constants.RSA_PKCS1_PADDING }, Buffer.from(signature, 'base64'));
    const body = envelope.body;
    diagnostic.code = typeof body.code === 'string' && /^[0-9]{5}$/u.test(body.code) ? body.code : null;
    diagnostic.subCode = typeof body.sub_code === 'string' && /^[A-Z0-9_.]{1,80}$/u.test(body.sub_code) ? body.sub_code : null;
    diagnostic.tradeStatus = ['WAIT_BUYER_PAY', 'TRADE_SUCCESS', 'TRADE_FINISHED', 'TRADE_CLOSED'].includes(body.trade_status) ? body.trade_status : null;
    diagnostic.referenceMatches = body.out_trade_no === input.localPaymentId.replaceAll('-', '');
    return response;
  } });
  const fact = await query.queryPayment(input);
  report.result = fact.status;
  report.signatureVerifiedFact = fact.signatureVerified;
} catch (error) {
  report.result = 'unconfirmed';
  report.errorCode = typeof error?.code === 'string' && /^[A-Z0-9_]{1,100}$/u.test(error.code) ? error.code : 'PAYMENT_INSPECTION_FAILED';
}
report.queryExchanges = exchanges;
console.log(JSON.stringify(report));
