import type { ProductImportSourceRow } from "../services/api";

export type ParsedProductImport = {
  sourceFormat: "json" | "csv";
  rows: ProductImportSourceRow[];
};

function parseCsvLine(line: string, rowNumber: number) {
  const values: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      values.push(value.trim());
      value = "";
    } else {
      value += character;
    }
  }
  if (quoted) throw new Error(`CSV 第 ${rowNumber} 行存在未闭合的引号`);
  values.push(value.trim());
  return values;
}

function csvRowToProduct(row: Record<string, string>) {
  const status = row.status || "draft";
  return {
    sku:row.sku,
    name:row.name,
    category:row.category,
    category_id:row.category_id || undefined,
    resource_type:row.resource_type || "product",
    description:row.description || "",
    cover_url:row.cover_url || "",
    gallery:[],
    base_price:row.base_price,
    currency:row.currency || "CNY",
    customizable:String(row.customizable || "true").toLowerCase() !== "false",
    customization_schema:{},
    status,
    metadata:{
      material:row.material || "可选材质",
      size:row.size || "多规格",
      label:row.label || (status === "pending_review" ? "待审核" : "草稿"),
    },
  };
}

export function parseProductImportSource(text: string): ParsedProductImport {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("请先粘贴商品数据或选择导入文件");
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("JSON 格式不正确，请检查逗号、引号和括号");
    }
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && "items" in parsed
        ? (parsed as { items?: unknown }).items
        : null;
    if (!Array.isArray(items)) throw new Error("JSON 需要是商品数组，或包含 items 数组");
    return {
      sourceFormat:"json",
      rows:items.map((data, index) => ({
        source_row:index + 1,
        data:data && typeof data === "object" && !Array.isArray(data)
          ? data as Record<string, unknown>
          : { value:data },
      })),
    };
  }

  const lines = trimmed.split(/\r?\n/).filter(line => line.trim());
  if (lines.length < 2) throw new Error("CSV 至少需要表头和一行商品");
  const headers = parseCsvLine(lines[0].replace(/^\uFEFF/, ""), 1).map(item => item.trim());
  const requiredHeaders = ["sku", "name", "category", "base_price"];
  const missing = requiredHeaders.filter(header => !headers.includes(header));
  if (missing.length) throw new Error(`CSV 缺少必需表头：${missing.join("、")}`);
  return {
    sourceFormat:"csv",
    rows:lines.slice(1).map((line, index) => {
      const sourceRow = index + 2;
      const values = parseCsvLine(line, sourceRow);
      const raw = Object.fromEntries(headers.map((header, column) => [header, values[column] ?? ""]));
      return { source_row:sourceRow, data:csvRowToProduct(raw) };
    }),
  };
}
