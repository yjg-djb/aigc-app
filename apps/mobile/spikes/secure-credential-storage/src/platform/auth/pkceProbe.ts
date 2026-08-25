import {
  AuthRequest,
  CodeChallengeMethod,
  ResponseType,
  makeRedirectUri,
  type DiscoveryDocument
} from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";

import { authPolicy } from "./authPolicy";

WebBrowser.maybeCompleteAuthSession();

const approvedDiscoveryShape: DiscoveryDocument = {
  authorizationEndpoint: `${authPolicy.issuer}/protocol/openid-connect/auth`,
  tokenEndpoint: `${authPolicy.issuer}/protocol/openid-connect/token`
};

export type PkceProbeResult = {
  method: "S256";
  challengePresent: boolean;
  redirectSchemeValid: boolean;
  openedIdentityProvider: false;
};

export async function runLocalPkceProbe(): Promise<PkceProbeResult> {
  const redirectUri = makeRedirectUri({
    native: `${authPolicy.redirectScheme}://${authPolicy.callbackPath}`,
    scheme: authPolicy.redirectScheme,
    path: authPolicy.callbackPath
  });
  const request = new AuthRequest({
    clientId: authPolicy.clientId,
    redirectUri,
    responseType: ResponseType.Code,
    scopes: ["openid"],
    usePKCE: true,
    codeChallengeMethod: CodeChallengeMethod.S256
  });
  const authorizationUrl = await request.makeAuthUrlAsync(approvedDiscoveryShape);
  const parsed = new URL(authorizationUrl);
  return {
    method: "S256",
    challengePresent: Boolean(parsed.searchParams.get("code_challenge")),
    redirectSchemeValid: redirectUri === authPolicy.redirectUri,
    openedIdentityProvider: false
  };
}
