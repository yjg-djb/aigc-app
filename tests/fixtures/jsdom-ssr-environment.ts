// jsdom globals with server-side module transforms. For suites that render a web page AND load server modules:
// under the built-in jsdom environment (viteEnvironment "client") Vite rewrites new URL("./x.sql", import.meta.url)
// into a browser-served http: URL, so server modules fail with "The URL must be of scheme file". Same DOM, SSR transform.
import { builtinEnvironments, type Environment } from "vitest/environments";

export default { ...builtinEnvironments.jsdom, name: "jsdom-ssr", viteEnvironment: "ssr" } satisfies Environment;
