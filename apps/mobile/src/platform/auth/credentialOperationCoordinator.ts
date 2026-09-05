type CoordinatorErrors = {
  readonly busy: () => Error;
  readonly superseded: () => Error;
};

/** Process-local operation ownership; no credential persistence or native dependency. */
export function createCredentialOperationCoordinator<T>(errors: CoordinatorErrors) {
  let identity: object | null = null;
  let revision = 0;
  let recovery: { readonly result: Promise<T>; readonly revision: number } | null = null;

  function assertReadable(): void {
    if (identity) throw errors.busy();
  }

  async function observe<R>(operation: () => Promise<R>): Promise<R> {
    assertReadable();
    const observedRevision = revision;
    try {
      const value = await operation();
      if (revision !== observedRevision) throw errors.superseded();
      return value;
    } catch (error) {
      if (revision !== observedRevision) throw errors.superseded();
      throw error;
    }
  }

  function recover(operation: () => Promise<T>): Promise<T> {
    if (identity) return Promise.reject(errors.busy());
    if (!recovery) {
      const ticket = { result: Promise.resolve().then(operation), revision };
      recovery = ticket;
      const finish = () => { if (recovery === ticket) recovery = null; };
      // Observers still receive the original result/error; this handler releases ownership only.
      void ticket.result.then(finish, finish);
    }
    const observed = recovery;
    return observed.result.then(value => {
      if (revision !== observed.revision) throw errors.superseded();
      return value;
    }, error => {
      if (revision !== observed.revision) throw errors.superseded();
      throw error;
    });
  }

  function changeIdentity<R>(operation: () => Promise<R>): Promise<R> {
    if (identity) return Promise.reject(errors.busy());
    const ticket = {};
    identity = ticket;
    revision += 1;
    const priorRecovery = recovery?.result;
    return (async () => {
      // A started refresh must settle before a browser login/revoke uses its stored generation.
      // Its callers receive any failure; identity work independently re-reads current storage.
      if (priorRecovery) await priorRecovery.then(() => undefined, () => undefined);
      return operation();
    })().finally(() => { if (identity === ticket) identity = null; });
  }

  return { observe, recover, changeIdentity };
}
