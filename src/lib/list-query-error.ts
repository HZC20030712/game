export class ListQueryError extends Error {
  constructor(public readonly status: number) {
    super(`List request failed (${status})`);
    this.name = 'ListQueryError';
  }
}

export function getListErrorKind(error: unknown) {
  const status =
    error && typeof error === 'object' && 'status' in error
      ? error.status
      : undefined;
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  return 'load';
}

// Start can return raw JSON/Response errors as successful function results.
// Check HTTP status before its decoder discards the response metadata.
export const fetchList: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (!response.ok) throw new ListQueryError(response.status);
  return response;
};
