declare module "libphonenumber-js/min" {
  export function isValidPhoneNumber(value: string): boolean;
  export function parsePhoneNumberFromString(value: string): { number: string; country?: string; isValid(): boolean } | undefined;
}
