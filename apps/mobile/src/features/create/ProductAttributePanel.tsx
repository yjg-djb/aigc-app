import { useProductAttributes } from "./useProductAttributes.ts";
import { AttributePanel } from "./CreatePanels.tsx";
import { allAttributeGroups, selectProductAttribute, visibleBasicAttributes, type BasicAttributes } from "./productAttributes.ts";
import { productAttributeCopy as copy } from "../../shared/messages/productAttributes.ts";

export function ProductAttributePanel({ productId, title, value, onChange, onClose }: {
  productId: string; title: string; value: BasicAttributes; onChange: (value: BasicAttributes) => void; onClose: () => void;
}) {
  const { model, error, retry } = useProductAttributes(productId, true);
  return <AttributePanel title={title} value={model ? visibleBasicAttributes(model, value) : {}}
    groups={model ? allAttributeGroups(model) : []} status={error ?? (!model ? copy.loading : undefined)}
    onRetry={error ? retry : undefined}
    onChange={(key, option) => { if (model) onChange(selectProductAttribute(model, value, key, option)); }}
    onClose={onClose} />;
}
