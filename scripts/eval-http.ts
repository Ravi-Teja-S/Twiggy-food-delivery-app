export function postEvalProfile(baseUrl: string, profile: unknown) {
  return fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    body: JSON.stringify(profile),
  });
}

export async function requestEvalToken(baseUrl: string, profile: unknown): Promise<string> {
  const response = await postEvalProfile(baseUrl, profile);
  if (response.status !== 201 || response.headers.has("set-cookie")) {
    throw new Error(`Expected cookie-free HTTP 201 from /api/eval/token, received HTTP ${response.status}.`);
  }
  const body = await response.json();
  if (!body || typeof body.token !== "string" || !body.token.trim() || Object.keys(body).length !== 1) {
    throw new Error("Expected only a nonempty token from /api/eval/token.");
  }
  return body.token;
}
