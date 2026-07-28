import type { ProductItem } from "../catalog/viewModel";

export type CreatedProductPayload = {
  item: ProductItem;
  generationId?: string;
  aiMode?: "live" | "demo";
  attrs: {
    style?: string;
    material?: string;
    color?: string;
    accent?: string;
    size?: string;
    position?: string;
    engraving?: string;
    view?: string;
    prompt?: string;
    reference?: string;
  };
};

export type DesignSelection = {
  id: number;
  label: string;
  style: string;
  material: string;
  price: string;
  score: number;
  desc: string;
  img: string;
};
