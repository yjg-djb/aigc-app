import { useCallback, useEffect, useState } from "react";
import { Database, Download, LoaderCircle, RefreshCw, Save, ShieldCheck, Trash2, Undo2, UserRound } from "lucide-react";

import {
  cancelAccountDeletion,
  downloadAccountDataExport,
  getAccountCenter,
  requestAccountDataExport,
  requestAccountDeletion,
  updateAccountPreferences,
  updateAccountProfile,
} from "./api";
import type { AccountCenter, AccountPreferences, ProfileIdentity } from "./types";
import { MfaSettings } from "../auth/MfaSettings";
import { setConversionFunnelConsent } from "../../services/conversionFunnel";

function message(error: unknown) {
  return error instanceof Error ? error.message : "账号操作失败，请稍后重试";
}

function downloadJson(filename: string,data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{ type:"application/json" }));
  const anchor = document.createElement("a");
  anchor.href=url;anchor.download=filename;anchor.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),0);
}

function PreferenceSwitch({ checked,disabled,label,description,onChange }: {
  checked: boolean;disabled: boolean;label: string;description: string;onChange(value: boolean): void;
}) {
  return <button type="button" disabled={disabled} aria-pressed={checked} onClick={()=>onChange(!checked)} className="flex w-full items-center justify-between gap-3 rounded-[15px] bg-slate-50 px-3.5 py-3 text-left disabled:opacity-50"><span><span className="block text-[12px] font-extrabold text-slate-800">{label}</span><span className="mt-0.5 block text-[9px] leading-4 text-slate-500">{description}</span></span><span className={`relative h-6 w-10 rounded-full ${checked?"bg-indigo-600":"bg-slate-300"}`}><span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition-transform ${checked?"translate-x-5":"translate-x-1"}`}/></span></button>;
}

export function AccountCenterPanel({ identity,onIdentityChange }: {
  identity: ProfileIdentity;
  onIdentityChange(identity: ProfileIdentity): void;
}) {
  const [center,setCenter] = useState<AccountCenter | null>(null);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState("");
  const [notice,setNotice] = useState("");
  const [displayName,setDisplayName] = useState(identity.displayName);
  const [bio,setBio] = useState("");
  const [avatarUrl,setAvatarUrl] = useState(identity.avatarUrl);
  const [dangerPhrase,setDangerPhrase] = useState("");

  const load = useCallback(async () => {
    setLoading(true);setNotice("");
    try {
      const next = await getAccountCenter();
      setCenter(next);setConversionFunnelConsent(next.preferences.analytics_consent);setDisplayName(next.profile.display_name);setBio(next.profile.bio || "");setAvatarUrl(next.profile.avatar_url || identity.avatarUrl);
    } catch (caught) { setNotice(message(caught)); }
    finally { setLoading(false); }
  },[identity.avatarUrl]);

  useEffect(()=>{ const task=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(task); },[load]);

  const saveProfile = async () => {
    if (!center || busy) return;
    setBusy("profile");setNotice("");
    try {
      const profile = await updateAccountProfile({
        expected_version:center.profile.version,display_name:displayName.trim(),bio:bio.trim() || null,
        avatar_url:avatarUrl.trim() || null,idempotency_key:crypto.randomUUID(),
      });
      setCenter(current=>current ? { ...current,profile } : current);
      onIdentityChange({ ...identity,displayName:profile.display_name,avatarUrl:profile.avatar_url || identity.avatarUrl });
      setNotice("公开资料已按当前账号保存");
    } catch (caught) { setNotice(message(caught)); }
    finally { setBusy(""); }
  };

  const changePreference = async (key: keyof Omit<AccountPreferences,"version"|"updated_at">,value: boolean) => {
    if (!center || busy) return;
    const previous = center.preferences;
    setCenter({ ...center,preferences:{ ...previous,[key]:value } });setBusy("preferences");setNotice("");
    try {
      const preferences = await updateAccountPreferences({ ...previous,[key]:value,expected_version:previous.version,idempotency_key:crypto.randomUUID() });
      if(key==="analytics_consent")setConversionFunnelConsent(value);
      setCenter(current=>current ? { ...current,preferences } : current);setNotice("隐私偏好已跨设备同步");
    } catch (caught) { setCenter(current=>current ? { ...current,preferences:previous } : current);setNotice(message(caught)); }
    finally { setBusy(""); }
  };

  const requestExport = async () => {
    if (!center || busy) return;setBusy("export");setNotice("");
    try {
      const item = await requestAccountDataExport(crypto.randomUUID());
      setCenter(current=>current ? { ...current,exports:[item,...current.exports.filter(candidate=>candidate.id!==item.id)].slice(0,5) } : current);
      setNotice("账号数据副本已生成，24 小时内可以下载");
    } catch (caught) { setNotice(message(caught)); }
    finally { setBusy(""); }
  };

  const downloadExport = async (id: string) => {
    if (busy) return;setBusy("download");setNotice("");
    try { const result=await downloadAccountDataExport(id);downloadJson(result.filename,result.inline_data);setNotice("下载已开始"); }
    catch (caught) { setNotice(message(caught)); }
    finally { setBusy(""); }
  };

  const scheduleDeletion = async () => {
    if (!center || busy || dangerPhrase!=="注销账号") return;setBusy("deletion");setNotice("");
    try {
      const deletion=await requestAccountDeletion(crypto.randomUUID());
      setCenter({ ...center,deletion,profile:{ ...center.profile,account_status:"deletion_scheduled" } });setDangerPhrase("");setNotice("注销已排期，7 天冷静期内可撤销");
    } catch (caught) { setNotice(message(caught)); }
    finally { setBusy(""); }
  };

  const cancelDeletion = async () => {
    if (!center?.deletion || busy) return;setBusy("deletion");setNotice("");
    try {
      const deletion=await cancelAccountDeletion({ request_id:center.deletion.id,expected_version:center.deletion.version,idempotency_key:crypto.randomUUID() });
      setCenter({ ...center,deletion,profile:{ ...center.profile,account_status:"active" } });setNotice("账号注销已撤销");
    } catch (caught) { setNotice(message(caught)); }
    finally { setBusy(""); }
  };

  if (loading) return <p role="status" className="flex items-center justify-center gap-2 py-12 text-[11px] font-bold text-slate-500"><LoaderCircle size={15} className="animate-spin"/>正在读取账号资料</p>;
  if (!center) return <button type="button" onClick={()=>void load()} className="flex w-full flex-col items-center rounded-[18px] bg-rose-50 p-6 text-[11px] font-bold text-rose-700"><RefreshCw size={17} className="mb-2"/>{notice || "账号资料暂时无法读取"}</button>;
  const latestExport=center.exports[0];
  const activeDeletion=center.deletion && ["scheduled","executing"].includes(center.deletion.status) ? center.deletion : null;
  return <div className="space-y-3">
    <section className="rounded-[20px] bg-slate-950 p-4 text-white"><p className="flex items-center gap-2 text-[13px] font-extrabold"><ShieldCheck size={15}/>账号护照</p><p className="mt-1 text-[9px] leading-4 text-slate-300">资料和隐私设置存储在 PostgreSQL，权限只认受保护的身份声明。</p></section>
    {notice&&<p role="status" className="rounded-[12px] bg-indigo-50 px-3 py-2 text-[10px] text-indigo-800">{notice}</p>}
    <section className="rounded-[18px] border border-slate-200 bg-white p-4"><h4 className="flex items-center gap-2 text-[13px] font-extrabold"><UserRound size={15}/>公开资料</h4><label className="mt-3 block text-[10px] font-bold text-slate-600">昵称<input value={displayName} maxLength={40} onChange={event=>setDisplayName(event.target.value)} className="mt-1 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[12px] ring-1 ring-slate-200"/></label><label className="mt-3 block text-[10px] font-bold text-slate-600">个人简介<textarea value={bio} maxLength={160} onChange={event=>setBio(event.target.value)} className="mt-1 h-16 w-full resize-none rounded-[12px] bg-slate-50 p-3 text-[11px] ring-1 ring-slate-200"/></label><label className="mt-3 block text-[10px] font-bold text-slate-600">HTTPS 头像地址<input value={avatarUrl} onChange={event=>setAvatarUrl(event.target.value)} className="mt-1 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[10px] ring-1 ring-slate-200"/></label><button type="button" disabled={Boolean(busy)} onClick={()=>void saveProfile()} className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-[12px] bg-slate-950 text-[11px] font-extrabold text-white"><Save size={13}/>{busy==="profile"?"正在保存":"保存资料"}</button></section>
    <section className="rounded-[18px] border border-slate-200 bg-white p-4"><h4 className="mb-3 text-[13px] font-extrabold">隐私与创作偏好</h4><div className="space-y-2"><PreferenceSwitch checked={center.preferences.auto_save_creations} disabled={busy==="preferences"} label="自动保存创作" description="编辑时持续保存草稿" onChange={value=>void changePreference("auto_save_creations",value)}/><PreferenceSwitch checked={center.preferences.publish_public_by_default} disabled={busy==="preferences"} label="发布时默认公开" description="发布前仍会再次确认" onChange={value=>void changePreference("publish_public_by_default",value)}/><PreferenceSwitch checked={center.preferences.discoverable_profile} disabled={busy==="preferences"} label="允许搜索公开主页" description="关闭后不进入创作者搜索" onChange={value=>void changePreference("discoverable_profile",value)}/><PreferenceSwitch checked={center.preferences.personalized_recommendations} disabled={busy==="preferences"} label="个性化内容推荐" description="只使用账号内互动" onChange={value=>void changePreference("personalized_recommendations",value)}/><PreferenceSwitch checked={center.preferences.analytics_consent} disabled={busy==="preferences"} label="帮助改进产品" description="发送去标识化统计，默认关闭" onChange={value=>void changePreference("analytics_consent",value)}/></div></section>
    <section className="rounded-[18px] border border-slate-200 bg-white p-4"><h4 className="flex items-center gap-2 text-[13px] font-extrabold"><Database size={15}/>我的数据副本</h4>{latestExport&&<div className="mt-3 flex items-center justify-between rounded-[12px] bg-slate-50 p-3 text-[10px]"><span>{latestExport.status==="ready"?"可以下载":"正在处理"}</span>{latestExport.status==="ready"&&<button type="button" onClick={()=>void downloadExport(latestExport.id)} className="flex items-center gap-1 font-extrabold text-indigo-700"><Download size={12}/>下载</button>}</div>}<button type="button" disabled={Boolean(busy)} onClick={()=>void requestExport()} className="mt-3 h-10 w-full rounded-[12px] bg-indigo-50 text-[10px] font-extrabold text-indigo-700">申请数据导出</button></section>
    {identity.role==="admin"&&<MfaSettings/>}
    <section className="rounded-[18px] bg-rose-50 p-4 text-rose-800"><h4 className="flex items-center gap-2 text-[13px] font-extrabold"><Trash2 size={15}/>账号注销</h4><p className="mt-1 text-[9px] leading-4">注销有 7 天冷静期；店主或管理员需先完成权限移交。</p>{activeDeletion?<button type="button" disabled={Boolean(busy)} onClick={()=>void cancelDeletion()} className="mt-3 flex h-9 w-full items-center justify-center gap-2 rounded-[11px] bg-white text-[10px] font-extrabold"><Undo2 size={13}/>撤销注销</button>:<><input value={dangerPhrase} onChange={event=>setDangerPhrase(event.target.value)} placeholder="输入“注销账号”" className="mt-3 h-10 w-full rounded-[11px] bg-white px-3 text-[11px] ring-1 ring-rose-200"/><button type="button" disabled={dangerPhrase!=="注销账号"||Boolean(busy)} onClick={()=>void scheduleDeletion()} className="mt-2 h-9 w-full rounded-[11px] bg-rose-600 text-[10px] font-extrabold text-white disabled:opacity-40">确认排期</button></>}</section>
  </div>;
}
