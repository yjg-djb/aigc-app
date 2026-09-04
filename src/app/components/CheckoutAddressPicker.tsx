import { useState } from "react";
import { Check, CircleCheckBig, MapPin, Plus, X } from "lucide-react";
import type { ApiAddress } from "../features/addresses/types";
import { AddressAuthorityStatus } from "../features/addresses/AddressAuthorityStatus";
import type { AddressMutationStatus,AddressReadStatus } from "../features/addresses/useAddresses";

type NewAddress = Omit<ApiAddress, "id">;

function maskedPhone(phone: string) {
  return phone.replace(/^(\d{3})\d+(\d{4})$/, "$1****$2");
}

function addressLine(address: ApiAddress) {
  const region = [address.province, address.city, address.district].filter(Boolean).join("");
  return `${region}${address.detail} · ${maskedPhone(address.phone)}`;
}

export function CheckoutAddressPicker({
  addresses,
  selectedId,
  onSelect,
  onCreate,
  readStatus={busy:false,failure:null,confirmed:true},
  mutation=null,
  onRetryRead=()=>undefined,
}: {
  addresses: ApiAddress[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate: (input: NewAddress) => Promise<ApiAddress>;
  readStatus?:AddressReadStatus;
  mutation?:AddressMutationStatus|null;
  onRetryRead?:()=>void;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [phone, setPhone] = useState("");
  const [detail, setDetail] = useState("");
  const [makeDefault, setMakeDefault] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const selected = addresses.find(address => address.id === selectedId) ?? addresses[0];
  const canCreate=readStatus.confirmed&&!readStatus.busy&&!readStatus.failure;

  const openPicker = () => {
    if(addresses.length===0&&!canCreate)return;
    setAdding(addresses.length === 0);
    setError("");
    setOpen(true);
  };

  const submit = async () => {
    if(!canCreate){setError("请先完成账号收货地址权威读取后再新增");return;}
    if (!recipient.trim() || !phone.trim() || !detail.trim() || saving) {
      setError("请完整填写收货人、手机号和详细地址");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const created = await onCreate({
        recipient: recipient.trim(),
        phone: phone.trim(),
        detail: detail.trim(),
        is_default: addresses.length === 0 || makeDefault,
      });
      onSelect(created.id);
      setRecipient("");
      setPhone("");
      setDetail("");
      setMakeDefault(false);
      setOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "地址保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mb-3 rounded-[24px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
      <div className="mb-3 flex items-center gap-2">
        <MapPin size={16} className="text-teal-600" />
        <h2 className="text-[15px] font-extrabold text-slate-950">收货信息</h2>
      </div>
      {!open&&<AddressAuthorityStatus readStatus={readStatus} mutation={mutation} onRetryRead={onRetryRead}/>}
      <button onClick={openPicker} disabled={addresses.length===0&&!canCreate} className="flex min-h-11 w-full items-center justify-between rounded-[18px] bg-slate-50 p-3 text-left disabled:cursor-not-allowed disabled:opacity-55">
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
          {selected ? "修改" : "添加"} <Plus size={14} />
        </span>
      </button>

      {open && (
        <div className="absolute inset-0 z-40 flex items-end bg-slate-950/18 backdrop-blur-[2px]">
          <button className="absolute inset-0 cursor-default" onClick={() => setOpen(false)} aria-label="关闭地址选择" />
          <div role="dialog" aria-modal="true" aria-labelledby="checkout-address-title" className="relative w-full rounded-t-[24px] bg-white px-5 pb-6 pt-3 shadow-[0_-16px_40px_rgba(15,23,42,0.16)]">
            <span className="mx-auto mb-4 block h-1 w-10 rounded-full bg-slate-200" />
            <div className="mb-3 flex items-center justify-between">
              <h3 id="checkout-address-title" className="text-[18px] font-extrabold text-slate-950">{adding ? "新增收货地址" : "选择收货地址"}</h3>
              <button onClick={() => setOpen(false)} className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="关闭"><X size={14} /></button>
            </div>
            <AddressAuthorityStatus readStatus={readStatus} mutation={mutation} onRetryRead={onRetryRead}/>

            {adding ? (
              <div className="space-y-2.5">
                <input aria-label="收货人" value={recipient} onChange={event => setRecipient(event.target.value)} placeholder="收货人" className="h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200 focus:ring-teal-300" />
                <input aria-label="手机号" value={phone} onChange={event => setPhone(event.target.value)} inputMode="tel" placeholder="手机号" className="h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200 focus:ring-teal-300" />
                <textarea aria-label="省市区及详细地址" value={detail} onChange={event => setDetail(event.target.value)} placeholder="省 / 市 / 区及详细地址" className="h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[13px] outline-none ring-1 ring-slate-200 focus:ring-teal-300" />
                {addresses.length > 0 && (
                  <button onClick={() => setMakeDefault(value => !value)} aria-pressed={makeDefault} className="flex min-h-11 items-center gap-2 text-[12px] font-bold text-slate-600">
                    <span className={`flex h-5 w-5 items-center justify-center rounded-[7px] ring-1 ${makeDefault ? "bg-teal-500 text-white ring-teal-500" : "text-transparent ring-slate-300"}`}><Check size={12} /></span>
                    设为默认地址
                  </button>
                )}
                {error&&!mutation?.failure&&<p role="alert" className="text-[11px] font-bold text-red-500">{error}</p>}
                <button onClick={submit} disabled={saving||!canCreate} aria-busy={saving} className="h-11 w-full rounded-[15px] bg-slate-950 text-[13px] font-extrabold text-white disabled:opacity-45">
                  {saving?"正在保存...":mutation?.status==="failed"?"使用同一意图重试":"保存并使用"}
                </button>
                {addresses.length > 0 && <button onClick={() => setAdding(false)} className="h-11 w-full text-[12px] font-bold text-slate-500">返回地址列表</button>}
              </div>
            ) : (
              <div className="space-y-2">
                {addresses.map(address => (
                  <button key={address.id} onClick={() => { onSelect(address.id); setOpen(false); }} className={`flex w-full items-center justify-between rounded-[16px] px-3.5 py-3 text-left ring-1 ${selected?.id === address.id ? "bg-teal-50 ring-teal-100" : "bg-slate-50 ring-slate-100"}`}>
                    <span className="min-w-0 pr-3">
                      <span className="block text-[13px] font-extrabold text-slate-800">{address.recipient}{address.is_default ? " · 默认" : ""}</span>
                      <span className="mt-0.5 block text-[11px] leading-5 text-slate-500">{addressLine(address)}</span>
                    </span>
                    {selected?.id === address.id && <CircleCheckBig size={18} className="flex-shrink-0 text-teal-500" />}
                  </button>
                ))}
                <button onClick={() => setAdding(true)} disabled={!canCreate} className="mt-2 flex h-11 w-full items-center justify-center gap-1.5 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-45"><Plus size={14} /> 新增地址</button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
