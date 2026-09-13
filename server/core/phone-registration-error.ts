export class PhoneRegistrationError extends Error {
  readonly expose = true;
  readonly code: string;
  readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code = code; this.statusCode = statusCode; }
}
