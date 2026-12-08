export function isHtmlResponseText(raw: string, contentType?: string | null): boolean {
  const ct = (contentType || "").toLowerCase();
  if (ct.includes("text/html")) return true;
  const trimmed = raw.trim();
  return trimmed.startsWith("<");
}

export async function readJsonResponse<T = Record<string, unknown>>(
  res: Response
): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(
        `Server returned HTTP ${res.status} with an empty response.`
      );
    }
    return {} as T;
  }

  if (isHtmlResponseText(trimmed, res.headers.get("content-type"))) {
    throw new Error(
      `Server returned HTML instead of JSON (HTTP ${res.status}). If the server just restarted, wait a moment and retry.`
    );
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(`Invalid JSON response from server (HTTP ${res.status}).`);
  }
}

export async function fetchJsonWithRetry<T = Record<string, unknown>>(
  input: RequestInfo | URL,
  init?: RequestInit,
  options?: { retries?: number; retryDelayMs?: number }
): Promise<{ res: Response; data: T }> {
  const retries = options?.retries ?? 3;
  const retryDelayMs = options?.retryDelayMs ?? 1200;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(input, init);
      const contentType = res.headers.get("content-type") || "";
      const raw = await res.text();
      const trimmed = raw.trim();

      const isTransientGateway =
        res.status === 502 || res.status === 504;
      const isHtmlShell = isHtmlResponseText(trimmed, contentType);

      if ((isHtmlShell || isTransientGateway) && attempt < retries) {
        await new Promise((r) =>
          setTimeout(r, retryDelayMs * (attempt + 1))
        );
        continue;
      }

      if (!trimmed) {
        if (!res.ok) {
          throw new Error(
            `Server returned HTTP ${res.status} with an empty response.`
          );
        }
        return { res, data: {} as T };
      }

      if (isHtmlShell) {
        throw new Error(
          `Server returned HTML instead of JSON (HTTP ${res.status}). If the server just restarted, wait a moment and retry.`
        );
      }

      try {
        const data = JSON.parse(trimmed) as T;
        return { res, data };
      } catch {
        throw new Error(
          `Invalid JSON response from server (HTTP ${res.status}).`
        );
      }
    } catch (err) {
      lastError = err;
      const isNetworkError =
        err instanceof TypeError ||
        (err instanceof Error &&
          /failed to fetch|networkerror|load failed/i.test(err.message));
      if (isNetworkError && attempt < retries) {
        await new Promise((r) =>
          setTimeout(r, retryDelayMs * (attempt + 1))
        );
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to reach server.");
}

export async function safeFetchJson<T = Record<string, unknown>>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<T> {
  const { res, data } = await fetchJsonWithRetry<T & { error?: string }>(
    input,
    init
  );
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data;
}
