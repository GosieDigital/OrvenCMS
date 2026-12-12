/** Expected, user-facing failures. Server functions return them as data instead of throwing. */
export type ServiceFailure = {
  ok: false;
  /**
   * `unauthorized`, `forbidden` and `unavailable` occur only in connected mode: the OrvenCMS
   * server rejected the token, denied the permission, or could not be reached.
   */
  code: 'not_found' | 'conflict' | 'validation' | 'unauthorized' | 'forbidden' | 'unavailable';
  message: string;
  fieldErrors?: Record<string, string>;
};

export type ServiceResult<T> = ({ ok: true } & T) | ServiceFailure;

export const fail = (
  code: ServiceFailure['code'],
  message: string,
  fieldErrors?: Record<string, string>,
): ServiceFailure => ({ ok: false, code, message, fieldErrors });
