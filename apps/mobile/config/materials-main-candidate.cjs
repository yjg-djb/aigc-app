const candidate=require("./materials-main-candidate.json");
const versions={"expo-image-picker":"57.0.7","expo-file-system":"57.0.1","expo-image-loader":"57.0.1"};
const deny=()=>{throw Error("MATERIALS_INTERNAL_CANDIDATE_DENIED");};
function assertMaterialsCandidate(value=candidate,now=Date.now()){
  if(value.id!=="creation-materials-internal-20261206-v1"||value.status!=="accepted-internal-candidate-only"
    ||value.productionEligible!==false||value.buildAuthorized!==false||value.camera!==false||value.microphone!==false||value.backgroundUpload!==false
    ||value.acceptedAt!=="2026-12-06T03:00:00.000Z"||value.expiresAt!=="2026-12-13T03:00:00.000Z"
    ||!Number.isFinite(now)||now<Date.parse(value.acceptedAt)||now>=Date.parse(value.expiresAt)
    ||value.apiBaseUrl!=="https://staging.fcztcx.com/mobile-candidate/app-api"
    ||JSON.stringify(value.platforms)!=='["ios","android"]'||JSON.stringify(value.profiles)!=='["development","internal-release","internal-video-android"]'||value.adr!=='docs/adr/ADR-0016-支付宝素材视频语音内部候选第六窗口续期.md'
    ||value.packages.length!==3||new Set(value.packages.map(p=>p.name)).size!==3||value.packages.some(p=>versions[p.name]!==p.version))deny();
  return value;
}
function materialsCandidateForBuild(env,pkg,eas,now=Date.now()){
  assertMaterialsCandidate(candidate,now);
  if(!["development","staging"].includes(env.MOBILE_ENV)||env.EXPO_PUBLIC_API_BASE_URL!==candidate.apiBaseUrl
    ||env.MOBILE_IOS_BUNDLE_ID!=="com.fcztcx.mobile"||env.MOBILE_ANDROID_APPLICATION_ID!=="com.fcztcx.mobile"
    ||Object.entries(versions).some(([name,version])=>pkg.dependencies?.[name]!==version))deny();
  if(env.EAS_BUILD==="true"&&(!env.EAS_BUILD_PROFILE||!env.EAS_BUILD_PLATFORM))deny();
  if(env.EAS_BUILD_PLATFORM&&!candidate.platforms.includes(env.EAS_BUILD_PLATFORM))deny();
  if(env.EAS_BUILD_PROFILE&&(!candidate.profiles.includes(env.EAS_BUILD_PROFILE)||eas.build?.[env.EAS_BUILD_PROFILE]?.distribution!=="internal"))deny();
  return candidate;
}
module.exports={candidate,assertMaterialsCandidate,materialsCandidateForBuild};
