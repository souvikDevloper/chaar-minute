// Cognito sign-up / sign-in over plain fetch (no Amplify): the API is three calls.
const REGION = "ap-south-1";
const KEY = "cm-auth";

interface Stored { idToken: string; refreshToken: string; exp: number; email: string; clientId: string }

async function cognito<T>(target: string, body: unknown): Promise<T> {
  const r = await fetch(`https://cognito-idp.${REGION}.amazonaws.com/`, {
    method: "POST",
    headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": `AWSCognitoIdentityProviderService.${target}` },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(friendly(data.__type ?? "", data.message ?? "Sign-in failed"));
  return data as T;
}

function friendly(type: string, msg: string) {
  if (type.includes("UsernameExists")) return "That email is already registered. Sign in instead.";
  if (type.includes("NotAuthorized")) return "Wrong email or password.";
  if (type.includes("InvalidPassword")) return "Password needs at least 8 characters with a number.";
  if (type.includes("UserNotFound")) return "No account with that email.";
  return msg;
}

function load(): Stored | undefined {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "null") ?? undefined; } catch { return undefined; }
}

function save(email: string, clientId: string, r: { AuthenticationResult: { IdToken: string; RefreshToken?: string; ExpiresIn: number } }, prev?: Stored) {
  const s: Stored = {
    idToken: r.AuthenticationResult.IdToken,
    refreshToken: r.AuthenticationResult.RefreshToken ?? prev?.refreshToken ?? "",
    exp: Date.now() + (r.AuthenticationResult.ExpiresIn - 60) * 1000,
    email,
    clientId,
  };
  localStorage.setItem(KEY, JSON.stringify(s));
  listeners.forEach((f) => f());
}

const listeners = new Set<() => void>();
export function onAuth(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }

export async function signUp(clientId: string, email: string, password: string, name: string) {
  await cognito("SignUp", { ClientId: clientId, Username: email, Password: password, UserAttributes: [{ Name: "email", Value: email }, { Name: "name", Value: name }] });
  await signIn(clientId, email, password);
}

export async function signIn(clientId: string, email: string, password: string) {
  const r = await cognito<{ AuthenticationResult: { IdToken: string; RefreshToken: string; ExpiresIn: number } }>("InitiateAuth", {
    AuthFlow: "USER_PASSWORD_AUTH", ClientId: clientId, AuthParameters: { USERNAME: email, PASSWORD: password },
  });
  save(email, clientId, r);
}

export function signOut() { localStorage.removeItem(KEY); listeners.forEach((f) => f()); }
export function signedInEmail() { return load()?.email; }

export function claims(): Record<string, unknown> | undefined {
  const s = load();
  if (!s) return undefined;
  try { return JSON.parse(atob(s.idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); } catch { return undefined; }
}

let refreshing: Promise<string> | undefined;
export async function idToken(): Promise<string | undefined> {
  const s = load();
  if (!s) return undefined;
  if (Date.now() < s.exp) return s.idToken;
  refreshing ??= cognito<{ AuthenticationResult: { IdToken: string; ExpiresIn: number } }>("InitiateAuth", {
    AuthFlow: "REFRESH_TOKEN_AUTH", ClientId: s.clientId, AuthParameters: { REFRESH_TOKEN: s.refreshToken },
  })
    .then((r) => { save(s.email, s.clientId, r, s); return r.AuthenticationResult.IdToken; })
    .catch((e) => { signOut(); throw e; })
    .finally(() => { refreshing = undefined; });
  return refreshing;
}
