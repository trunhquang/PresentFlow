export class AuthError extends Error {
  constructor(public readonly status: 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 503, public readonly code: string) {
    super(code);
    this.name = 'AuthError';
  }
}
export const unauthorized = () => new AuthError(401, 'UNAUTHORIZED');
export const forbidden = () => new AuthError(403, 'FORBIDDEN');
export const notFound = () => new AuthError(404, 'NOT_FOUND');
export const ended = () => new AuthError(409, 'SESSION_ENDED');
