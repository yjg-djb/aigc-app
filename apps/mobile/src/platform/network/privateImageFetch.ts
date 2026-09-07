import { fetch as expoFetch } from "expo/fetch";

/** Existing Expo runtime streaming transport; auth, origin and lifetime remain owned by apiClient. */
export const privateImageFetch: typeof fetch = (input, init) => expoFetch(input, init);
