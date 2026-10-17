/** Source-review admission for the internal Alipay candidates; never a production approval or build authorization. */
export function admittedAlipayInternalSource(root: string, mobileRoot: string, capability: Readonly<Record<string, unknown>>, now?: number): Promise<boolean>;
export function admittedAlipayAndroidInternalSource(root: string, mobileRoot: string, capability: Readonly<Record<string, unknown>>, now?: number): Promise<boolean>;
