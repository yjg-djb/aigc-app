import { createPostgresPlatformGovernanceRepository } from "../storage/postgres/platform-governance-repository.ts";
import type { Database } from "../core/database.ts";
import type { AlipayPaymentCandidateOptions } from "../orchestration/alipay-payment-candidate.ts";
import { createAlipayPaymentCandidate } from "../orchestration/alipay-payment-candidate.ts";
import { createAlipayRefundCandidate } from "../orchestration/alipay-refund-candidate.ts";
import { createPhysicalCommerceCandidateScheduler } from "../orchestration/physical-commerce-candidate-scheduler.ts";
import { createPostgresPhysicalCommercePaymentRepository } from "../storage/postgres/physical-commerce-candidate-payment-repository.ts";
import { createPostgresPhysicalCommerceQueryClaim } from "../storage/postgres/physical-commerce-candidate-query-repository.ts";
import { createPostgresAlipayOrderRepository } from "../storage/postgres/alipay-order-repository.ts";
import { createPostgresAlipayRefundCommandRepository } from "../storage/postgres/alipay-refund-command-repository.ts";
import { createPostgresAlipayRefundBusinessRepository } from "../storage/postgres/alipay-refund-business-repository.ts";
import { createPostgresAlipayRefundOperationsRepository } from "../storage/postgres/alipay-refund-operations-repository.ts";
import { createAlipayPaymentCandidateRoutes } from "../api/routes/alipay-payment-candidate-routes.ts";
import { createAlipayRefundCandidateRoutes } from "../api/routes/alipay-refund-candidate-routes.ts";
import { paymentError } from "../context/payment.ts";

import type { AfterSaleRefundActions } from "../orchestration/after-sales-service.ts";
import { createRefundFinanceAuthorizer } from "../orchestration/refund-finance-authorizer.ts";
import { captureAlipayRefundPolicy } from "../orchestration/alipay-refund-policy.ts";
import { afterSaleError, assertAfterSaleApprovedAmount, normalizeAfterSaleAction, requireAfterSaleUuid } from "../context/after-sales.ts";

type RouteDependencies = Parameters<typeof createAlipayPaymentCandidateRoutes>[0];
interface Options extends Omit<RouteDependencies, "candidate"> {
  readonly database: Database;
  readonly isolatedAccounting?: boolean;
  readonly merchant: Omit<AlipayPaymentCandidateOptions, "describeOrder">;
  readonly workerId: string;
  /** An isolated accounting process only accepts existing, active identities with an exact OIDC binding. */
  readonly verifyPrincipal?: ReturnType<typeof createPostgresPhysicalCommercePaymentRepository>["ensurePrincipal"];
  readonly pollMs?: number;
  readonly alerts: Parameters<typeof createPostgresPhysicalCommercePaymentRepository>[1];
  readonly maintenance?: Parameters<typeof createAlipayPaymentCandidate>[3];
}

/** The real PostgreSQL/HTTP assembly, shared by the API bootstrap and integration acceptance.
 * No implicit network work until startWorkers or an authenticated route. Never closes the host's DB. */
export function createAlipayServerRuntime(options: Options) {
  const original = createPostgresPhysicalCommercePaymentRepository(options.database, options.alerts, options.isolatedAccounting);
  const claim = createPostgresPhysicalCommerceQueryClaim(options.database);
  const scope = Object.freeze({ alipayAppId: options.merchant.appId, alipaySellerId: options.merchant.sellerId });
  const repository = { ...original,...(options.verifyPrincipal?{ensurePrincipal:options.verifyPrincipal}:{}), reserveIntent: original.reserveOriginalIntent,
    claimQueryJob: (worker: string, lease: number, providers: readonly string[]) => claim(worker, lease, providers, scope) };
  const payments = createAlipayPaymentCandidate(repository, createPostgresAlipayOrderRepository(options.database), {
    ...options.merchant, describeOrder: () => "服装商品订单",
  }, options.maintenance);
  const savedPlatform=createPostgresPlatformGovernanceRepository(options.database);
  const platform=options.verifyPrincipal?{...savedPlatform,ensurePrincipal:options.verifyPrincipal}:savedPlatform;
  const refundBusiness=createPostgresAlipayRefundBusinessRepository(options.database, options.isolatedAccounting);
  const refundReason="实物商品售后退款",refundPolicy=captureAlipayRefundPolicy(options.merchant,refundReason);
  const authorizeFinance=createRefundFinanceAuthorizer(platform);
  const refunds = createAlipayRefundCandidate({ platform, commands: createPostgresAlipayRefundCommandRepository(options.database, options.isolatedAccounting),
    business: refundBusiness, operations: createPostgresAlipayRefundOperationsRepository(options.database, options.isolatedAccounting),
  }, { ...options.merchant, reason: refundReason, workerId: options.workerId });
  const scheduler = createPhysicalCommerceCandidateScheduler({ payments: { alipay: payments }, refunds: { alipay: refunds },
    ...(options.maintenance ? { orders: options.maintenance } : {}) },
    { workerId: options.workerId, pollMs: options.pollMs ?? 5000 })!;
  const routes = [createAlipayPaymentCandidateRoutes({ ...options, candidate: payments }), createAlipayRefundCandidateRoutes({ ...options, candidate: refunds })];
  let stopping = false, started = false, failed = false;
  let running: Promise<void> | undefined, closing: Promise<void> | undefined;
  const probe = options.merchant.signingProvider?.check;
  let signerReady = !probe, probeRunning: Promise<void> | undefined, probeTimer: ReturnType<typeof setInterval> | undefined;
  function checkSigner() {
    if (!probe || probeRunning || stopping) return;
    probeRunning = Promise.resolve().then(() => probe()).then(() => { signerReady = true; }, () => { signerReady = false; }).finally(() => { probeRunning = undefined; });
  }
  const active = new Set<Promise<unknown>>();
  function track<T>(work:()=>Promise<T>):Promise<T>{
    const pending=Promise.resolve().then(work);active.add(pending);
    return pending.finally(()=>{active.delete(pending);});
  }
  function snapshot() {
    const state = scheduler.state;
    const stale = state.lastCycleAt === null || Date.now() - state.lastCycleAt > Math.max(30000, (options.pollMs ?? 5000) * 3);
    const workerReady = started && signerReady && !stopping && !failed && !stale && state.mode === "running" && state.lastCycle !== null &&
      state.lastCycle.results.every(result => result.status === "fulfilled");
    return Object.freeze({ configured: true, provider: "alipay", contract: "alipay-server-v1", workerReady, stopping });
  }
  const prepareAfterSaleAction=(...args:Parameters<AfterSaleRefundActions["prepare"]>)=>track(async()=>{
    const [principalInput,idValue,inputValue]=args;
    if(stopping)throw paymentError("支付宝服务正在停止",503,"ALIPAY_RUNTIME_STOPPING");
    const principal=Object.freeze({...principalInput,accountId:requireAfterSaleUuid(principalInput.accountId,"管理员")});
    const id=requireAfterSaleUuid(idValue,"售后单"),input=structuredClone(normalizeAfterSaleAction(inputValue,inputValue.idempotencyKey));
    assertAfterSaleApprovedAmount("platform",input);
    if(!["prepare_refund","retry_refund"].includes(input.action))throw afterSaleError("该操作不能创建退款命令",409,"REFUND_COMMAND_ACTION_INVALID");
    await authorizeFinance(principal,"manage");
    if(!refundBusiness.handlesAction||!refundBusiness.authorizeAction)throw paymentError("支付宝退款操作尚未配置",503,"ALIPAY_REFUND_ACTION_UNAVAILABLE");
    if(!await refundBusiness.handlesAction(principal.accountId,id,input))return false;
    // A confirmed other channel keeps its own availability. Once Alipay is
    // selected, failures cannot fall through to Stripe or a new refund key.
    if(!snapshot().workerReady)throw paymentError("支付宝后台任务尚未就绪",503,"ALIPAY_WORKER_NOT_READY");
    return refundBusiness.authorizeAction(principal.accountId,id,input,refundPolicy);
  });
  const refundActions=Object.freeze<AfterSaleRefundActions>({prepare:async(...args)=>Boolean(await prepareAfterSaleAction(...args))});
  return Object.freeze({
    snapshot,refundActions,prepareAfterSaleAction,
    startWorkers() {
      if (started || stopping) throw paymentError("支付宝运行状态不允许启动", 503, "ALIPAY_RUNTIME_START_REJECTED");
      started = true;
      checkSigner(); if (probe) probeTimer = setInterval(checkSigner, 5000);
      running = scheduler.start().catch(() => { failed = true; });
    },
    dispatch(context: Parameters<(typeof routes)[0]>[0]) {
      if (stopping) return Promise.reject(paymentError("支付宝服务正在停止", 503, "ALIPAY_RUNTIME_STOPPING"));
      return track(async () => {
        const { req, url } = context;
        // Read/recovery and verified notifications remain available during a worker outage.
        if (req.method === "POST" && (/^\/api\/orders\/[^/]+\/payment-intents$/u.test(url.pathname) ||
          /^\/api\/admin\/(after-sales\/[^/]+\/alipay-refund|alipay-refunds\/[^/]+\/recheck)$/u.test(url.pathname)) && !snapshot().workerReady) {
          throw paymentError("支付宝后台任务尚未就绪", 503, "ALIPAY_WORKER_NOT_READY");
        }
        for (const route of routes) if (await route(context)) return true;
        return false;
      });
    },
    stop() {
      if (closing) return closing;
      stopping = true;
      if (probeTimer) clearInterval(probeTimer);
      closing = (async () => {
        const workers = await Promise.allSettled([scheduler.stop(), running, probeRunning]);
        // A disconnected request may still be committing a verified fact. Drain before closing PostgreSQL.
        while (active.size) await Promise.allSettled([...active]);
        if (workers.some(result => result.status === "rejected")) throw paymentError("支付宝后台任务停止失败", 503, "ALIPAY_RUNTIME_STOP_FAILED");
      })();
      return closing;
    },
  });
}
