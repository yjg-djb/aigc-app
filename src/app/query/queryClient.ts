export type QueryStatus = "idle" | "loading" | "success" | "error";

export type QuerySnapshot<T> = {
  data: T | undefined;
  error: unknown;
  hasData: boolean;
  isFetching: boolean;
  status: QueryStatus;
  updatedAt: number;
};

type QueryRecord<T> = {
  listeners: Set<() => void>;
  promise: Promise<T> | null;
  snapshot: QuerySnapshot<T>;
  version: number;
};

type FetchQueryOptions<T> = {
  force?: boolean;
  key: string;
  queryFn: () => Promise<T>;
  staleTimeMs?: number;
};

const queries = new Map<string, QueryRecord<unknown>>();

function createRecord<T>(): QueryRecord<T> {
  return {
    listeners: new Set(),
    promise: null,
    snapshot: {
      data: undefined,
      error: null,
      hasData: false,
      isFetching: false,
      status: "idle",
      updatedAt: 0,
    },
    version: 0,
  };
}

function getRecord<T>(key: string): QueryRecord<T> {
  const existing = queries.get(key) as QueryRecord<T> | undefined;
  if (existing) return existing;
  const created = createRecord<T>();
  queries.set(key, created as QueryRecord<unknown>);
  return created;
}

function notify(record: QueryRecord<unknown>) {
  record.listeners.forEach(listener => listener());
}

export function getQuerySnapshot<T>(key: string): QuerySnapshot<T> {
  return getRecord<T>(key).snapshot;
}

export function subscribeQuery(key: string, listener: () => void): () => void {
  const record = getRecord(key);
  record.listeners.add(listener);
  return () => record.listeners.delete(listener);
}

export function primeQueryData<T>(key: string, data: T): void {
  const record = getRecord<T>(key);
  if (record.snapshot.hasData) return;
  record.snapshot = {
    data,
    error: null,
    hasData: true,
    isFetching: false,
    status: "success",
    updatedAt: 0,
  };
}

export function setQueryData<T>(key: string, data: T): void {
  const record = getRecord<T>(key);
  record.snapshot = {
    data,
    error: null,
    hasData: true,
    isFetching: false,
    status: "success",
    updatedAt: Date.now(),
  };
  notify(record as QueryRecord<unknown>);
}

export function fetchQuery<T>({
  force = false,
  key,
  queryFn,
  staleTimeMs = 30_000,
}: FetchQueryOptions<T>): Promise<T> {
  const record = getRecord<T>(key);
  if (record.promise) return record.promise;

  const fresh = record.snapshot.status === "success"
    && record.snapshot.hasData
    && Date.now() - record.snapshot.updatedAt < staleTimeMs;
  if (!force && fresh) return Promise.resolve(record.snapshot.data as T);

  const requestVersion = record.version;
  record.snapshot = {
    ...record.snapshot,
    error: null,
    isFetching: true,
    status: record.snapshot.hasData ? "success" : "loading",
  };
  notify(record as QueryRecord<unknown>);

  const promise = Promise.resolve()
    .then(queryFn)
    .then(data => {
      if (record.version === requestVersion) setQueryData(key, data);
      return data;
    })
    .catch(error => {
      if (record.version === requestVersion) {
        record.snapshot = {
          ...record.snapshot,
          error,
          isFetching: false,
          status: "error",
        };
        notify(record as QueryRecord<unknown>);
      }
      throw error;
    })
    .finally(() => {
      if (record.promise === promise) record.promise = null;
    });
  record.promise = promise;
  return promise;
}

export function invalidateQuery(key: string): void {
  const record = getRecord(key);
  record.snapshot = { ...record.snapshot, updatedAt: 0 };
  notify(record);
}

export function clearQuery(key: string): void {
  const record = getRecord(key);
  record.version += 1;
  record.promise = null;
  record.snapshot = createRecord().snapshot;
  notify(record);
}

export function clearQueryCache(): void {
  for (const key of queries.keys()) clearQuery(key);
}
