import { useCallback,useEffect,useRef,useState } from "react";
import { Camera,CheckCircle2,Clock3,Database,Download,Loader2,RefreshCw,ShieldCheck,Trash2,Undo2,UserRound } from "lucide-react";

import type { ProfileIdentity } from "../domain/profile";
import {
  cancelAccountDeletion,
  downloadAccountDataExport,
  getAccountCenter,
  requestAccountDataExport,
  requestAccountDeletion,
  updateAccountPreferences,
  updateAccountProfile,
} from "../services/api/account";
import { describeApiError,formatApiErrorMessage } from "../services/api/errors";
import type { AccountCenter,AccountDataExport,AccountPreferences } from "../services/api/types";
import { deleteProfileAvatar,uploadProfileAvatar } from "../services/supabase";
import { setConversionFunnelConsent } from "../services/conversionFunnel";

const DEFAULT_AVATAR="https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=160&h=160&fit=crop&auto=format";

function formatTime(value?:string | null) {
  if (!value) return "尚未同步";
  return new Intl.DateTimeFormat("zh-CN",{ month:"short",day:"numeric",hour:"2-digit",minute:"2-digit" }).format(new Date(value));
}

function exportStatus(item:AccountDataExport) {
  if (item.status==="pending") return "等待处理";
  if (item.status==="processing") return "正在整理";
  if (item.status==="ready") return "可下载";
  if (item.status==="expired") return "已过期";
  if (item.status==="failed") return "处理失败";
  return "已取消";
}

function downloadInlineJson(filename:string,data:unknown) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{ type:"application/json" }));
  const anchor=document.createElement("a");
  anchor.href=url;anchor.download=filename;anchor.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),0);
}

function PreferenceSwitch({ checked,description,disabled,label,onChange }:{ checked:boolean;description:string;disabled:boolean;label:string;onChange:(value:boolean)=>void }) {
  return <button type="button" disabled={disabled} aria-pressed={checked} aria-label={`${label}：${description}`} onClick={()=>onChange(!checked)} className="flex w-full items-center justify-between gap-3 rounded-[15px] bg-slate-50 px-3.5 py-3 text-left transition-colors disabled:opacity-50"><span><span className="block text-[12px] font-extrabold text-slate-800">{label}</span><span className="mt-0.5 block text-[9px] leading-4 text-slate-500">{description}</span></span><span className={`relative h-6 w-10 flex-shrink-0 rounded-full transition-colors ${checked?"bg-indigo-600":"bg-slate-300"}`}><span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${checked?"translate-x-5":"translate-x-1"}`}/></span></button>;
}

export function AccountCenterPanel({ identity,onIdentityChange }:{ identity:ProfileIdentity;onIdentityChange:(identity:ProfileIdentity)=>void }) {
  const [center,setCenter]=useState<AccountCenter | null>(null);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState("");
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [displayName,setDisplayName]=useState(identity.displayName);
  const [bio,setBio]=useState("");
  const [avatarFile,setAvatarFile]=useState<File | null>(null);
  const [avatarPreview,setAvatarPreview]=useState(identity.avatarUrl || DEFAULT_AVATAR);
  const [dangerOpen,setDangerOpen]=useState(false);
  const [dangerPhrase,setDangerPhrase]=useState("");
  const avatarPreviewRef=useRef<string | null>(null);
  const loadedScopeRef=useRef("");
  const accountScopeKey=`${identity.email || "local"}:${identity.isDemo}:${identity.role}`;

  const load=useCallback(async()=>{
    setLoading(true);setError("");
    try {
      const next=await getAccountCenter();
      setCenter(next);setDisplayName(next.profile.display_name);setBio(next.profile.bio || "");
      setAvatarPreview(next.profile.avatar_url || identity.avatarUrl || DEFAULT_AVATAR);
      onIdentityChange({ ...identity,displayName:next.profile.display_name,avatarUrl:next.profile.avatar_url || identity.avatarUrl || DEFAULT_AVATAR });
    } catch (loadError) {
      setError(formatApiErrorMessage(describeApiError(loadError,"账号资料暂时无法读取")));
    } finally { setLoading(false); }
  },[identity,onIdentityChange]);

  useEffect(()=>{
    if (loadedScopeRef.current===accountScopeKey) return undefined;
    loadedScopeRef.current=accountScopeKey;
    const timer=window.setTimeout(()=>void load(),0);
    return()=>{ window.clearTimeout(timer);if (avatarPreviewRef.current) URL.revokeObjectURL(avatarPreviewRef.current); };
  },[accountScopeKey,load]);

  const chooseAvatar=(file?:File) => {
    if (!file) return;
    if (!identity.isDemo && !["image/jpeg","image/png","image/webp"].includes(file.type)) { setNotice("头像仅支持 JPG、PNG 或 WebP");return; }
    if (file.size>2*1024*1024) { setNotice("头像文件需小于 2 MB");return; }
    if (avatarPreviewRef.current) URL.revokeObjectURL(avatarPreviewRef.current);
    const preview=URL.createObjectURL(file);avatarPreviewRef.current=preview;
    setAvatarFile(file);setAvatarPreview(preview);setNotice(identity.isDemo?"演示模式只预览头像，不会上传文件":"新头像会在保存资料时上传");
  };

  const saveProfile=async()=>{
    if (!center || busy) return;
    if (!displayName.trim() || displayName.trim().length>40 || bio.trim().length>160) { setNotice("昵称需填写且不超过 40 字，简介不超过 160 字");return; }
    setBusy("profile");setNotice("");
    let uploaded:{ objectPath:string;publicUrl:string } | null=null;
    try {
      if (avatarFile && !identity.isDemo) uploaded=await uploadProfileAvatar(avatarFile);
      const previousPath=center.profile.avatar_object_path || null;
      const updated=await updateAccountProfile({
        expected_version:center.profile.version,display_name:displayName.trim(),bio:bio.trim() || null,
        avatar_url:uploaded?.publicUrl || center.profile.avatar_url || null,
        avatar_object_path:uploaded?.objectPath || center.profile.avatar_object_path || null,
        idempotency_key:crypto.randomUUID(),
      });
      setCenter(current=>current ? { ...current,profile:updated } : current);
      const nextIdentity={ ...identity,displayName:updated.display_name,avatarUrl:updated.avatar_url || identity.avatarUrl || DEFAULT_AVATAR };
      onIdentityChange(nextIdentity);setAvatarPreview(nextIdentity.avatarUrl);setAvatarFile(null);
      if (avatarPreviewRef.current) { URL.revokeObjectURL(avatarPreviewRef.current);avatarPreviewRef.current=null; }
      if (uploaded && previousPath && previousPath!==uploaded.objectPath) void deleteProfileAvatar(previousPath).catch(()=>undefined);
      setNotice(identity.isDemo?"演示资料已保存到本机":"个人资料已按账号保存");
    } catch (saveError) {
      if (uploaded) void deleteProfileAvatar(uploaded.objectPath).catch(()=>undefined);
      setNotice(formatApiErrorMessage(describeApiError(saveError,"个人资料保存失败")));
    } finally { setBusy(""); }
  };

  const changePreference=async(key:keyof Omit<AccountPreferences,"version"|"updated_at">,value:boolean)=>{
    if (!center || busy) return;
    const previous=center.preferences;
    const optimistic={ ...previous,[key]:value };
    setCenter(current=>current ? { ...current,preferences:optimistic } : current);setBusy("preferences");setNotice("");
    try {
      const updated=await updateAccountPreferences({ ...optimistic,expected_version:previous.version,idempotency_key:crypto.randomUUID() });
      setCenter(current=>current ? { ...current,preferences:updated } : current);
      if (key==="analytics_consent") setConversionFunnelConsent(!identity.isDemo && updated.analytics_consent);
      setNotice(identity.isDemo?"演示偏好已保存到本机":"隐私偏好已跨设备同步");
    } catch (saveError) {
      setCenter(current=>current ? { ...current,preferences:previous } : current);
      setNotice(formatApiErrorMessage(describeApiError(saveError,"隐私偏好保存失败")));
    } finally { setBusy(""); }
  };

  const requestExport=async()=>{
    if (!center || busy) return;setBusy("export");setNotice("");
    try {
      const item=await requestAccountDataExport(crypto.randomUUID());
      setCenter(current=>current ? { ...current,exports:[item,...current.exports.filter(existing=>existing.id!==item.id)].slice(0,5) } : current);
      setNotice(item.status==="ready"?"演示数据已整理，可以下载":"数据导出已进入安全队列，完成后保留 24 小时");
    } catch (requestError) { setNotice(formatApiErrorMessage(describeApiError(requestError,"数据导出申请失败"))); }
    finally { setBusy(""); }
  };

  const downloadExport=async(item:AccountDataExport)=>{
    if (busy) return;setBusy(`download:${item.id}`);setNotice("");
    try {
      const download=await downloadAccountDataExport(item.id);
      if (download.inline_data) downloadInlineJson(download.filename || "ido-account-export.json",download.inline_data);
      else if (download.url) window.open(download.url,"_blank","noopener,noreferrer");
      else throw new Error("导出地址不存在");
      setNotice("下载已开始；真实导出链接 60 秒后失效");
    } catch (downloadError) { setNotice(formatApiErrorMessage(describeApiError(downloadError,"导出文件下载失败"))); }
    finally { setBusy(""); }
  };

  const scheduleDeletion=async()=>{
    if (!center || busy || dangerPhrase!=="注销账号") return;setBusy("deletion");setNotice("");
    try {
      const deletion=await requestAccountDeletion(crypto.randomUUID());
      setCenter(current=>current ? { ...current,deletion,profile:{ ...current.profile,account_status:"deletion_scheduled" } } : current);
      setDangerOpen(false);setDangerPhrase("");
      setNotice(identity.isDemo?"演示注销流程已排期，不会删除真实账号":"注销已排期；冷静期内可随时撤销");
    } catch (requestError) { setNotice(formatApiErrorMessage(describeApiError(requestError,"注销申请失败"))); }
    finally { setBusy(""); }
  };

  const cancelDeletion=async()=>{
    if (!center?.deletion || busy) return;setBusy("deletion");setNotice("");
    try {
      const deletion=await cancelAccountDeletion({ request_id:center.deletion.id,expected_version:center.deletion.version,idempotency_key:crypto.randomUUID() });
      setCenter(current=>current ? { ...current,deletion,profile:{ ...current.profile,account_status:"active" } } : current);
      setNotice("账号注销已撤销");
    } catch (cancelError) { setNotice(formatApiErrorMessage(describeApiError(cancelError,"注销撤销失败"))); }
    finally { setBusy(""); }
  };

  if (loading) return <div className="flex items-center justify-center gap-2 rounded-[20px] bg-slate-50 py-16 text-[11px] font-bold text-slate-500"><Loader2 size={15} className="animate-spin"/>正在读取账号护照</div>;
  if (error || !center) return <button type="button" onClick={()=>void load()} className="flex w-full flex-col items-center rounded-[20px] bg-rose-50 px-5 py-12 text-center text-[11px] font-bold leading-5 text-rose-700"><RefreshCw size={17} className="mb-2"/>{error || "账号资料暂时无法读取"}<span className="mt-1 text-[9px]">点击重新载入</span></button>;

  const activeDeletion=center.deletion && ["scheduled","executing"].includes(center.deletion.status) ? center.deletion : null;
  const latestExport=center.exports[0];
  const preferenceBusy=busy==="preferences";

  return <div className="space-y-3">
    <section className="relative overflow-hidden rounded-[22px] bg-slate-950 p-4 text-white shadow-xl">
      <div className="absolute inset-x-0 top-0 h-1" style={{ background:"linear-gradient(90deg,#6366f1,#a855f7,#22d3ee)" }}/>
      <div className="flex items-start justify-between gap-3"><div><p className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-cyan-200">IDO account passport</p><h4 className="mt-2 text-[18px] font-extrabold">账号护照</h4><p className="mt-1 text-[10px] leading-5 text-slate-300">资料用于公开展示，权限只认受保护的账号角色。</p></div><span className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-white/10 ring-1 ring-white/15"><ShieldCheck size={18}/></span></div>
      <div className="mt-4 flex items-center justify-between rounded-[15px] bg-white/8 px-3 py-2.5 ring-1 ring-white/10"><span className="flex items-center gap-2 text-[10px] font-bold"><CheckCircle2 size={13} className="text-cyan-300"/>{identity.email?"邮箱身份已连接":"本地演示身份"}</span><span className="text-[9px] text-slate-400">同步于 {formatTime(center.profile.updated_at)}</span></div>
    </section>

    {notice&&<p role="status" className="rounded-[13px] bg-indigo-50 px-3 py-2.5 text-[10px] leading-5 text-indigo-800">{notice}</p>}

    <section className="rounded-[20px] border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center gap-2"><UserRound size={15} className="text-indigo-600"/><div><h4 className="text-[13px] font-extrabold text-slate-950">公开资料</h4><p className="text-[9px] text-slate-500">昵称与头像会显示在作品和评论中</p></div></div>
      <div className="flex items-center gap-3"><div className="h-16 w-16 overflow-hidden rounded-[20px] bg-slate-100 ring-1 ring-slate-200"><img src={avatarPreview} alt="头像预览" className="h-full w-full object-cover"/></div><div className="flex-1"><label className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[10px] font-extrabold ${identity.isDemo?"bg-slate-100 text-slate-400":"cursor-pointer bg-slate-950 text-white"}`}><Camera size={13}/>{identity.isDemo?"演示模式不上传":"更换头像"}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={identity.isDemo||Boolean(busy)} className="sr-only" onChange={event=>chooseAvatar(event.target.files?.[0])}/></label><p className="mt-1.5 text-[9px] text-slate-400">JPG / PNG / WebP，最大 2 MB</p></div></div>
      <label className="mt-4 block text-[10px] font-extrabold text-slate-600">昵称<input value={displayName} maxLength={40} onChange={event=>setDisplayName(event.target.value)} className="mt-1.5 h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[12px] font-bold text-slate-900 ring-1 ring-slate-200"/></label>
      <label className="mt-3 block text-[10px] font-extrabold text-slate-600">个人简介<textarea value={bio} maxLength={160} onChange={event=>setBio(event.target.value)} placeholder="介绍你的创作方向" className="mt-1.5 h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 text-slate-900 ring-1 ring-slate-200"/></label>
      <div className="mt-1 text-right text-[9px] text-slate-400">{bio.length}/160</div>
      <button type="button" disabled={Boolean(busy)} onClick={()=>void saveProfile()} className="mt-2 h-11 w-full rounded-[14px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-40">{busy==="profile"?"正在保存":"保存公开资料"}</button>
    </section>

    <section className="rounded-[20px] border border-slate-200 bg-white p-4 shadow-sm"><div className="mb-3 flex items-center gap-2"><ShieldCheck size={15} className="text-indigo-600"/><div><h4 className="text-[13px] font-extrabold text-slate-950">隐私与创作偏好</h4><p className="text-[9px] text-slate-500">这些设置跟随当前账号跨设备同步</p></div></div><div className="space-y-2"><PreferenceSwitch checked={center.preferences.auto_save_creations} disabled={preferenceBusy} label="自动保存创作" description="编辑时持续保存未完成草稿" onChange={value=>void changePreference("auto_save_creations",value)}/><PreferenceSwitch checked={center.preferences.publish_public_by_default} disabled={preferenceBusy} label="发布时默认公开" description="提交发布前仍会再次确认" onChange={value=>void changePreference("publish_public_by_default",value)}/><PreferenceSwitch checked={center.preferences.discoverable_profile} disabled={preferenceBusy} label="允许搜索我的公开主页" description="关闭后不进入创作者搜索结果" onChange={value=>void changePreference("discoverable_profile",value)}/><PreferenceSwitch checked={center.preferences.personalized_recommendations} disabled={preferenceBusy} label="个性化内容推荐" description="使用账号内互动改善推荐，不跨站跟踪" onChange={value=>void changePreference("personalized_recommendations",value)}/><PreferenceSwitch checked={center.preferences.analytics_consent} disabled={preferenceBusy} label="帮助改进产品" description="发送去标识化使用统计，默认关闭" onChange={value=>void changePreference("analytics_consent",value)}/></div></section>

    <section className="rounded-[20px] border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-start gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-cyan-50 text-cyan-700"><Database size={16}/></span><div className="min-w-0 flex-1"><h4 className="text-[13px] font-extrabold text-slate-950">我的数据副本</h4><p className="mt-1 text-[9px] leading-4 text-slate-500">导出资料、作品、订单和互动记录。真实文件为私有 JSON，链接仅保留 60 秒。</p></div></div>{latestExport&&<div className="mt-3 flex items-center justify-between rounded-[13px] bg-slate-50 px-3 py-2.5"><span><span className="block text-[10px] font-extrabold text-slate-700">{exportStatus(latestExport)}</span><span className="mt-0.5 block text-[9px] text-slate-400">申请于 {formatTime(latestExport.requested_at)}</span></span>{latestExport.status==="ready"&&<button type="button" disabled={Boolean(busy)} onClick={()=>void downloadExport(latestExport)} className="flex h-8 items-center gap-1 rounded-full bg-white px-3 text-[9px] font-extrabold text-indigo-700 ring-1 ring-slate-200"><Download size={12}/>下载</button>}</div>}<button type="button" disabled={Boolean(busy)||["pending","processing"].includes(latestExport?.status || "")} onClick={()=>void requestExport()} className="mt-3 h-10 w-full rounded-[13px] bg-indigo-50 text-[10px] font-extrabold text-indigo-700 disabled:opacity-40">{busy==="export"?"正在提交":latestExport&&["pending","processing"].includes(latestExport.status)?"导出正在处理中":"申请新的数据导出"}</button></section>

    <section className="rounded-[20px] border border-slate-200 bg-rose-50 p-4"><div className="flex items-start gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-white text-rose-600 ring-1 ring-rose-100"><Trash2 size={16}/></span><div className="min-w-0 flex-1"><h4 className="text-[13px] font-extrabold text-rose-800">账号注销</h4><p className="mt-1 text-[9px] leading-4 text-rose-700">注销有 7 天冷静期。到期后认证身份将不可逆停用，私有数据被清理，资料被匿名化；法定交易与审计凭证去标识化保留。店主或有效平台角色需先完成移交。</p></div></div>{activeDeletion?<div className="mt-3 rounded-[14px] bg-white p-3 ring-1 ring-rose-100"><p className="flex items-center gap-1.5 text-[10px] font-extrabold text-rose-800"><Clock3 size={13}/>{activeDeletion.status==="executing"?"正在执行注销":"注销已排期"}</p><p className="mt-1 text-[9px] text-slate-500">计划时间：{formatTime(activeDeletion.scheduled_for)}</p>{activeDeletion.status==="scheduled"&&<button type="button" disabled={Boolean(busy)} onClick={()=>void cancelDeletion()} className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-[12px] bg-slate-950 text-[10px] font-extrabold text-white"><Undo2 size={13}/>撤销注销</button>}</div>:<>{dangerOpen?<div className="mt-3 rounded-[14px] bg-white p-3 ring-1 ring-rose-100"><p className="text-[9px] leading-4 text-slate-600">输入“注销账号”确认排期。敏感操作需要最近 10 分钟内完成重新登录、验证码或 MFA 验证；仅刷新令牌不算重新认证。</p><input value={dangerPhrase} onChange={event=>setDangerPhrase(event.target.value)} placeholder="注销账号" aria-label="输入注销账号确认" className="mt-2 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] ring-1 ring-slate-200"/><div className="mt-2 grid grid-cols-2 gap-2"><button type="button" onClick={()=>{setDangerOpen(false);setDangerPhrase("");}} className="h-9 rounded-[11px] bg-slate-100 text-[10px] font-extrabold text-slate-600">暂不注销</button><button type="button" disabled={dangerPhrase!=="注销账号"||Boolean(busy)} onClick={()=>void scheduleDeletion()} className="h-9 rounded-[11px] bg-rose-600 text-[10px] font-extrabold text-white disabled:opacity-35">确认排期</button></div></div>:<button type="button" onClick={()=>setDangerOpen(true)} className="mt-3 h-10 w-full rounded-[13px] bg-white text-[10px] font-extrabold text-rose-700 ring-1 ring-rose-200">了解并申请注销</button>}</>}</section>
  </div>;
}
