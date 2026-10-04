/** Vitest mocks need one complete signature; typeof fetch's final overload can omit URL. */
export type TestFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
