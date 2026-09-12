/** Reads only bounded, explicit absolute local files; keys must be outside Git checkouts. */
export function readAlipayLocalText(file: string, max: number, secret?: boolean): string;
