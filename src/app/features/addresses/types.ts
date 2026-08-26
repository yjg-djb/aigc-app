export type ApiAddress = {
  id: string;
  recipient: string;
  phone: string;
  province?: string;
  city?: string;
  district?: string;
  detail: string;
  is_default?: boolean;
  created_at?: string;
  updated_at?: string;
};
