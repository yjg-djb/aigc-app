import * as Picker from "expo-image-picker";
import * as Files from "expo-file-system/legacy";
import { File } from "expo-file-system";
import { Platform } from "react-native";
import { mobileApiConfiguration } from "../../../shared/config/mobileRuntime.ts";
import { MobileApiError } from "../../network/apiError.ts";

export type AlbumFile = { readonly uri:string; readonly name:string; readonly contentType:string; readonly byteLength:number; readonly md5:string };
const error=(code:string,message:string)=>new MobileApiError({kind:"configuration",code,message});
const ALLOWED_API_BASE_URLS = new Set([
  "https://staging.fcztcx.com/mobile-candidate/app-api",
  "https://api.fcztcx.com/app-api",
]);
/** Explicit system-picker action only; no camera, recording, base64 or library scan. */
export async function pickAlbumFile(imagesOnly:boolean):Promise<AlbumFile|null>{
  if(!["ios","android"].includes(Platform.OS)||mobileApiConfiguration.status!=="configured"
    ||!ALLOWED_API_BASE_URLS.has(mobileApiConfiguration.baseUrl))
    throw error("MATERIAL_PICKER_UNAVAILABLE","请在手机 APP 中选择相册素材");
  const result=await Picker.launchImageLibraryAsync({mediaTypes:imagesOnly?["images"]:["images","videos"],
    allowsMultipleSelection:false,allowsEditing:false,base64:false,exif:false,quality:0.9,
    preferredAssetRepresentationMode:Picker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    videoExportPreset:Picker.VideoExportPreset.H264_1920x1080});
  if(result.canceled)return null;
  const asset=result.assets[0];if(!asset||!asset.uri.startsWith("file://"))throw error("MATERIAL_FILE_INVALID","未能读取所选文件，请重新选择");
  const info=await Files.getInfoAsync(asset.uri,{md5:true});
  if(!info.exists||info.isDirectory||!("md5" in info)||!info.md5)throw error("MATERIAL_FILE_INVALID","未能读取所选文件，请重新选择");
  const rawType=(asset.mimeType??(asset.type==="video"?"video/mp4":"image/jpeg")).toLowerCase();
  const contentType=rawType==="image/jpg"?"image/jpeg":rawType;
  const allowed=imagesOnly?["image/jpeg","image/png","image/webp"]:["image/jpeg","image/png","image/webp","video/mp4","video/quicktime"];
  if(!allowed.includes(contentType))throw error("MATERIAL_FORMAT_UNSUPPORTED",imagesOnly?"请选择 JPG、PNG 或 WebP 格式的图片":"请选择 JPG、PNG、WebP 图片或 MP4、MOV 视频");
  const limit=asset.type==="video"?50*1024*1024:8*1024*1024;
  if(info.size>limit)throw error("MATERIAL_FILE_TOO_LARGE",asset.type==="video"?"视频不能超过 50 MB":"图片不能超过 8 MB");
  return {uri:asset.uri,name:(asset.fileName??(asset.type==="video"?"视频":"图片")).slice(0,120),contentType,byteLength:info.size,md5:info.md5};
}
/** Reads the already selected local image through the platform adapter; feature code never touches native files. */
export async function readAlbumImageBytes(file:AlbumFile):Promise<Uint8Array>{
  if(!["image/jpeg","image/png","image/webp"].includes(file.contentType)||file.byteLength<16||file.byteLength>8*1024*1024)throw error("MATERIAL_FILE_INVALID","未能读取所选图片，请重新选择");
  const source=new File(file.uri);if(!source.exists||source.size!==file.byteLength)throw error("MATERIAL_FILE_INVALID","所选图片已变化，请重新选择");
  const bytes=await source.bytes();if(bytes.byteLength!==file.byteLength)throw error("MATERIAL_FILE_INVALID","所选图片已变化，请重新选择");return bytes;
}
