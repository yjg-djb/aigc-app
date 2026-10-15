import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {candidate,assertMaterialsCandidate,materialsCandidateForBuild} from "../config/materials-main-candidate.cjs";
const require=createRequire(import.meta.url),pkg=JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8"));
const eas=JSON.parse(await readFile(new URL("../eas.json",import.meta.url),"utf8")),now=Date.parse(candidate.acceptedAt)+1000;
test("materials remain an exact, expiring internal iOS and Android candidate",()=>{
 for(const profile of candidate.profiles)assert.equal(materialsCandidateForBuild({...eas.build[profile].env,EAS_BUILD_PROFILE:profile},pkg,eas,now).id,candidate.id);
 for(const changed of [{productionEligible:true},{buildAuthorized:true},{camera:true},{microphone:true},{backgroundUpload:true},{expiresAt:"2027-01-01"},{packages:[candidate.packages[0],candidate.packages[0],candidate.packages[2]]}])
   assert.throws(()=>assertMaterialsCandidate({...candidate,...changed},now));
 for(const time of [Date.parse(candidate.acceptedAt)-1,Date.parse(candidate.expiresAt),NaN])assert.throws(()=>assertMaterialsCandidate(candidate,time));
 for(const changed of [{MOBILE_ENV:"production"},{EXPO_PUBLIC_API_BASE_URL:"https://other.invalid"},{EAS_BUILD:"true"},{EAS_BUILD_PLATFORM:"web"},{EAS_BUILD_PROFILE:"production"},{MOBILE_ANDROID_APPLICATION_ID:"com.other.app"}])
   assert.throws(()=>materialsCandidateForBuild({...eas.build.development.env,...changed},pkg,eas,now));
});
test("real picker config plugin has photo rationale but no camera/microphone permission and is repeatable",async()=>{
 const {compileModsAsync}=require("expo/config-plugins");
 const imported=require("expo-image-picker/app.plugin.js"),withPicker=imported.default??imported;
 const compile=async(twice)=>{
   let config={name:"Materials candidate permission test",slug:"materials-permissions",ios:{bundleIdentifier:"com.fcztcx.mobile"},android:{package:"com.fcztcx.mobile"}};
   const options={photosPermission:"用于选择你要发布或用于 AI 创作的图片和视频",cameraPermission:false,microphonePermission:false};
   config=withPicker(config,options);if(twice)config=withPicker(config,options);
   return (await compileModsAsync(config,{projectRoot:fileURLToPath(new URL("../",import.meta.url)),platforms:["ios","android"],introspect:true}))._internal.modResults;
 };
 const first=await compile(false),second=await compile(true);
 assert.deepEqual(first,second);
 assert.equal(first.ios.infoPlist.NSPhotoLibraryUsageDescription,"用于选择你要发布或用于 AI 创作的图片和视频");
 for(const key of ["NSCameraUsageDescription","NSMicrophoneUsageDescription"])assert.equal(first.ios.infoPlist[key],undefined);
 const permissions=first.android.manifest.manifest["uses-permission"]??[];
 for(const name of ["android.permission.CAMERA","android.permission.RECORD_AUDIO"]){
   assert.ok(!permissions.some(p=>p.$["android:name"]===name&&p.$["tools:node"]!=="remove"));
 }
});
