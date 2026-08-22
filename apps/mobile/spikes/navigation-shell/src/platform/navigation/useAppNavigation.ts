import { type Href, useRouter } from "expo-router";

import type { AppRoute } from "./routes";

export function useAppNavigation() {
  const router = useRouter();

  return {
    open(route: AppRoute) {
      router.push(route as Href);
    },
    replace(route: AppRoute) {
      router.replace(route as Href);
    },
    back() {
      if (router.canGoBack()) {
        router.back();
        return;
      }
      router.replace("/discover" as Href);
    },
  };
}
