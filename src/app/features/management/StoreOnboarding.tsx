import { useRef, useState } from "react";
import type { StoreApplicationInput } from "../merchant/types";
import { submitStoreOnboarding, type StoreOnboardingState } from "./storeOnboardingApi";
import { uploadStoreLicenseFile } from "./trustApi";
import { PrivateTrustImage } from "./PrivateTrustImage";
import { Check, Clock3, ShieldCheck, Store as StoreIcon, Upload } from "lucide-react";
import "./management-auth.css";

const categories = ["珠宝饰品", "服装鞋帽", "户外运动", "汽车用品", "电子配件", "箱包皮具", "礼物定制", "家居生活"];
export function StoreOnboarding({ initial, onRefresh }: { initial: StoreOnboardingState; onRefresh: () => void }) {
  const [state, setState] = useState(initial), [busy, setBusy] = useState(false), [uploadingLicense, setUploadingLicense] = useState(false), [error, setError] = useState("");
  const store = state.store;
  const initialEntityType =
    store?.application?.entity_type === "company"
      ? "company"
      : store?.application?.entity_type === "individual"
        ? "individual"
        : "sole_proprietor";
  const [form, setForm] = useState<StoreApplicationInput>({
    name: store?.name ?? "", store_type: store?.store_type ?? "merchant", logo_url: store?.logo_url ?? "", description: store?.description ?? "",
    entity_type: initialEntityType, entity_name: store?.application?.entity_name ?? "", contact_name: store?.application?.contact_name ?? "",
    contact_phone: store?.application?.contact_phone ?? "", product_categories: store?.application?.product_categories ?? [],
    credit_code: store?.application?.credit_code ?? "",
    legal_rep_name: store?.application?.legal_rep_name ?? "",
    license_file_id: store?.application?.license_file_id ?? "",
    accept_agreement: false,
  });
  const intent = useRef<{ signature: string; key: string } | null>(null);
  const canEdit = !store || store.status === "draft" || store.status === "rejected";
  const field = <K extends keyof StoreApplicationInput>(key: K, value: StoreApplicationInput[K]) => setForm(current => ({ ...current, [key]: value }));
  const uploadLicense = async (file: File | undefined) => {
    if (!file || uploadingLicense || busy) return;
    setUploadingLicense(true);
    setError("");
    try {
      const uploaded = await uploadStoreLicenseFile(file);
      field("license_file_id", uploaded.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "营业执照上传失败，请重试。");
    } finally {
      setUploadingLicense(false);
    }
  };
  const submit = async () => {
    if (busy || !canEdit) return;
    if (!form.product_categories.length || !form.accept_agreement) { setError("请选择经营类目，并确认入驻说明。"); return; }
    const creditCode = (form.credit_code || "").trim().toUpperCase();
    if (creditCode && !/^[0-9A-HJ-NPQRTUWXY]{18}$/.test(creditCode)) {
      setError("统一社会信用代码格式不正确，请填写 18 位大写字母与数字组合，或留空待审核补充。");
      return;
    }
    const payload: StoreApplicationInput = {
      ...form,
      ...(creditCode ? { credit_code: creditCode } : { credit_code: undefined }),
      ...(form.legal_rep_name?.trim() ? { legal_rep_name: form.legal_rep_name.trim() } : { legal_rep_name: undefined }),
      ...(form.license_file_id?.trim() ? { license_file_id: form.license_file_id.trim() } : { license_file_id: undefined }),
    };
    const signature = JSON.stringify([payload, state.revision]);
    if (intent.current?.signature !== signature) intent.current = { signature, key: crypto.randomUUID() };
    setBusy(true); setError("");
    try { setState(await submitStoreOnboarding(payload, state.revision, intent.current.key)); intent.current = null; }
    catch (e) { setError(e instanceof Error ? e.message : "提交未完成，请重试。"); }
    finally { setBusy(false); }
  };
  const control = "min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base disabled:bg-slate-100";
  const button = "min-h-12 rounded-xl px-5 py-3 font-medium disabled:opacity-50";
  const textField = (key: "name" | "entity_name" | "contact_name" | "contact_phone", label: string, min: number, max: number) => <label className="block space-y-2"><span>{label}</span><input required minLength={min} maxLength={max} type={key === "contact_phone" ? "tel" : "text"} pattern={key === "contact_phone" ? "1[3-9][0-9]{9}" : undefined} autoComplete={key === "contact_phone" ? "tel-national" : key === "contact_name" ? "name" : "off"} disabled={busy} className={control} value={form[key]} onChange={e => field(key, e.target.value)} /></label>;
  const stage = canEdit ? 0 : store?.status === "pending" ? 1 : 2;
  return <section className="store-onboarding mx-auto max-w-2xl space-y-6 rounded-2xl bg-white p-6 sm:p-8">
    <ol className="store-onboarding__progress" aria-label="店铺入驻进度">{["填写资料", "平台审核", "开通经营"].map((step, index) => <li key={step} aria-current={index === stage ? "step" : undefined} data-complete={index < stage}><span>{index < stage ? <Check size={14} aria-hidden="true" /> : index + 1}</span>{step}</li>)}</ol>
    {!canEdit && <div className="store-onboarding__status-icon">{store?.status === "pending" ? <Clock3 size={25} aria-hidden="true" /> : <StoreIcon size={25} aria-hidden="true" />}</div>}
    <div><h2 className="text-2xl font-bold">{canEdit ? store?.status === "rejected" ? "修改入驻申请" : "申请店铺入驻" : store?.status === "pending" ? "入驻申请审核中" : store?.status === "disabled" ? "店铺已停用" : "店铺管理待授权"}</h2><p className="mt-3 leading-7 text-slate-600">{canEdit ? "商业店铺支持个体工商户与企业主体入驻。提交后等待平台审核并登记经营资质，审核通过并授权后即可管理商品和订单。" : store?.status === "pending" ? "申请已提交，无需重复注册或提交。可刷新查看审核结果。" : store?.status === "disabled" ? "请联系平台处理停用原因，恢复营业后再进入管理。" : "店铺已通过审核，管理权限尚未开通，请联系平台完成授权。"}</p></div>
    {canEdit && (
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-6 text-slate-600">
        <p className="flex items-center gap-1.5 font-semibold text-slate-800"><ShieldCheck size={14} aria-hidden="true" />商业店铺与个人创作者边界说明</p>
        <p className="mt-1">直接销售实物定制商品需使用「个体工商户」或「企业」营业执照入驻；如果您是个人原创设计师/创作者（暂不直接开店收款），请前往移动 APP「我的 → 账号中心 → 个人创作者认证」免费认证，无需营业执照。</p>
      </div>
    )}
    {store?.rejection_reason && <p className="rounded-xl bg-amber-50 p-4 leading-7">审核意见：{store.rejection_reason}</p>}
    {store?.status === "disabled" && store.suspension_reason && <p className="rounded-xl bg-amber-50 p-4">停用原因：{store.suspension_reason}</p>}
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-800">{error}</p>}
    {!canEdit && store && <div className="store-onboarding__summary"><span>申请店铺</span><strong>{store.name}</strong>{store.submitted_at && <><span>提交时间</span><span>{new Date(store.submitted_at).toLocaleString("zh-CN", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span></>}</div>}
    {canEdit && <form className="space-y-5" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <fieldset className="store-onboarding__group space-y-5"><legend>店铺信息</legend>
      {textField("name", "店铺名称", 2, 80)}
      <label className="block space-y-2"><span>店铺类型</span><select disabled={busy} className={control} value={form.store_type} onChange={e => field("store_type", e.target.value as StoreApplicationInput["store_type"])}><option value="merchant">商家店铺</option><option value="brand">品牌店铺</option><option value="creator">创作者店铺</option></select></label>
      <label className="block space-y-2"><span>店铺简介</span><textarea required minLength={4} maxLength={500} disabled={busy} className={control} rows={3} value={form.description} onChange={e => field("description", e.target.value)} /></label>
      <fieldset className="space-y-2"><legend>经营类目（可多选）</legend><div className="flex flex-wrap gap-2">{categories.map(category => <label key={category} className="flex min-h-12 items-center gap-2 rounded-xl border px-3"><input type="checkbox" disabled={busy} checked={form.product_categories.includes(category)} onChange={e => field("product_categories", e.target.checked ? [...form.product_categories, category] : form.product_categories.filter(v => v !== category))} />{category}</label>)}</div></fieldset>
      </fieldset><fieldset className="store-onboarding__group space-y-5"><legend>主体与营业资质</legend><label className="block space-y-2"><span>经营主体</span><select disabled={busy} className={control} value={form.entity_type} onChange={e => field("entity_type", e.target.value as StoreApplicationInput["entity_type"])}><option value="sole_proprietor">个体工商户</option><option value="company">企业</option>{form.entity_type === "individual" && <option value="individual">个人（旧版兼容）</option>}</select></label>
      {textField("entity_name", form.entity_type === "company" ? "企业名称" : "主体姓名", 2, 120)}
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block space-y-2">
          <span>统一社会信用代码（18 位，建议填写）</span>
          <input maxLength={18} disabled={busy} placeholder="如 91440300MA5DXXXXXX" className={`${control} font-mono uppercase`} value={form.credit_code || ""} onChange={e => field("credit_code", e.target.value.toUpperCase())} />
        </label>
        <label className="block space-y-2">
          <span>{form.entity_type === "company" ? "法定代表人姓名（选填）" : "经营者姓名（选填）"}</span>
          <input maxLength={60} disabled={busy} placeholder="与营业执照一致" className={control} value={form.legal_rep_name || ""} onChange={e => field("legal_rep_name", e.target.value)} />
        </label>
      </div>
      <div className="space-y-2">
        <span className="block text-sm font-medium text-slate-700">营业执照原件照片（私有加密上传，选填）</span>
        <div className="flex flex-wrap items-center gap-3">
          <label className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 ${uploadingLicense || busy ? "opacity-50" : ""}`}>
            <Upload size={15} aria-hidden="true" />
            {uploadingLicense ? "正在上传执照…" : form.license_file_id ? "重新上传营业执照" : "上传营业执照照片"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={uploadingLicense || busy}
              className="sr-only"
              onChange={e => {
                void uploadLicense(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          {form.license_file_id && (
            <button type="button" onClick={() => field("license_file_id", "")} className="text-xs font-medium text-slate-500 hover:text-slate-800">
              移除已上传执照
            </button>
          )}
        </div>
        {form.license_file_id && (
          <div className="pt-1">
            <PrivateTrustImage path={`/api/merchant/qualification-files/${form.license_file_id}/content`} label="营业执照" />
          </div>
        )}
        <p className="text-xs text-slate-500">支持 JPG/PNG/WebP（≤ 8MB），仅平台资质审核员通过鉴权通道查看，不会对外公开原图。</p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">{textField("contact_name", "联系人", 2, 60)}{textField("contact_phone", "联系手机号", 11, 11)}</div>
      </fieldset>
      <div className="rounded-xl bg-slate-50 p-4 leading-7 text-slate-600">入驻说明：请提交真实资料，并配合平台核验经营资质。审核期间不开放经营权限；如被驳回，可按审核意见修改后重新提交。</div>
      <label className="flex min-h-12 items-center gap-3"><input type="checkbox" required disabled={busy} checked={form.accept_agreement} onChange={e => field("accept_agreement", e.target.checked)} />我已阅读入驻说明，确认资料真实并同意审核。</label>
      <button disabled={busy || uploadingLicense} className={`${button} w-full bg-slate-900 text-white`}>{busy ? "正在提交…" : "提交入驻申请"}</button>
    </form>}
    {(store || error) && <button disabled={busy} className={`${button} border border-slate-300`} onClick={onRefresh}>刷新申请状态</button>}
  </section>;
}
