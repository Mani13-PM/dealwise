/** JSON responses for the public API. Catalogue data is live (stock), so nothing is cached. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export function jsonError(status: number, error: string, details: string[] = []): Response {
  return json(details.length ? { error, details } : { error }, status);
}
