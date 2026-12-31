// The management bundle is independently hosted under /manage/ with publicDir disabled.
// Keep the original URL as the img fallback and package the very same PNG for modern browsers.
export const managementLogo = new URL("../../../../public/brand/ido-mobile-app-icon.png", import.meta.url).href;
