/** Error thrown for any failed API call; carries the server's `ApiError` fields. */
export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly hint?: string;

  constructor(message: string, status: number, code: string, hint?: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.hint = hint;
  }

  get isOffline(): boolean {
    return this.code === 'offline';
  }

  get isNotFound(): boolean {
    return this.status === 404 || this.code === 'not_found';
  }
}

/** True when the server could not be reached at all (network error, or a proxy saying so). */
export function isOfflineError(error: unknown): boolean {
  return error instanceof ApiClientError && error.isOffline;
}

export function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiClientError && error.isNotFound;
}
