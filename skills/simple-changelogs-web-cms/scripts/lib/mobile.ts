// Portable helpers on distributions without mobile release destinations.
export class MobileError extends Error {}
const unsupported = (): {
  blocked: boolean;
  updates: number;
  message: string;
} => {
  throw new MobileError(
    "Select the mobile or full distribution for this command."
  );
};
export const pairedReceipt = (_repo: string, _input: unknown) => unsupported();
export const mobileGap = (_input: unknown) => unsupported();
export const loadMobile = (
  _repo: string
): ReturnType<typeof unsupported> | null => unsupported();
export const mobileWarnings = (
  _repo: string,
  _request: unknown
): string[] => [];
export const mobileNotes = (_repo: string, _revision?: string): string[] => [];
