import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import type { Database } from "../../server/core/database.ts";
import { createPostgresPhysicalCommercePaymentRepository } from "../../server/storage/postgres/physical-commerce-candidate-payment-repository.ts";
import { createPostgresWechatpayPrepayRepository } from "../../server/storage/postgres/wechatpay-prepay-repository.ts";
import { createPostgresAlipayOrderRepository } from "../../server/storage/postgres/alipay-order-repository.ts";
import { createPostgresWechatpayRefundCommandRepository } from "../../server/storage/postgres/wechatpay-refund-command-repository.ts";
import { createPostgresWechatpayRefundBusinessRepository } from "../../server/storage/postgres/wechatpay-refund-business-repository.ts";
import { createPostgresWechatpayRefundNotificationRepository } from "../../server/storage/postgres/wechatpay-refund-notification-repository.ts";
import { createPostgresWechatpayRefundOperationsRepository } from "../../server/storage/postgres/wechatpay-refund-operations-repository.ts";
import { createPostgresAlipayRefundCommandRepository } from "../../server/storage/postgres/alipay-refund-command-repository.ts";
import { createPostgresAlipayRefundBusinessRepository } from "../../server/storage/postgres/alipay-refund-business-repository.ts";
import { createPostgresAlipayRefundOperationsRepository } from "../../server/storage/postgres/alipay-refund-operations-repository.ts";
import { createPostgresPhysicalCommerceCandidateRepository } from "../../server/storage/postgres/physical-commerce-candidate-repository.ts";
import type { PhysicalCommerceRepositories } from "../../server/orchestration/physical-commerce-candidate.ts";
import { createPostgresPhysicalCommerceQueryClaim } from "../../server/storage/postgres/physical-commerce-candidate-query-repository.ts";

export function physicalCommerceRepositories(database: Database): PhysicalCommerceRepositories {
  return {
    platform: createPostgresPlatformGovernanceRepository(database),
    claimOriginalQueryJob: createPostgresPhysicalCommerceQueryClaim(database),
    payments: createPostgresPhysicalCommercePaymentRepository(database, { deploymentScope: "synthetic-physical-d", providerCode: "unconfigured" }),
    refundRouting: createPostgresPhysicalCommerceCandidateRepository(database),
    wechatpay: { payments: createPostgresWechatpayPrepayRepository(database), refunds: {
      commands: createPostgresWechatpayRefundCommandRepository(database), business: createPostgresWechatpayRefundBusinessRepository(database),
      notifications: createPostgresWechatpayRefundNotificationRepository(database), operations: createPostgresWechatpayRefundOperationsRepository(database),
    } },
    alipay: { payments: createPostgresAlipayOrderRepository(database), refunds: {
      commands: createPostgresAlipayRefundCommandRepository(database), business: createPostgresAlipayRefundBusinessRepository(database), operations: createPostgresAlipayRefundOperationsRepository(database),
    } },
  };
}
