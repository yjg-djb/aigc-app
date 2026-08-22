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

const localOnlyDiscovery: DiscoveryDocument = {
  authorizationEndpoint: "https://identity.invalid/protocol/openid-connect/auth",
  tokenEndpoint: "https://identity.invalid/protocol/openid-connect/token"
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
    clientId: "local-policy-probe-not-a-client",
    redirectUri,
    responseType: ResponseType.Code,
    scopes: ["openid"],
    usePKCE: true,
    codeChallengeMethod: CodeChallengeMethod.S256
  });
  const authorizationUrl = await request.makeAuthUrlAsync(localOnlyDiscovery);
  const parsed = new URL(authorizationUrl);
  return {
    method: "S256",
    challengePresent: Boolean(parsed.searchParams.get("code_challenge")),
    redirectSchemeValid: redirectUri.startsWith(`${authPolicy.redirectScheme}://`),
    openedIdentityProvider: false
  };
}
