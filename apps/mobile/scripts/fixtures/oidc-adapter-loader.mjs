import { registerHooks } from "node:module";

export async function loadCandidateOidcAdapter(issuer) {
  const previous = process.env.EXPO_PUBLIC_OIDC_ISSUER, previousDev = globalThis.__DEV__;
  process.env.EXPO_PUBLIC_OIDC_ISSUER = issuer; globalThis.__DEV__ = false;
  const native = new URL("./oidc-native-boundary.mjs", import.meta.url).href;
  const sdk = new URL("./oidc-sdk-exports.mjs", import.meta.url).href;
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === "expo-auth-session") return { url: sdk, shortCircuit: true };
    if (["expo-web-browser", "expo-secure-store", "expo-crypto", "react-native", "expo-modules-core"].includes(specifier)) return { url: native, shortCircuit: true };
    if (context.parentURL?.endsWith("/mobileOidcAdapter.ts") && specifier === "./oidcContract.ts") {
      const url = new URL(specifier, context.parentURL); url.search = "candidate-contract"; return { url: url.href, shortCircuit: true };
    }
    if (context.parentURL?.includes("/expo-auth-session/build/") && specifier.startsWith("./") && !specifier.endsWith(".js")) return next(`${specifier}.js`, context);
    return next(specifier, context);
  } });
  try {
    const adapter = await import("../../src/platform/auth/mobileOidcAdapter.ts");
    return { ...adapter, dispose() {
      if (previous === undefined) delete process.env.EXPO_PUBLIC_OIDC_ISSUER; else process.env.EXPO_PUBLIC_OIDC_ISSUER = previous;
      if (previousDev === undefined) delete globalThis.__DEV__; else globalThis.__DEV__ = previousDev;
    } };
  } finally { hooks.deregister(); }
}
