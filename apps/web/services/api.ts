export const API_ORIGIN = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/$/, "");
export const API = `${API_ORIGIN}/api/v1`;
export async function apiRequest(path: string, accessToken: string, options: RequestInit, onTokenRefresh: (token: string) => void) {
  const headers = new Headers(options.headers);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  let response = await fetch(`${API}${path}`, { ...options, headers, credentials: "include", cache: "no-store" });
  if (response.status === 401 && !path.startsWith("/auth/")) {
    const refreshed = await fetch(`${API}/auth/refresh`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: "{}" });
    if (refreshed.ok) {
      const result = await refreshed.json();
      const next = result?.data?.accessToken;
      if (next) {
        onTokenRefresh(next);
        headers.set("Authorization", `Bearer ${next}`);
        response = await fetch(`${API}${path}`, { ...options, headers, credentials: "include", cache: "no-store" });
      }
    }
  }
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error?.message || body?.message || `Request failed (${response.status})`);
  return body;
}
