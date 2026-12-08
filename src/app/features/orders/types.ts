export type ApiOrderItem = {
  id: string;
  product_id?: string | null;
  variant_id?: string | null;
  store_id?: string | null;
  fulfillment_id?: string | null;
  product_name: string;
  product_image?: string | null;
  sku?: string | null;
  // Name of the chosen variant (e.g. "极夜黑 / S"), as the buyer saw it.
  variant_name?: string | null;
  unit_price: number;
  quantity: number;
  customization?: Record<string, unknown>;
  line_total: number;
  price_version?: string | null;
  inventory_restored_at?: string | null;
};

export type OrderFulfillmentStatus = "pending_payment" | "paid" | "processing" | "shipped" | "completed" | "cancelled" | "refunded";

export type ApiOrderFulfillment = {
  id: string;
  order_id: string;
  store_id: string;
  store_name: string;
  status: OrderFulfillmentStatus;
  subtotal: number;
  tracking_carrier?: string | null;
  tracking_no?: string | null;
  merchant_note?: string | null;
  processing_at?: string | null;
  shipped_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  refunded_at?: string | null;
  status_updated_by?: string | null;
  created_at: string;
  updated_at?: string;
  order_items?: ApiOrderItem[];
  orders?: {
    id: string;
    order_no: string;
    user_id: string;
    note?: string;
    currency?: string;
    payment_status: "unpaid" | "paid" | "refunding" | "refunded" | "failed";
    created_at: string;
    addresses?: OrderAddressSnapshot | null;
  } | null;
};

export type OrderAddressSnapshot = {
  recipient: string;
  phone: string;
  province?: string;
  city?: string;
  district?: string;
  detail: string;
};

export type ApiOrder = {
  id: string;
  order_no: string;
  user_id?: string;
  address_id?: string | null;
  status: OrderFulfillmentStatus;
  payment_status: "unpaid" | "paid" | "refunding" | "refunded" | "failed";
  subtotal: number;
  shipping_fee: number;
  discount: number;
  total: number;
  currency: string;
  note?: string;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at?: string;
  paid_at?: string | null;
  processing_at?: string | null;
  shipped_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  refunded_at?: string | null;
  tracking_carrier?: string | null;
  tracking_no?: string | null;
  admin_note?: string | null;
  status_updated_by?: string | null;
  addresses?: OrderAddressSnapshot | null;
  order_items: ApiOrderItem[];
  order_fulfillments?: ApiOrderFulfillment[];
};

export type ApiOrderSummary = {
  id: string;
  order_no: string;
  status: OrderFulfillmentStatus;
  payment_status: ApiOrder["payment_status"];
  total: number;
  currency: string;
  item_count: number;
  first_item: {
    product_name: string;
    product_image: string | null;
  } | null;
  created_at: string;
  updated_at: string;
};

export type AdminOrderQueueItem = Pick<ApiOrder, "id" | "order_no" | "status" | "payment_status" | "total" | "currency" | "created_at" | "updated_at"> & {
  item_count: number;
  fulfillment_count: number;
  first_item_name?: string | null;
  store_names?: string | null;
  buyer_name?: string | null;
  has_customization?: boolean;
  tracking_carrier?: string | null;
  tracking_no?: string | null;
  open_after_sale_status?: string | null;
};

export type MerchantFulfillmentQueueItem = Pick<ApiOrderFulfillment, "id" | "order_id" | "status" | "subtotal" | "created_at" | "updated_at"> & {
  order_no: string;
  currency: string;
  item_count: number;
  order_created_at: string;
  first_product_name?: string | null;
  first_product_image?: string | null;
  has_customization?: boolean;
  buyer_name?: string | null;
  tracking_carrier?: string | null;
  tracking_no?: string | null;
  shipped_at?: string | null;
  open_after_sale_id?: string | null;
  open_after_sale_status?: string | null;
  open_after_sale_type?: string | null;
};

export type OrderQueuePage<T> = {
  items: T[];
  next_cursor: string | null;
  has_more: boolean;
  // Every order per status, when the server reports it.
  counts?: Record<string, number>;
};

export type CreateOrderCommand = {
  items: Array<{
    product_id: string;
    variant_id?: string | null;
    quantity: number;
    expected_price_version: string;
    customization?: Record<string, unknown>;
  }>;
  addressId?: string;
  expected_cart_version: string;
  note?: string;
};

export type CheckoutPreflight = {
  ready: boolean;
  checked_at: string;
  cart_version: string;
  currency: string;
  subtotal: number;
  shipping_fee: number;
  total: number;
  lines: Array<{
    line_key: string;
    product_id: string;
    variant_id?: string | null;
    status: "ready" | "blocked";
    code?: string | null;
    message?: string | null;
    quantity: number;
    unit_price?: number | null;
    line_total?: number | null;
    price_version?: string | null;
  }>;
};

export type OrderSubmissionIntent = {
  idempotency_key: string;
  session_binding_id: string;
  status: "prepared" | "submitted" | "resolved" | "consumed" | "expired" | "failed";
  order_id: string | null;
  failure_code: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
};

export type AdminOrderStatus = ApiOrder["status"] | "all";
export type AdminOrderAction = "start_processing" | "ship" | "complete" | "cancel";
export type MerchantOrderStatus = Exclude<OrderFulfillmentStatus, "pending_payment"> | "all";
export type MerchantOrderAction = "start_processing" | "ship" | "update_tracking";
