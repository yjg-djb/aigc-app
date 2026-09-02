import { useCallback,useEffect,useRef,useState } from "react";
import { listMerchantPolicyOptions } from "./api";
import type { MerchantBrandOption,MerchantIpLicenseOption,MerchantPolicyOptionCollection,MerchantPolicyOptionPage } from "./types";

export type MerchantPolicyOptionsState={
  brands:MerchantBrandOption[];licenses:MerchantIpLicenseOption[];checkedAt:string|null;loading:boolean;error:string;
  brandHasMore:boolean;licenseHasMore:boolean;brandLoadingMore:boolean;licenseLoadingMore:boolean;brandError:string;licenseError:string;
  refresh:()=>void;loadMoreBrands:()=>void;loadMoreLicenses:()=>void;
};

function message(error:unknown,fallback:string){return error instanceof Error?error.message:fallback;}
function deduplicate<T extends {id:string}>(current:T[],next:T[]):T[]{return[...new Map([...current,...next].map(item=>[item.id,item])).values()];}
function assertPage(page:MerchantPolicyOptionPage,storeId:string,collection:MerchantPolicyOptionCollection,checkedAt?:string):void{
  if(page.store_id!==storeId||page.collection!==collection||(checkedAt!==undefined&&page.checked_at!==checkedAt))throw new Error("品牌与授权选项响应范围无效，请刷新后重试");
  if(collection!=="licenses"&&page.brand_has_more!==Boolean(page.brand_next_cursor)||collection!=="brands"&&page.license_has_more!==Boolean(page.license_next_cursor))throw new Error("品牌与授权选项续页回执无效，请刷新后重试");
}

export function useMerchantPolicyOptions(storeId:string,enabled:boolean):MerchantPolicyOptionsState{
  const [brands,setBrands]=useState<MerchantBrandOption[]>([]),[licenses,setLicenses]=useState<MerchantIpLicenseOption[]>([]);
  const [checkedAt,setCheckedAt]=useState<string|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState("");
  const [brandCursor,setBrandCursor]=useState<string|null>(null),[licenseCursor,setLicenseCursor]=useState<string|null>(null);
  const [brandHasMore,setBrandHasMore]=useState(false),[licenseHasMore,setLicenseHasMore]=useState(false);
  const [brandLoadingMore,setBrandLoadingMore]=useState(false),[licenseLoadingMore,setLicenseLoadingMore]=useState(false);
  const [brandError,setBrandError]=useState(""),[licenseError,setLicenseError]=useState("");
  const snapshotRevision=useRef(0),brandRevision=useRef(0),licenseRevision=useRef(0);

  const refresh=useCallback(()=>{
    const revision=++snapshotRevision.current;brandRevision.current+=1;licenseRevision.current+=1;
    setLoading(true);setError("");setBrandError("");setLicenseError("");setBrandLoadingMore(false);setLicenseLoadingMore(false);
    void listMerchantPolicyOptions({storeId,collection:"all",limit:20}).then(page=>{
      if(revision!==snapshotRevision.current)return;
      assertPage(page,storeId,"all");
      setBrands(page.brands);setLicenses(page.licenses);setCheckedAt(page.checked_at);
      setBrandCursor(page.brand_next_cursor);setLicenseCursor(page.license_next_cursor);setBrandHasMore(page.brand_has_more);setLicenseHasMore(page.license_has_more);
    }).catch(reason=>{
      if(revision!==snapshotRevision.current)return;
      setBrands([]);setLicenses([]);setCheckedAt(null);setBrandCursor(null);setLicenseCursor(null);setBrandHasMore(false);setLicenseHasMore(false);setError(message(reason,"无法读取品牌与授权选项"));
    }).finally(()=>{if(revision===snapshotRevision.current)setLoading(false);});
  },[storeId]);

  useEffect(()=>{
    if(!enabled){snapshotRevision.current+=1;brandRevision.current+=1;licenseRevision.current+=1;return;}
    let active=true;queueMicrotask(()=>{if(active)refresh();});return()=>{active=false;snapshotRevision.current+=1;brandRevision.current+=1;licenseRevision.current+=1;};
  },[enabled,refresh]);

  const loadMoreBrands=useCallback(()=>{
    if(!enabled||!checkedAt||!brandCursor||brandLoadingMore)return;
    const snapshot=snapshotRevision.current,revision=++brandRevision.current;setBrandLoadingMore(true);setBrandError("");
    void listMerchantPolicyOptions({storeId,collection:"brands",brandCursor,checkedAt,limit:20}).then(page=>{
      if(snapshot!==snapshotRevision.current||revision!==brandRevision.current)return;
      assertPage(page,storeId,"brands",checkedAt);
      setBrands(current=>deduplicate(current,page.brands));setBrandCursor(page.brand_next_cursor);setBrandHasMore(page.brand_has_more);
    }).catch(reason=>{if(snapshot===snapshotRevision.current&&revision===brandRevision.current)setBrandError(message(reason,"无法继续读取自有品牌"));}).finally(()=>{if(snapshot===snapshotRevision.current&&revision===brandRevision.current)setBrandLoadingMore(false);});
  },[brandCursor,brandLoadingMore,checkedAt,enabled,storeId]);

  const loadMoreLicenses=useCallback(()=>{
    if(!enabled||!checkedAt||!licenseCursor||licenseLoadingMore)return;
    const snapshot=snapshotRevision.current,revision=++licenseRevision.current;setLicenseLoadingMore(true);setLicenseError("");
    void listMerchantPolicyOptions({storeId,collection:"licenses",licenseCursor,checkedAt,limit:20}).then(page=>{
      if(snapshot!==snapshotRevision.current||revision!==licenseRevision.current)return;
      assertPage(page,storeId,"licenses",checkedAt);
      setLicenses(current=>deduplicate(current,page.licenses));setLicenseCursor(page.license_next_cursor);setLicenseHasMore(page.license_has_more);
    }).catch(reason=>{if(snapshot===snapshotRevision.current&&revision===licenseRevision.current)setLicenseError(message(reason,"无法继续读取 IP 授权"));}).finally(()=>{if(snapshot===snapshotRevision.current&&revision===licenseRevision.current)setLicenseLoadingMore(false);});
  },[checkedAt,enabled,licenseCursor,licenseLoadingMore,storeId]);

  return{brands,licenses,checkedAt,loading:enabled&&loading,error,brandHasMore,licenseHasMore,brandLoadingMore,licenseLoadingMore,brandError,licenseError,refresh,loadMoreBrands,loadMoreLicenses};
}
