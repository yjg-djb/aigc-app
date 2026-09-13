import { useState } from "react";
import { apiRequest } from "../../services/httpClient";
import { PolicyReviewList } from "./PolicyReviewList";

export function PolicyEditor() {
  const [collection, setCollection] = useState<"brands" | "licenses">("brands");
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [command, setCommand] = useState<{ resource_id: string; idempotency_key: string }>(() => ({ resource_id: crypto.randomUUID(), idempotency_key: crypto.randomUUID() }));
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = event.currentTarget; const fields = new FormData(form);
    const text = (key: string) => String(fields.get(key) || "").trim();
    const list = (key: string) => text(key).split(",").map(item => item.trim()).filter(Boolean);
    setBusy(true); setNotice("");
    try {
      const body = collection === "brands" ? { name: text("name"), owner_entity_name: text("owner_entity_name"), owner_store_id: text("store_id") } : {
        ip_name: text("ip_name"), licensor_name: text("licensor_name"), licensee_store_id: text("store_id"), brand_id: text("brand_id") || null,
        starts_at: new Date(text("starts_at")).toISOString(), expires_at: new Date(text("expires_at")).toISOString(),
        territories: list("territories"), channels: list("channels"), category_ids: list("category_ids"),
        evidence_object_path: text("evidence_object_path"), license_reference: text("license_reference"),
      };
      await apiRequest(`/api/admin/policy-governance/${collection}`, { method: "POST", body: JSON.stringify({ ...body, ...command, reason: text("reason") }) });
      setNotice("已保存，请在下方登记列表核对后审核启用。授权有效期及范围由服务端执行。");
      setRevision(value => value + 1);
      setCommand({ resource_id: crypto.randomUUID(), idempotency_key: crypto.randomUUID() }); form.reset();
    } catch (e) { setNotice(e instanceof Error ? e.message : "保存失败，请重试"); }
    finally { setBusy(false); }
  };
  const field = (name: string, label: string, required = true, type = "text") => <label className="block text-sm font-medium">{label}<input name={name} type={type} required={required} maxLength={name === "evidence_object_path" ? 500 : 200} className="mt-2 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-normal" /></label>;
  return <section className="max-w-3xl"><h2 className="text-2xl font-bold">品牌与 IP 授权登记</h2><p className="my-4 text-sm leading-6 text-slate-600">登记权利来源、授权店铺和有效期。商品绑定授权后，APP 商品读取和交易仍按现有服务端规则校验。素材证据使用已上传的私有对象路径。</p>
    <label className="block text-sm font-medium">登记类型<select disabled={busy} value={collection} onChange={event => { setCollection(event.target.value as "brands" | "licenses"); setNotice(""); setCommand({ resource_id: crypto.randomUUID(), idempotency_key: crypto.randomUUID() }); }} className="my-2 block min-h-11 rounded-lg border bg-white px-3"><option value="brands">品牌</option><option value="licenses">IP 授权</option></select></label>
    <form key={collection} onSubmit={event => void submit(event)} className="mt-5 space-y-5"><fieldset disabled={busy} className="space-y-5">
      {collection === "brands" ? <>{field("name", "品牌名称")}{field("owner_entity_name", "权利主体")}</> : <>{field("ip_name", "IP 名称")}{field("licensor_name", "授权主体")}{field("brand_id", "关联品牌 ID（可选）", false)}</>}
      {field("store_id", collection === "brands" ? "权利店铺 ID" : "被授权店铺 ID")}
      {collection === "licenses" && <><div className="grid gap-5 sm:grid-cols-2">{field("starts_at", "授权开始（本地时间）", true, "datetime-local")}{field("expires_at", "授权到期（本地时间）", true, "datetime-local")}</div>{field("license_reference", "授权合同或证明编号")}{field("evidence_object_path", "私有授权证据对象路径")}{field("territories", "授权地区（逗号分隔）")}{field("channels", "可见渠道（逗号分隔，市场使用 marketplace）")}{field("category_ids", "限制商品分类 ID（逗号分隔，留空为所有分类）", false)}</>}
      {field("reason", "操作原因（至少 4 个字符）")}
      <button disabled={busy} className="min-h-11 rounded-lg bg-slate-900 px-6 text-white disabled:opacity-50">{busy ? "正在保存…" : "保存待审核登记"}</button>
    </fieldset></form>{notice && <p role="status" className="mt-5 rounded-lg bg-slate-100 p-4 text-sm leading-6">{notice}</p>}
    <PolicyReviewList key={`${collection}:${revision}`} collection={collection} />
  </section>;
}
