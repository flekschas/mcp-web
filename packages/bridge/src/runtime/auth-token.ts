/**
 * Reads a request's auth token from its `Authorization` header or, for Remote
 * MCP clients that can only set a URL, from its `token` query parameter.
 */
export function readAuthToken(request: {
  headers: { get(name: string): string | null };
  url: string;
}): string | undefined {
  return (
    request.headers.get('authorization')?.replace('Bearer ', '') ??
    new URL(request.url, 'http://localhost').searchParams.get('token') ??
    undefined
  );
}
