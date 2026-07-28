export function createRouter(routeHandlers) {
  return async function dispatch(context) {
    for (const handleRoute of routeHandlers) {
      if (await handleRoute(context)) return true;
    }
    return false;
  };
}
