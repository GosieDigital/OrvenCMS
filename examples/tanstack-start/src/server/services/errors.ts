/** Expected, user-facing failures. Server functions return them as data instead of throwing. */
export type ServiceFailure = {
  ok: false;
  code: 'not_found' | 'conflict' | 'validation';
  message: string;
  fieldErrors?: Record<string, string>;
};

export type ServiceResult<T> = ({ ok: true } & T) | ServiceFailure;

export const fail = (
  code: ServiceFailure['code'],
  message: string,
  fieldErrors?: Record<string, string>,
): ServiceFailure => ({ ok: false, code, message, fieldErrors });
