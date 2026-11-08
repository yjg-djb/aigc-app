import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DisplayVehicleSelection } from "../../shared/ai/agentClient/index.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { studioVehiclesCopy as copy } from "../../shared/messages/studioVehicles.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { useCreativeMaterials } from "../materials/useCreativeMaterials.ts";

type PlatformVehicle = DisplayVehicleSelection & {readonly title:string;readonly contentPath:string};
const same=(a:DisplayVehicleSelection,b:DisplayVehicleSelection)=>a.id===b.id&&a.sha256===b.sha256&&a.revision===b.revision;

/** A selected reference is scoped to the active account, work, and verified asset version. */
export function useStudioVehicle(options:{client:AgentWorkspaceClient|null;active:boolean;workId:string|null;
  productKey?:string|null;selected:DisplayVehicleSelection|null;onSelect:(value:DisplayVehicleSelection|null)=>void}) {
  const {client,active,workId,selected}=options;
  const productKey=options.productKey??null,target=productKey?`product:${productKey}`:workId;
  const materials=useCreativeMaterials(1);
  const onSelect=useRef(options.onSelect);
  const [profile,setProfile]=useState<{workId:string;vehicle:boolean;failed?:boolean}|null>(null);
  const [platform,setPlatform]=useState<PlatformVehicle|null>(null);
  const [verified,setVerified]=useState<DisplayVehicleSelection|null>(null);
  const [pendingWork,setPendingWork]=useState<string|null>(null);
  const [loading,setLoading]=useState(false),[error,setError]=useState(""),[imageError,setImageError]=useState(false),[revision,setRevision]=useState(0);
  const currentWork=useRef(target);
  useLayoutEffect(()=>{onSelect.current=options.onSelect;currentWork.current=target;},[options.onSelect,target]);
  const restored=useRef("");
  useEffect(()=>{setPendingWork(null);setVerified(null);setPlatform(null);setError("");setImageError(false);restored.current="";materials.clear();},[target,client?.accountId]);
  useEffect(()=>{setImageError(false);},[selected?.id,selected?.sha256,selected?.revision]);
  useEffect(()=>{
    setProfile(null);
    if(!active||!client||!target)return;
    if(productKey){setProfile({workId:target,vehicle:true});return;}
    if(!workId)return;
    const abort=new AbortController();setLoading(true);
    void client.displayProductProfile("work",workId,abort.signal).then(value=>{
      if(!abort.signal.aborted)setProfile({workId,vehicle:value.subject==="vehicle"});
    },()=>{if(!abort.signal.aborted){setError(copy.unavailable);setProfile({workId,vehicle:false,failed:true});}})
      .finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    return()=>abort.abort();
  },[active,client,workId,target,productKey,revision]);
  const isVehicle=profile?.workId===target&&profile.vehicle;
  useEffect(()=>{
    if(!active||!client||!isVehicle)return;
    const abort=new AbortController();setLoading(true);
    void client.vehicleCatalog(abort.signal).then(items=>{
      if(!abort.signal.aborted){setPlatform(items[0]??null);setError("");}
    },()=>{if(!abort.signal.aborted)setError(copy.unavailable);})
      .finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    return()=>abort.abort();
  },[active,client,isVehicle,revision]);
  useEffect(()=>{
    if(active&&productKey&&target&&isVehicle&&platform&&!selected&&currentWork.current===target)
      onSelect.current({id:platform.id,sha256:platform.sha256,revision:platform.revision});
  },[active,productKey,target,isVehicle,platform,selected]);
  const uploadId=materials.items[0]?.id;
  useEffect(()=>{
    if(!active||!client||!isVehicle||!pendingWork||pendingWork!==target||!uploadId)return;
    const abort=new AbortController();setLoading(true);
    void client.vehicle(uploadId,abort.signal).then(value=>{
      if(!abort.signal.aborted&&currentWork.current===pendingWork){setVerified(value);onSelect.current(value);setPendingWork(null);setError("");}
    },()=>{if(!abort.signal.aborted)setError(copy.unavailable);})
      .finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    return()=>abort.abort();
  },[active,client,isVehicle,pendingWork,target,uploadId,revision]);
  useEffect(()=>{
    setVerified(null);
    if(!active||!client||!isVehicle||!selected)return;
    if(platform&&selected.id===platform.id){if(same(selected,platform))setVerified(selected);else setError(copy.unavailable);return;}
    if(!platform)return;
    const abort=new AbortController();setLoading(true);
    void client.vehicle(selected.id,abort.signal).then(value=>{
      if(!abort.signal.aborted){if(same(value,selected)){setVerified(value);setError("");}else setError(copy.unavailable);}
    },()=>{if(!abort.signal.aborted)setError(copy.unavailable);})
      .finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    if(uploadId!==selected.id&&restored.current!==selected.id){restored.current=selected.id;void materials.restore([selected.id]);}
    return()=>abort.abort();
  },[active,client,isVehicle,selected?.id,selected?.sha256,selected?.revision,platform?.id,platform?.sha256,uploadId,revision]);
  const verifiedSelection=!!selected&&!!verified&&same(selected,verified);
  const preview=!imageError&&active&&client&&isVehicle&&verifiedSelection&&platform&&selected!.id===platform.id&&mobileApiConfiguration.status==="configured"
    ? mobileApiConfiguration.baseUrl+platform.contentPath
    : !imageError&&active&&client&&isVehicle&&verifiedSelection&&uploadId===selected!.id ? materials.items[0]?.previewUrl : undefined;
  return {isVehicle,supportsOriginal:!productKey,profileReady:!target||profile?.workId===target&&!profile.failed,selected,platform,preview,ready:productKey?!!selected&&!!preview:!selected||!!preview,busy:loading||materials.busy,error:error||materials.error,
    onImageError:()=>{setImageError(true);setError(copy.unavailable);},
    retry:()=>{setError("");setImageError(false);restored.current="";setRevision(value=>value+1);if(materials.canRetry)void materials.retry();},
    useOriginal:()=>{if(productKey)return;setPendingWork(null);setVerified(null);materials.clear();onSelect.current(null);},
    usePlatform:()=>{if(!platform)return;setPendingWork(null);materials.clear();onSelect.current({id:platform.id,sha256:platform.sha256,revision:platform.revision});},
    async upload(){if(!target)return;materials.clear();setError("");setPendingWork(target);await materials.album(true);},
  };
}
