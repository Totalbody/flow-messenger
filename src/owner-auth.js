export function ownerAuthEnabled() {
  return process.env.MESSENGER_SIGNUP === "1" && Boolean(process.env.MESSENGER_AUTH_URL && process.env.MESSENGER_AUTH_KEY);
}

export async function authRequest(path, { token, body } = {}) {
  return fetch(new URL("/auth/v1" + path, process.env.MESSENGER_AUTH_URL), {
    method: body === undefined ? "GET" : "POST",
    headers: {
      apikey: process.env.MESSENGER_AUTH_KEY,
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
}

export async function verifiedOwner(token) {
  if (!ownerAuthEnabled() || !/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token)) return null;
  try {
    const response = await authRequest("/user", { token });
    if (!response.ok) return null;
    const user = await response.json();
    // Supabase has validated this exact token. Require its signed AAL2 claim.
    const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    if (claims.aal !== "aal2" || claims.sub !== user.id || !user.email_confirmed_at || !user.email) return null;
    return { id: user.id, email: user.email.toLowerCase() };
  } catch {
    return null;
  }
}

export function trialActive(clinic, now = new Date()) {
  return !clinic.owner_id || Date.parse(clinic.trial_ends_at) > Number(now);
}
