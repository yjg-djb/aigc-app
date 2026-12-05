export type CommerceOrderStatus =
  | "pending_payment"
  | "paid"
  | "processing"
  | "shipped"
  | "completed"
  | "cancelled"
  | "refunded";

export type CommercePaymentStatus = "unpaid" | "paid" | "refunding" | "refunded" | "failed";

export type CommerceAddress = {
  readonly id: string;
  readonly recipient: string;
  readonly phone: string;
  readonly province: string;
  readonly city: string;
  readonly district: string;
  readonly detail: string;
  readonly isDefault: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type CommerceAddressInput = Omit<CommerceAddress, "id" | "createdAt" | "updatedAt">;

export type CommerceCartItem = {
  readonly id: string;
  readonly productId: string;
  readonly variantId: string | null;
  readonly quantity: number;
  readonly customization: Readonly<Record<string, unknown>>;
  readonly product: {
    readonly id: string;
    readonly name: string;
    readonly coverUrl: string | null;
    readonly basePrice: number;
    readonly currency: string;
    readonly priceVersion: string;
    /** The chosen variant's display name (e.g. "极夜黑 · S"); absent from servers before creation-review-14. */
    readonly variantName?: string | null;
    readonly storeId?: string | null;
    readonly storeName?: string | null;
    readonly shippingFee?: number | null;
    readonly afterSalesSummary?: string | null;
    readonly customizable?: boolean;
    readonly available?: boolean;
    readonly stock?: number | null;
    readonly availabilityReason?: "product_or_store_unavailable" | "variant_required" | "variant_unavailable" | "out_of_stock" | "insufficient_stock" | null;
  } | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type CommerceCartSnapshot = {
  readonly items: readonly CommerceCartItem[];
  readonly version: string;
};

export type CommerceCartInput = {
  readonly productId: string;
  readonly variantId?: string | null;
  readonly quantity: number;
  readonly customization?: Readonly<Record<string, unknown>>;
  readonly expectedUpdatedAt?: string | null;
};

export type CommerceCheckoutLineInput = {
  readonly productId: string;
  readonly variantId?: string | null;
  readonly quantity: number;
  readonly expectedPriceVersion: string;
  readonly customization?: Readonly<Record<string, unknown>>;
};

export type CommerceCheckoutInput = {
  readonly items: readonly CommerceCheckoutLineInput[];
  readonly addressId: string;
  readonly expectedCartVersion: string | null;
  readonly source?: "direct";
  readonly note?: string;
};

export type CommerceCheckoutPreflight = {
  readonly ready: boolean;
  readonly checkedAt: string;
  readonly cartVersion: string | null;
  readonly currency: string;
  readonly subtotal: number;
  readonly shippingFee: number;
  readonly total: number;
  readonly lines: readonly {
    readonly key: string;
    readonly productId: string;
    readonly variantId: string | null;
    readonly status: "ready" | "blocked";
    readonly code: string | null;
    readonly message: string | null;
    readonly quantity: number;
    readonly unitPrice: number | null;
    readonly lineTotal: number | null;
    readonly priceVersion: string | null;
    readonly shippingFee: number | null;
  }[];
};

export type CommerceOrderSubmissionIntent = {
  readonly idempotencyKey: string;
  readonly sessionBindingId: string;
  readonly status: "prepared" | "submitted" | "resolved" | "consumed" | "expired" | "failed";
  readonly orderId: string | null;
  readonly failureCode: string | null;
  readonly expiresAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type CommerceOrderAddress = {
  readonly recipient: string;
  readonly phone: string;
  readonly province: string;
  readonly city: string;
  readonly district: string;
  readonly detail: string;
};

export type CommerceOrderItem = {
  readonly id: string;
  readonly productId: string | null;
  readonly variantId: string | null;
  readonly storeId: string | null;
  readonly fulfillmentId: string | null;
  readonly productName: string;
  readonly productImage: string | null;
  readonly sku: string | null;
  /** The variant's current display name; absent from servers before creation-review-14. */
  readonly variantName?: string | null;
  readonly unitPrice: number;
  readonly quantity: number;
  readonly customization: Readonly<Record<string, unknown>>;
  readonly lineTotal: number;
  readonly priceVersion: string | null;
};

export type CommerceOrderFulfillment = {
  readonly id: string;
  readonly orderId: string;
  readonly storeId: string;
  readonly storeName: string;
  readonly status: CommerceOrderStatus;
  readonly subtotal: number;
  readonly trackingCarrier: string | null;
  readonly trackingNumber: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type CommerceOrder = {
  readonly id: string;
  readonly number: string;
  readonly status: CommerceOrderStatus;
  readonly paymentStatus: CommercePaymentStatus;
  readonly subtotal: number;
  readonly shippingFee: number;
  readonly discount: number;
  readonly total: number;
  readonly currency: string;
  readonly note: string;
  readonly address: CommerceOrderAddress | null;
  readonly items: readonly CommerceOrderItem[];
  readonly fulfillments: readonly CommerceOrderFulfillment[];
  readonly trackingCarrier: string | null;
  readonly trackingNumber: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly paidAt: string | null;
  readonly processingAt: string | null;
  readonly shippedAt: string | null;
  readonly completedAt: string | null;
  readonly cancelledAt: string | null;
  readonly refundedAt: string | null;
  readonly paymentDueAt: string | null;
  readonly expiredAt: string | null;
};

export type CommerceOrderSummary = {
  readonly id: string;
  readonly number: string;
  readonly status: CommerceOrderStatus;
  readonly paymentStatus: CommercePaymentStatus;
  readonly total: number;
  readonly currency: string;
  readonly itemCount: number;
  readonly firstItem: {
    readonly productName: string;
    readonly productImage: string | null;
  } | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type CommerceOrderBucket = "all" | "pending_payment" | "pending_shipment" | "pending_receipt" | "completed";
export type CommerceOrderPage = {
  readonly items: readonly CommerceOrderSummary[];
  readonly nextCursor: string | null;
  /** Account-wide counts per bucket (creation-review-14 servers); absent from older servers. */
  readonly counts?: Readonly<Record<CommerceOrderBucket, number>>;
  /** True when the server applied the requested status and query (older servers ignore them). */
  readonly filtered?: boolean;
};
