import { createPublicKey,type JsonWebKeyInput,type KeyObject } from "node:crypto";

import type { IdentityJwk } from "./identity-jwks.ts";

function keyUnavailable():Error {
  return Object.assign(new Error("身份签名密钥暂时不可用"),{statusCode:503,code:"IDENTITY_PROVIDER_UNAVAILABLE",expose:true});
}

function invalidAlgorithm():Error {
  return Object.assign(new Error("登录状态无效或已过期"),{statusCode:401,code:"AUTHENTICATION_REQUIRED",expose:true});
}

function permitsVerification(jwk:IdentityJwk):boolean {
  if(jwk.use!==undefined && jwk.use!=="sig") return false;
  const operations=jwk.key_ops;
  return operations===undefined || Array.isArray(operations) && operations.includes("verify")
    && operations.every(operation=>operation==="sign" || operation==="verify")
    && new Set(operations).size===operations.length;
}

export function selectIdentityVerificationKey(keys:readonly IdentityJwk[],keyId:string,algorithm:string):KeyObject|null {
  const candidates=keys.filter(key=>key.kid===keyId && (key.alg===undefined || key.alg===algorithm) && permitsVerification(key));
  if(candidates.length===0) return null;
  if(candidates.length!==1) throw keyUnavailable();
  let publicKey:KeyObject;
  try {publicKey=createPublicKey({key:candidates[0] as JsonWebKeyInput["key"],format:"jwk"});}
  catch {throw keyUnavailable();}
  const kind=publicKey.asymmetricKeyType;
  const compatible=algorithm==="RS256" && kind==="rsa" && (publicKey.asymmetricKeyDetails?.modulusLength ?? 0)>=2048
    || algorithm==="ES256" && kind==="ec" && publicKey.asymmetricKeyDetails?.namedCurve==="prime256v1"
    || algorithm==="EdDSA" && (kind==="ed25519" || kind==="ed448");
  if(!compatible) throw invalidAlgorithm();
  return publicKey;
}
