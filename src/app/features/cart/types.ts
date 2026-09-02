export type ApiCartItem = {
  id: string;
  product_id: string;
  variant_id?: string | null;
  quantity: number;
  customization?: Record<string, unknown>;
  products?: {
    id:string;
    name:string;
    cover_url:string|null;
    base_price:number;
    currency:string;
    price_version:string;
  };
  created_at?: string;
  updated_at?: string;
};

export type AddCartItemCommand = {
  productId: string;
  variantId?: string;
  quantity?: number;
  customization?: Record<string, unknown>;
};

export type UpdateCartItemCommand = {
  quantity: number;
  customization?: Record<string, unknown>;
};

export type CartLineState = {
  key: string;
  productId: number;
  variantId?: string;
  quantity: number;
  remoteCartId?: string;
  remoteUpdatedAt?: string;
};
