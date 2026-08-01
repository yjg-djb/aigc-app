import crypto from "node:crypto";

import { configured } from "../config.mjs";
import { readLocalDb, supabaseRequest } from "../repositories/data.mjs";

function eventType(previousStock, newStock) {
  if (previousStock === null || previousStock === undefined) return "initial";
  if (newStock === null || newStock === undefined) return "deleted";
  return Number(newStock) >= Number(previousStock) ? "increase" : "decrease";
}

export function appendLocalInventoryMovement(db, {
  variant,
  product,
  previousStock,
  newStock,
  source = "manual",
  reason = null,
  referenceType = null,
  referenceId = null,
  createdBy = null,
}) {
  if (!variant || !product || (previousStock !== null && previousStock !== undefined && newStock !== null && newStock !== undefined && Number(previousStock) === Number(newStock))) return null;
  const movement = {
    id:crypto.randomUUID(),
    store_id:product.store_id,
    product_id:product.id,
    variant_id:variant.id,
    event_type:eventType(previousStock, newStock),
    previous_stock:previousStock === null || previousStock === undefined ? null : Number(previousStock),
    new_stock:newStock === null || newStock === undefined ? null : Number(newStock),
    delta:Number(newStock || 0) - Number(previousStock || 0),
    source,
    reason,
    reference_type:referenceType,
    reference_id:referenceId,
    created_by:createdBy,
    metadata:{ sku:variant.sku || null, variant_name:variant.name, product_name:product.name },
    created_at:new Date().toISOString(),
  };
  db.inventoryMovements ||= [];
  db.inventoryMovements.unshift(movement);
  db.inventoryMovements = db.inventoryMovements.slice(0, 5000);
  return movement;
}

async function readStoreInventory(storeId) {
  if (configured.database) {
    const products = await supabaseRequest("products", {
      query:`?select=id,name,sku,status,store_id&store_id=eq.${encodeURIComponent(storeId)}&order=created_at.desc`,
    }) || [];
    if (!products.length) return { products:[], variants:[] };
    const ids = products.map(item => encodeURIComponent(item.id)).join(",");
    const variants = await supabaseRequest("product_variants", {
      query:`?select=*&product_id=in.(${ids})&order=stock.asc,created_at.asc`,
    }) || [];
    return { products, variants };
  }
  const db = await readLocalDb();
  const products = db.products.filter(item => item.store_id === storeId);
  const ids = new Set(products.map(item => item.id));
  return { products, variants:db.productVariants.filter(item => ids.has(item.product_id)) };
}

export async function listInventoryAlerts(storeId) {
  const { products, variants } = await readStoreInventory(storeId);
  return buildInventoryAlertResult(products, variants);
}

export function buildInventoryAlertResult(products = [], variants = []) {
  const productById = new Map(products.map(item => [item.id, item]));
  const items = variants
    .map(variant => {
      const product = productById.get(variant.product_id);
      const stock = Number(variant.stock || 0);
      const threshold = Number.isInteger(Number(variant.low_stock_threshold)) ? Number(variant.low_stock_threshold) : 5;
      if (!product || product.status !== "active" || stock > threshold) return null;
      return {
        product_id:product.id,
        product_name:product.name,
        product_sku:product.sku || null,
        product_status:product.status,
        variant_id:variant.id,
        variant_name:variant.name,
        variant_sku:variant.sku || null,
        stock,
        low_stock_threshold:threshold,
        severity:stock === 0 ? "out_of_stock" : stock <= Math.max(1, Math.floor(threshold / 2)) ? "critical" : "low",
      };
    })
    .filter(Boolean)
    .sort((left, right) => left.stock - right.stock || left.product_name.localeCompare(right.product_name, "zh-CN"));
  return {
    summary:{
      total:items.length,
      out_of_stock:items.filter(item => item.stock === 0).length,
      critical:items.filter(item => item.severity === "critical").length,
      low:items.filter(item => item.severity === "low").length,
    },
    items,
  };
}

export async function listInventoryMovements(storeId, limit = 100) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 200));
  const { products, variants } = await readStoreInventory(storeId);
  const productById = new Map(products.map(item => [item.id, item]));
  const variantById = new Map(variants.map(item => [item.id, item]));
  const movements = configured.database
    ? await supabaseRequest("inventory_movements", {
        query:`?select=*&store_id=eq.${encodeURIComponent(storeId)}&order=created_at.desc&limit=${safeLimit}`,
      }) || []
    : (await readLocalDb()).inventoryMovements
        .filter(item => item.store_id === storeId)
        .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)))
        .slice(0, safeLimit);
  return movements.map(movement => ({
    ...movement,
    product_name:productById.get(movement.product_id)?.name || movement.metadata?.product_name || "已删除商品",
    variant_name:variantById.get(movement.variant_id)?.name || movement.metadata?.variant_name || "已删除规格",
    variant_sku:variantById.get(movement.variant_id)?.sku || movement.metadata?.sku || null,
  }));
}
