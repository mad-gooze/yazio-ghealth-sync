export class HttpError extends Error {
  constructor(service, status) {
    super(`${service}: HTTP ${status}`);
    this.status = status;
  }
}

export async function json(fetcher, service, url, options = {}) {
  let response;
  try {
    response = await fetcher(url, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error(`${service}: request failed or timed out`);
  }
  if (!response.ok) throw new HttpError(service, response.status);
  try {
    return await response.json();
  } catch {
    throw new Error(`${service}: invalid JSON response`);
  }
}
