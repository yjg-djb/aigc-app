import { useEffect, useRef, useState } from "react";
import { Copy, FileCheck2, MapPin, ShieldCheck, Smartphone, Store, Upload } from "lucide-react";
import { managementLabel } from "./managementLabels";
import { getMerchantStore, updateMerchantStore } from "../merchant/api";
import { uploadProductImage } from "../catalog/api";
import type { MerchantStore, StoreReturnAddress } from "../merchant/types";
import { isOpenEndedExpiry, OPEN_ENDED_TERM, qualificationExpiry, qualificationStateLabel, storeQualification } from "./storeQualification";
import { listStoreRenewals, submitStoreRenewal, uploadStoreLicenseFile, type StoreQualificationRenewalRecord } from "./trustApi";
import { PrivateTrustImage } from "./PrivateTrustImage";

const EMPTY_RETURN_ADDRESS: StoreReturnAddress = {
  recipient: "",
  phone: "",
  province: "",
  city: "",
  district: "",
  detail: "",
};

const fieldCls = "mt-1.5 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[14px] text-slate-900 outline-none focus:border-slate-400";

export function StoreProfile({ store, onChanged }: { store: MerchantStore; onChanged: (store: MerchantStore) => void }) {
  const [name, setName] = useState(store.name);
  const [description, setDescription] = useState(store.description || "");
  const [logo, setLogo] = useState(store.logo_url || "");
  const [logoBroken, setLogoBroken] = useState(false);
  const [retAddr, setRetAddr] = useState<StoreReturnAddress>(() => ({
    ...EMPTY_RETURN_ADDRESS,
    ...(store.return_address ?? {}),
  }));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [renewals, setRenewals] = useState<StoreQualificationRenewalRecord[]>([]);
  const [renewalsError, setRenewalsError] = useState("");
  const [showAllRenewals, setShowAllRenewals] = useState(false);
  const [renewalOpen, setRenewalOpen] = useState(false);
  const [renewalEntityType, setRenewalEntityType] = useState<"company" | "sole_proprietor">("sole_proprietor");
  const [renewalEntityName, setRenewalEntityName] = useState(store.name);
  const [renewalCreditCode, setRenewalCreditCode] = useState("");
  const [renewalLegalRep, setRenewalLegalRep] = useState("");
  const minRenewalDate = (() => {
    const tomorrow = new Date(Date.now() + 86_400_000);
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" })
        .formatToParts(tomorrow)
        .map(p => [p.type, p.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
  })();
  const [renewalExpiresAt, setRenewalExpiresAt] = useState(() => {
    const nextYear = new Date(Date.now() + 365 * 86_400_000);
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" })
        .formatToParts(nextYear)
        .map(p => [p.type, p.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
  });
  const [renewalNote, setRenewalNote] = useState("");
  const [renewalLicenseId, setRenewalLicenseId] = useState<string | null>(null);
  const [renewalBusy, setRenewalBusy] = useState(false);
  const [renewalUploading, setRenewalUploading] = useState(false);
  const [renewalError, setRenewalError] = useState("");
  const [renewalNotice, setRenewalNotice] = useState("");
  const renewalIntentRef = useRef<{ signature: string; key: string } | null>(null);

  const loadRenewals = async () => {
    setRenewalsError("");
    try {
      const items = await listStoreRenewals();
      setRenewals(items);
    } catch (e) {
      setRenewalsError(e instanceof Error ? e.message : "续期记录读取失败");
    }
  };

  useEffect(() => {
    let active = true;
    setRenewalsError("");
    void listStoreRenewals()
      .then(items => { if (active) setRenewals(items); })
      .catch(e => { if (active) setRenewalsError(e instanceof Error ? e.message : "续期记录读取失败"); });
    return () => { active = false; };
  }, [store.id]);

  const hasPendingRenewal = renewals.some(item => item.status === "pending");

  const uploadRenewalLicense = async (file: File | undefined) => {
    if (!file || renewalUploading || renewalBusy) return;
    setRenewalUploading(true);
    setRenewalError("");
    try {
      const uploaded = await uploadStoreLicenseFile(file);
      setRenewalLicenseId(uploaded.id);
    } catch (e) {
      setRenewalError(e instanceof Error ? e.message : "营业执照上传失败");
    } finally {
      setRenewalUploading(false);
    }
  };

  const submitRenewal = async () => {
    if (renewalBusy || renewalUploading || hasPendingRenewal) return;
    setRenewalError("");
    setRenewalNotice("");
    const code = renewalCreditCode.trim().toUpperCase();
    if (!renewalEntityName.trim() || renewalEntityName.trim().length < 2) {
      setRenewalError("请填写完整的经营主体名称（至少 2 字）。");
      return;
    }
    if (!/^[0-9A-HJ-NPQRTUWXY]{18}$/.test(code)) {
      setRenewalError("请填写 18 位统一社会信用代码。");
      return;
    }
    if (renewalLegalRep.trim().length < 2 || renewalLegalRep.trim().length > 40) {
      setRenewalError("请填写法定代表人或经营者姓名（2 至 40 字）。");
      return;
    }
    const expiry = qualificationExpiry(renewalExpiresAt);
    if (!expiry || (renewalExpiresAt !== OPEN_ENDED_TERM && renewalExpiresAt < minRenewalDate)) {
      setRenewalError(`请选择晚于今天的资质有效期日期（最早 ${minRenewalDate}）。`);
      return;
    }
    const payload = {
      entity_type: renewalEntityType,
      entity_name: renewalEntityName.trim(),
      credit_code: code,
      legal_rep_name: renewalLegalRep.trim(),
      license_file_id: renewalLicenseId,
      requested_expires_at: expiry,
      note: renewalNote.trim(),
    };
    const signature = JSON.stringify([store.id, payload]);
    if (renewalIntentRef.current?.signature !== signature) {
      renewalIntentRef.current = { signature, key: crypto.randomUUID() };
    }
    setRenewalBusy(true);
    try {
      const created = await submitStoreRenewal({
        ...payload,
        idempotency_key: renewalIntentRef.current.key,
      });
      renewalIntentRef.current = null;
      setRenewals(cur => [created, ...cur.filter(item => item.id !== created.id)]);
      setRenewalOpen(false);
      setRenewalNote("");
      setRenewalNotice("资质续期申请已提交，平台审核通过后将自动更新本店有效期并记入治理审计记录。");
    } catch (e) {
      setRenewalError(e instanceof Error ? e.message : "资质续期提交失败");
    } finally {
      setRenewalBusy(false);
    }
  };

  const hasAnyReturnField = Object.values(retAddr).some(v => v.trim().length > 0);
  const returnAddressComplete =
    retAddr.recipient.trim().length >= 1 &&
    retAddr.phone.trim().length >= 6 &&
    retAddr.province.trim().length >= 1 &&
    retAddr.city.trim().length >= 1 &&
    retAddr.detail.trim().length >= 4;

  const save = async () => {
    setError("");
    setNotice("");
    if (hasAnyReturnField && !returnAddressComplete) {
      setError("请完整填写默认退货收件人、联系电话、省市及详细地址（至少 4 字），或清空全部退货地址字段。");
      return;
    }
    setBusy(true);
    try {
      const normalizedReturn: StoreReturnAddress | null = hasAnyReturnField
        ? {
            recipient: retAddr.recipient.trim(),
            phone: retAddr.phone.trim(),
            province: retAddr.province.trim(),
            city: retAddr.city.trim(),
            district: retAddr.district.trim(),
            detail: retAddr.detail.trim(),
          }
        : null;
      await updateMerchantStore({
        name: name.trim(),
        description: description.trim(),
        logo_url: logo.trim() || null,
        return_address: normalizedReturn,
      });
      const current = await getMerchantStore();
      if (
        !current ||
        current.id !== store.id ||
        current.name !== name.trim() ||
        current.description !== description.trim() ||
        (current.logo_url || "") !== logo.trim()
      ) {
        throw new Error("保存后的店铺资料与提交内容不一致，请刷新确认");
      }
      onChanged(current);
      setNotice("店铺资料与默认退货地址已保存，APP 店铺页与退货售后流程将自动读取最新配置。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const uploadLogo = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError("");
    setNotice("");
    try {
      const uploaded = await uploadProductImage(file);
      setLogo(uploaded.url);
      setLogoBroken(false);
      setNotice("标志已上传，点击「保存店铺资料」后在 APP 店铺页生效。");
    } catch (e) {
      setError(e instanceof Error ? e.message.replace("商品图片", "店铺标志") : "标志上传失败");
    } finally {
      setUploading(false);
    }
  };

  const copyId = () =>
    void navigator.clipboard
      .writeText(store.id)
      .then(() => setNotice("店铺编号已复制。"), () => setError("无法复制，请手动选择编号：" + store.id));

  const qualification = storeQualification(store);
  const permanent = isOpenEndedExpiry(store.qualification_expires_at);
  const stateTone =
    qualification.state === "current"
      ? "bg-emerald-50 text-emerald-700"
      : qualification.state === "expiring"
        ? "bg-amber-50 text-amber-800"
        : "bg-rose-50 text-rose-700";

  return (
    <section data-console-layout="flush" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">店铺资料</h2>
          <p className="mt-1 flex flex-wrap items-center gap-3 text-sm text-slate-500">
            <span>店铺类型：{managementLabel(store.store_type)}</span>
            <button
              type="button"
              onClick={copyId}
              title={store.id}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
            >
              <Copy size={12} aria-hidden="true" />
              复制店铺编号
            </button>
          </p>
        </div>
      </div>

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <form
          onSubmit={event => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy} className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                <Store size={16} className="text-slate-500" aria-hidden="true" />
                <h3 className="text-[15px] font-bold text-slate-900">基本公开信息</h3>
              </div>

              <label className="block text-sm font-medium text-slate-700">
                店铺名称
                <input
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={event => setName(event.target.value)}
                  className={fieldCls}
                />
              </label>

              <label className="block text-sm font-medium text-slate-700">
                店铺简介
                <textarea
                  required
                  minLength={4}
                  maxLength={500}
                  value={description}
                  onChange={event => setDescription(event.target.value)}
                  className={`${fieldCls} min-h-28 py-2.5`}
                />
                <span className="mt-1 block text-right text-xs text-slate-400">{description.length} / 500</span>
              </label>

              <div className="text-sm">
                <p className="font-medium text-slate-700">店铺标志</p>
                <div className="mt-2.5 flex items-center gap-4">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-400">
                    {logo && !logoBroken ? (
                      <img src={logo} alt="店铺标志预览" className="h-full w-full object-cover" onError={() => setLogoBroken(true)} />
                    ) : (
                      <Store size={22} className="text-slate-300" aria-hidden="true" />
                    )}
                  </div>
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-2">
                      <label className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 ${uploading ? "opacity-40" : ""}`}>
                        <Upload size={14} aria-hidden="true" />
                        {uploading ? "正在上传…" : logo ? "更换标志" : "上传标志"}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          disabled={uploading}
                          className="sr-only"
                          onChange={event => {
                            void uploadLogo(event.target.files?.[0]);
                            event.target.value = "";
                          }}
                        />
                      </label>
                      {logo && (
                        <button type="button" onClick={() => { setLogo(""); setLogoBroken(false); }} className="min-h-9 rounded-lg px-3 text-[13px] text-slate-600 hover:bg-slate-100">
                          移除
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">JPG、PNG 或 WebP，建议正方形。APP 店铺页、搜索结果和商品详情的“进店逛逛”都会显示。</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <MapPin size={16} className="text-slate-500" aria-hidden="true" />
                  <h3 className="text-[15px] font-bold text-slate-900">默认退货收件地址</h3>
                </div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">退货退款自动带出</span>
              </div>
              <p className="text-xs leading-5 text-slate-500">
                同意买家的「退货退款 / 换货」售后申请时，系统将自动向买家展示此退货收件地址，无需每次手工填写。
              </p>
              {!store.return_address && (
                <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-5 text-amber-900">
                  当前尚未配置默认退货地址。请尽快填写并保存，否则同意买家「退货退款」时需每次手工录入退货地址。
                </p>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium text-slate-700">
                  退货收件人
                  <input
                    value={retAddr.recipient}
                    maxLength={60}
                    placeholder="如：日常衣橱售后仓"
                    onChange={e => setRetAddr(cur => ({ ...cur, recipient: e.target.value }))}
                    className={fieldCls}
                  />
                </label>
                <label className="block text-sm font-medium text-slate-700">
                  联系电话
                  <input
                    value={retAddr.phone}
                    maxLength={30}
                    placeholder="如：13800138000"
                    onChange={e => setRetAddr(cur => ({ ...cur, phone: e.target.value }))}
                    className={fieldCls}
                  />
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <label className="block text-sm font-medium text-slate-700">
                  省 / 直辖市
                  <input
                    value={retAddr.province}
                    maxLength={40}
                    placeholder="如：广东省"
                    onChange={e => setRetAddr(cur => ({ ...cur, province: e.target.value }))}
                    className={fieldCls}
                  />
                </label>
                <label className="block text-sm font-medium text-slate-700">
                  城市
                  <input
                    value={retAddr.city}
                    maxLength={40}
                    placeholder="如：深圳市"
                    onChange={e => setRetAddr(cur => ({ ...cur, city: e.target.value }))}
                    className={fieldCls}
                  />
                </label>
                <label className="block text-sm font-medium text-slate-700">
                  区 / 县
                  <input
                    value={retAddr.district}
                    maxLength={40}
                    placeholder="如：南山区"
                    onChange={e => setRetAddr(cur => ({ ...cur, district: e.target.value }))}
                    className={fieldCls}
                  />
                </label>
              </div>
              <label className="block text-sm font-medium text-slate-700">
                详细地址
                <input
                  value={retAddr.detail}
                  maxLength={200}
                  placeholder="街道、园区、楼栋与收件仓门牌号"
                  onChange={e => setRetAddr(cur => ({ ...cur, detail: e.target.value }))}
                  className={fieldCls}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-6 py-4">
              <p className="text-xs leading-5 text-slate-500">资质主体、有效期及经营状态由平台审核，不能通过修改公开资料变更。</p>
              <button
                type="submit"
                disabled={uploading}
                className="min-h-10 rounded-lg bg-slate-900 px-5 text-[14px] font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40"
              >
                {busy ? "正在保存…" : "保存店铺资料"}
              </button>
            </div>
          </fieldset>
        </form>

        <aside className="space-y-5 lg:sticky lg:top-24">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-[15px] font-bold text-slate-900">
                <ShieldCheck size={16} className="text-slate-500" aria-hidden="true" />
                店铺资质
              </h3>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${stateTone}`}>
                {qualificationStateLabel[qualification.state]}
                {qualification.state === "expiring" ? `（还剩 ${qualification.daysLeft} 天）` : ""}
              </span>
            </div>
            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">资质类型</dt>
                <dd className="font-medium text-slate-900">{store.qualification_type ? managementLabel(store.qualification_type) : "未登记"}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">有效期</dt>
                <dd className="font-medium tabular-nums text-slate-900">{permanent ? "长期有效" : qualification.expiresOn || "—"}</dd>
              </div>
            </dl>
            <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">
              {permanent ? "当前资质长期有效，无需定期续期。执照变更时可提交更新。" : "资质由平台审核登记。资质过期或未登记时，店铺商品会暂停在 APP 展示和销售。到期前可在此提交续期申请。"}
            </p>
            <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
              {hasPendingRenewal ? (
                <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  已有一笔待平台审核的资质续期申请，审核结果出来前无需重复提交。
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => { setRenewalOpen(v => !v); setRenewalError(""); setRenewalNotice(""); }}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <FileCheck2 size={14} aria-hidden="true" />
                  {renewalOpen ? "收起资质续期表单" : "提交资质续期 / 更新"}
                </button>
              )}
              {renewalError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{renewalError}</p>}
              {renewalNotice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{renewalNotice}</p>}
              {renewalOpen && !hasPendingRenewal && (
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
                  <label className="block font-semibold text-slate-700">
                    经营主体类型
                    <select
                      value={renewalEntityType}
                      disabled={renewalBusy}
                      onChange={e => setRenewalEntityType(e.target.value as "company" | "sole_proprietor")}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-normal text-slate-900"
                    >
                      <option value="sole_proprietor">个体工商户</option>
                      <option value="company">企业</option>
                    </select>
                  </label>
                  <label className="block font-semibold text-slate-700">
                    主体名称
                    <input
                      value={renewalEntityName}
                      disabled={renewalBusy}
                      maxLength={120}
                      onChange={e => setRenewalEntityName(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-normal text-slate-900"
                    />
                  </label>
                  <label className="block font-semibold text-slate-700">
                    18 位统一社会信用代码
                    <input
                      value={renewalCreditCode}
                      disabled={renewalBusy}
                      maxLength={18}
                      placeholder="91440300MA5DXXXXXX"
                      onChange={e => setRenewalCreditCode(e.target.value.toUpperCase())}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs font-normal uppercase text-slate-900"
                    />
                  </label>
                  <label className="block font-semibold text-slate-700">
                    {renewalEntityType === "company" ? "法定代表人姓名" : "经营者姓名"}
                    <input
                      value={renewalLegalRep}
                      disabled={renewalBusy}
                      maxLength={40}
                      placeholder="与营业执照一致（2-40 字）"
                      onChange={e => setRenewalLegalRep(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-normal text-slate-900"
                    />
                  </label>
                  <div className="font-semibold text-slate-700">
                    <div className="flex items-center justify-between">
                      <label htmlFor="renewal-expiry">申请有效期</label>
                      <label className="inline-flex items-center gap-1.5">
                        <input type="checkbox" checked={renewalExpiresAt === OPEN_ENDED_TERM} disabled={renewalBusy}
                          onChange={e => setRenewalExpiresAt(e.target.checked ? OPEN_ENDED_TERM : "")} />
                        长期有效
                      </label>
                    </div>
                    {renewalExpiresAt !== OPEN_ENDED_TERM && <input
                      id="renewal-expiry" type="date"
                      min={minRenewalDate}
                      value={renewalExpiresAt}
                      disabled={renewalBusy}
                      onChange={e => setRenewalExpiresAt(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-normal text-slate-900"
                    />}
                  </div>
                  <div className="space-y-1.5">
                    <span className="block font-semibold text-slate-700">最新营业执照照片（私有通道）</span>
                    <label className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 ${renewalUploading ? "opacity-50" : ""}`}>
                      <Upload size={13} aria-hidden="true" />
                      {renewalUploading ? "上传中…" : renewalLicenseId ? "重新上传执照" : "上传执照原图"}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={renewalUploading || renewalBusy}
                        className="sr-only"
                        onChange={e => {
                          void uploadRenewalLicense(e.target.files?.[0]);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    {renewalLicenseId && (
                      <PrivateTrustImage path={`/api/merchant/qualification-files/${renewalLicenseId}/content`} label="续期营业执照" />
                    )}
                  </div>
                  <label className="block font-semibold text-slate-700">
                    补充说明（选填）
                    <textarea
                      value={renewalNote}
                      disabled={renewalBusy}
                      maxLength={300}
                      rows={2}
                      placeholder="如：已完成年报换照，申请延期至 2029 年"
                      onChange={e => setRenewalNote(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-xs font-normal text-slate-900"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={renewalBusy || renewalUploading}
                    onClick={() => void submitRenewal()}
                    className="h-9 w-full rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                  >
                    {renewalBusy ? "正在提交续期…" : "提交平台审核"}
                  </button>
                </div>
              )}
              {renewalsError && (
                <div role="alert" className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  <span>{renewalsError}</span>
                  <button type="button" onClick={() => void loadRenewals()} className="rounded bg-white px-2 py-0.5 font-semibold text-rose-700 ring-1 ring-rose-200">
                    重试
                  </button>
                </div>
              )}
              {renewals.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-semibold text-slate-500">续期申请记录（{renewals.length}）</p>
                    {renewals.length > 3 && (
                      <button
                        type="button"
                        onClick={() => setShowAllRenewals(v => !v)}
                        className="text-[11px] font-semibold text-slate-600 hover:text-slate-900"
                      >
                        {showAllRenewals ? "收起" : `查看全部 ${renewals.length} 条`}
                      </button>
                    )}
                  </div>
                  {(showAllRenewals ? renewals : renewals.slice(0, 3)).map(item => (
                    <div key={item.id} className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-slate-700">{item.credit_code}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${item.status === "approved" ? "bg-emerald-50 text-emerald-700" : item.status === "rejected" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800"}`}>
                          {item.status === "approved" ? "已通过" : item.status === "rejected" ? "已驳回" : "待审核"}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        申请有效期 {isOpenEndedExpiry(item.requested_expires_at) ? "长期有效" : new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(item.requested_expires_at))}
                      </p>
                      {item.license_file_id && (
                        <PrivateTrustImage path={`/api/merchant/qualification-files/${item.license_file_id}/content`} label="续期执照" className="h-16 w-24 rounded border border-slate-200 object-cover bg-white" />
                      )}
                      {item.review_reason && <p className="text-[11px] text-slate-600">审核说明：{item.review_reason}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="flex items-center gap-2 text-[14px] font-bold text-slate-900">
              <Smartphone size={15} className="text-slate-500" aria-hidden="true" />
              APP 店铺名片实时预览
            </h3>
            <div className="mt-3 rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 to-white p-4 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white">
                  {logo && !logoBroken ? (
                    <img src={logo} alt="" className="h-full w-full object-cover" onError={() => setLogoBroken(true)} />
                  ) : (
                    <Store size={20} className="text-slate-300" aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-bold text-slate-900">{name.trim() || "未命名店铺"}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">{managementLabel(store.store_type)} · 官方认证</p>
                </div>
                <span className="rounded-full bg-slate-900 px-3 py-1 text-[11px] font-semibold text-white">进店逛逛</span>
              </div>
              <p className="mt-3 line-clamp-2 text-[12px] leading-5 text-slate-600">
                {description.trim() || "填写店铺简介后，将实时展示在 APP 店铺主页与商品详情卡片中。"}
              </p>
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}
