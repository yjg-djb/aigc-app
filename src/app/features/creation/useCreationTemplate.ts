import { useState } from "react";
import { productById } from "../../demo/fixtures/catalog";
import type { ProductItem } from "../catalog/viewModel";

export function useCreationTemplate(products: ProductItem[]) {
  const [selected, setSelected] = useState<ProductItem | null>(() => productById(53));
  const template = selected
    ? products.find(product => product.id === selected.id) ?? selected
    : null;

  return {
    template,
    clear: () => setSelected(null),
    select: (product: ProductItem) => setSelected(product),
  };
}
