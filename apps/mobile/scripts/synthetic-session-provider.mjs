/** Explicit test fixture for legacy scenario callbacks; production accepts only bound snapshots. */
export function syntheticSessionProvider(callbacks, binding = () => "synthetic-contract-session") {
  const snapshot = token => token === null ? null : { accessToken: token, sessionBinding: binding() };
  return {
    async readAccessSession() { return snapshot(await callbacks.readAccessToken()); },
    async recoverAccessSession(expected) {
      if (expected.sessionBinding !== binding()) throw new Error("Synthetic session changed");
      return snapshot(await callbacks.recoverAccessToken());
    },
  };
}
