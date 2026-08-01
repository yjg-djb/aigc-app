import { useState } from "react";
import { Check, CircleCheckBig, MapPin, Pencil, Plus, Star, Trash2, X } from "lucide-react";
import type { ApiAddress } from "../services/api";
import { useDialogAccessibility } from "../hooks/useDialogAccessibility";

type AddressInput = Omit<ApiAddress, "id">;
type AddressForm = {
  recipient: string;
  phone: string;
  province: string;
  city: string;
  district: string;
  detail: string;
  isDefault: boolean;
};

const EMPTY_FORM: AddressForm = {
  recipient:"",
  phone:"",
  province:"",
  city:"",
  district:"",
  detail:"",
  isDefault:false,
};

function maskedPhone(phone: string) {
  return phone.replace(/^(\d{3})\d+(\d{4})$/, "$1****$2");
}

function addressLine(address: ApiAddress) {
  const region = [address.province, address.city, address.district].filter(Boolean).join(" ");
  return `${region} ${address.detail} · ${maskedPhone(address.phone)}`.trim();
}

function formFromAddress(address?: ApiAddress): AddressForm {
  if (!address) return { ...EMPTY_FORM };
  return {
    recipient:address.recipient,
    phone:address.phone,
    province:address.province ?? "",
    city:address.city ?? "",
    district:address.district ?? "",
    detail:address.detail,
    isDefault:Boolean(address.is_default),
  };
}

function addressInput(form: AddressForm): AddressInput {
  return {
    recipient:form.recipient.trim(),
    phone:form.phone.trim(),
    province:form.province.trim(),
    city:form.city.trim(),
    district:form.district.trim(),
    detail:form.detail.trim(),
    is_default:form.isDefault,
  };
}

function validateAddress(form: AddressForm) {
  if (!form.recipient.trim()) return "请填写收货人";
  if (!/^1[3-9]\d{9}$/.test(form.phone.trim())) return "请输入有效的 11 位中国大陆手机号";
  if (!form.province.trim() || !form.city.trim() || !form.district.trim()) return "请分别填写省、市和区县";
  const detailLength = form.detail.trim().length;
  if (detailLength < 5 || detailLength > 100) return "详细地址请输入 5–100 个字符";
  return "";
}

export function CheckoutAddressPicker({
  addresses,
  selectedId,
  onSelect,
  onCreate,
  onDelete,
  onUpdate,
}: {
  addresses: ApiAddress[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onCreate: (input: AddressInput) => Promise<ApiAddress>;
  onDelete: (addressId: string) => Promise<void>;
  onUpdate: (addressId: string, input: AddressInput) => Promise<ApiAddress>;
}) {
  const [open, setOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<AddressForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const dialogRef = useDialogAccessibility<HTMLDivElement>(open, () => setOpen(false));
  const selected = addresses.find(address => address.id === selectedId)
    ?? addresses.find(address => address.is_default)
    ?? addresses[0];

  const openPicker = () => {
    setFormOpen(addresses.length === 0);
    setEditingId(null);
    setForm({ ...EMPTY_FORM, isDefault:addresses.length === 0 });
    setConfirmDeleteId(null);
    setError("");
    setOpen(true);
  };

  const startAdding = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, isDefault:addresses.length === 0 });
    setError("");
    setFormOpen(true);
  };

  const startEditing = (address: ApiAddress) => {
    setEditingId(address.id);
    setForm(formFromAddress(address));
    setError("");
    setFormOpen(true);
  };

  const setField = (field: keyof AddressForm, value: string | boolean) => {
    setForm(current => ({ ...current, [field]:value }));
  };

  const submit = async () => {
    const validationError = validateAddress(form);
    if (validationError || saving) {
      if (validationError) setError(validationError);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const saved = editingId
        ? await onUpdate(editingId, addressInput(form))
        : await onCreate(addressInput(form));
      onSelect(saved.id);
      setOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "地址保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  const makeDefault = async (address: ApiAddress) => {
    setPendingId(address.id);
    setError("");
    try {
      const updated = await onUpdate(address.id, {
        ...address,
        is_default:true,
      });
      onSelect(updated.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "默认地址更新失败，请稍后重试");
    } finally {
      setPendingId(null);
    }
  };

  const removeAddress = async (address: ApiAddress) => {
    setPendingId(address.id);
    setError("");
    try {
      await onDelete(address.id);
      const remaining = addresses.filter(item => item.id !== address.id);
      if (selected?.id === address.id) {
        onSelect(remaining.find(item => item.is_default)?.id ?? remaining[0]?.id ?? null);
      }
      setConfirmDeleteId(null);
      if (!remaining.length) startAdding();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "地址删除失败，请稍后重试");
    } finally {
      setPendingId(null);
    }
  };

  return (
    <section className="mb-3 rounded-[24px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
      <div className="mb-3 flex items-center gap-2">
        <MapPin size={16} className="text-teal-600" />
        <h2 className="text-[15px] font-extrabold text-slate-950">收货信息</h2>
      </div>
      <button onClick={openPicker} className="flex w-full items-center justify-between rounded-[18px] bg-slate-50 p-3 text-left">
        {selected ? (
          <span className="min-w-0 pr-3">
            <span className="block text-[13px] font-extrabold text-slate-900">
              {selected.recipient}{selected.is_default ? " · 默认" : ""}
            </span>
            <span className="mt-1 block text-[12px] leading-5 text-slate-500">{addressLine(selected)}</span>
          </span>
        ) : (
          <span>
            <span className="block text-[13px] font-extrabold text-slate-900">新增收货地址</span>
            <span className="mt-1 block text-[12px] text-slate-500">提交订单前需要填写真实配送信息</span>
          </span>
        )}
        <span className="flex flex-shrink-0 items-center gap-1 text-[11px] font-bold text-teal-600">
          {selected ? "管理" : "添加"} <Plus size={14} />
        </span>
      </button>

      {open && (
        <div ref={dialogRef} data-dialog-layer className="absolute inset-0 z-40 flex items-end bg-slate-950/18 backdrop-blur-[2px]">
          <button tabIndex={-1} aria-hidden="true" className="absolute inset-0 cursor-default" onClick={() => setOpen(false)} aria-label="关闭地址选择" />
          <div role="dialog" aria-modal="true" aria-labelledby="checkout-address-title" className="relative max-h-[92%] w-full overflow-y-auto rounded-t-[24px] bg-white px-5 pb-6 pt-3 shadow-[0_-16px_40px_rgba(15,23,42,0.16)]">
            <span className="mx-auto mb-4 block h-1 w-10 rounded-full bg-slate-200" />
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 id="checkout-address-title" className="text-[18px] font-extrabold text-slate-950">
                  {formOpen ? (editingId ? "编辑收货地址" : "新增收货地址") : "管理收货地址"}
                </h3>
                <p className="mt-0.5 text-[10px] text-slate-500">省、市、区县与详细地址将分别保存</p>
              </div>
              <button onClick={() => setOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="关闭"><X size={14} /></button>
            </div>

            {formOpen ? (
              <div className="space-y-2.5">
                <input value={form.recipient} onChange={event => setField("recipient", event.target.value)} autoComplete="name" placeholder="收货人" aria-label="收货人" className="h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200 focus:ring-teal-300" />
                <input value={form.phone} onChange={event => setField("phone", event.target.value.replace(/\D/g, "").slice(0, 11))} autoComplete="tel" inputMode="tel" maxLength={11} placeholder="11 位手机号" aria-label="手机号" className="h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200 focus:ring-teal-300" />
                <div className="grid grid-cols-3 gap-2">
                  <input value={form.province} onChange={event => setField("province", event.target.value)} autoComplete="address-level1" placeholder="省/直辖市" aria-label="省或直辖市" className="h-11 min-w-0 rounded-[14px] bg-slate-50 px-2.5 text-[12px] outline-none ring-1 ring-slate-200 focus:ring-teal-300" />
                  <input value={form.city} onChange={event => setField("city", event.target.value)} autoComplete="address-level2" placeholder="市" aria-label="市" className="h-11 min-w-0 rounded-[14px] bg-slate-50 px-2.5 text-[12px] outline-none ring-1 ring-slate-200 focus:ring-teal-300" />
                  <input value={form.district} onChange={event => setField("district", event.target.value)} autoComplete="address-level3" placeholder="区/县" aria-label="区或县" className="h-11 min-w-0 rounded-[14px] bg-slate-50 px-2.5 text-[12px] outline-none ring-1 ring-slate-200 focus:ring-teal-300" />
                </div>
                <textarea value={form.detail} onChange={event => setField("detail", event.target.value.slice(0, 100))} autoComplete="street-address" placeholder="街道、门牌号、小区和楼栋房间" aria-label="详细地址" className="h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[13px] outline-none ring-1 ring-slate-200 focus:ring-teal-300" />
                <div className="flex items-center justify-between">
                  <button type="button" onClick={() => setField("isDefault", !form.isDefault)} aria-pressed={form.isDefault} className="flex items-center gap-2 text-[12px] font-bold text-slate-600">
                    <span className={`flex h-5 w-5 items-center justify-center rounded-[7px] ring-1 ${form.isDefault ? "bg-teal-500 text-white ring-teal-500" : "text-transparent ring-slate-300"}`}><Check size={12} /></span>
                    设为默认地址
                  </button>
                  <span className="text-[9px] text-slate-400">{form.detail.trim().length}/100</span>
                </div>
                {error && <p role="alert" className="text-[11px] font-bold text-red-500">{error}</p>}
                <button onClick={submit} disabled={saving} className="h-11 w-full rounded-[15px] bg-slate-950 text-[13px] font-extrabold text-white disabled:opacity-45">
                  {saving ? "正在保存..." : editingId ? "保存修改并使用" : "保存并使用"}
                </button>
                {addresses.length > 0 && <button onClick={() => { setFormOpen(false); setError(""); }} className="h-9 w-full text-[12px] font-bold text-slate-500">返回地址列表</button>}
              </div>
            ) : (
              <div className="space-y-2">
                {addresses.map(address => (
                  <article key={address.id} className={`rounded-[16px] px-3.5 py-3 ring-1 ${selected?.id === address.id ? "bg-teal-50 ring-teal-100" : "bg-slate-50 ring-slate-100"}`}>
                    <button type="button" onClick={() => { onSelect(address.id); setOpen(false); }} className="flex w-full items-center justify-between text-left">
                      <span className="min-w-0 pr-3">
                        <span className="block text-[13px] font-extrabold text-slate-800">{address.recipient}{address.is_default ? " · 默认" : ""}</span>
                        <span className="mt-0.5 block text-[11px] leading-5 text-slate-500">{addressLine(address)}</span>
                      </span>
                      {selected?.id === address.id && <CircleCheckBig size={18} className="flex-shrink-0 text-teal-500" />}
                    </button>
                    <div className="mt-2 flex items-center justify-end gap-2 border-t border-slate-200/70 pt-2">
                      {!address.is_default && (
                        <button type="button" onClick={() => void makeDefault(address)} disabled={pendingId === address.id} className="flex items-center gap-1 text-[10px] font-bold text-slate-500 disabled:opacity-45"><Star size={12} /> 设为默认</button>
                      )}
                      <button type="button" onClick={() => startEditing(address)} disabled={pendingId === address.id} className="flex items-center gap-1 text-[10px] font-bold text-slate-500 disabled:opacity-45"><Pencil size={12} /> 编辑</button>
                      <button type="button" onClick={() => setConfirmDeleteId(address.id)} disabled={pendingId === address.id} className="flex items-center gap-1 text-[10px] font-bold text-rose-500 disabled:opacity-45"><Trash2 size={12} /> 删除</button>
                    </div>
                    {confirmDeleteId === address.id && (
                      <div role="alert" className="mt-2 flex items-center justify-between rounded-[12px] bg-rose-50 px-2.5 py-2 text-[10px] text-rose-700">
                        <span>确认删除这条地址？</span>
                        <span className="flex gap-2">
                          <button type="button" onClick={() => setConfirmDeleteId(null)} className="font-bold">取消</button>
                          <button type="button" onClick={() => void removeAddress(address)} className="font-extrabold">确认删除</button>
                        </span>
                      </div>
                    )}
                  </article>
                ))}
                {error && <p role="alert" className="text-[11px] font-bold text-red-500">{error}</p>}
                <button onClick={startAdding} className="mt-2 flex h-11 w-full items-center justify-center gap-1.5 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white"><Plus size={14} /> 新增地址</button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
