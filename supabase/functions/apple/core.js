// 애플 로그인 연결 관리: 로그인할 때 받은 값을 보관했다가, 계정 삭제·연결 해제 때 애플 쪽 연결도 끊음(애플 TN3194).
const enc = new TextEncoder();
const b64url = (b) => btoa(typeof b === "string" ? b : String.fromCharCode(...new Uint8Array(b))).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
// 애플이 요구하는 비밀 값(ES256 서명). exp는 최대 6개월
export async function appleSecret({ teamId, keyId, privateKey, clientId, ttl = 300, now = Math.floor(Date.now() / 1000) }) {
  const der = Uint8Array.from(atob(String(privateKey).replace(/-----[^-]+-----|\\n|\s/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const body = b64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" })) + "." + b64url(JSON.stringify({ iss: teamId, iat: now, exp: now + ttl, aud: "https://appleid.apple.com", sub: clientId }));
  return body + "." + b64url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(body)));
}
// store: { save(uid, client, token), list(uid), remove(uid, client) }
export async function handleApple({ body, uid, cfg, store, fetchFn = fetch }) {
  if (!uid) return { status: 401, body: { error: "not_signed_in" } };
  if (!cfg) return { status: 200, body: { skipped: "애플 키 없음" } };
  const clientId = (c) => (c === "app" ? cfg.appId : cfg.serviceId);
  const post = async (path, client, params) => fetchFn("https://appleid.apple.com/auth/" + path, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId(client), client_secret: await appleSecret({ ...cfg, clientId: clientId(client) }), ...params }),
  });
  if (body.action === "save") {
    // 아이폰 앱은 일회용 코드(code), 웹은 로그인 결과의 refresh_token을 보냄
    if (typeof body.code === "string" && body.code) {
      const res = await post("token", "app", { grant_type: "authorization_code", code: body.code });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.refresh_token) return { status: 400, body: { error: "apple_code" } };
      await store.save(uid, "app", data.refresh_token);
    } else if (typeof body.refresh_token === "string" && body.refresh_token && body.refresh_token.length < 4096) await store.save(uid, "web", body.refresh_token);
    else return { status: 400, body: { error: "bad_request" } };
    return { status: 200, body: { ok: true } };
  }
  if (body.action === "revoke") {
    let revoked = 0, failed = 0;
    for (const t of await store.list(uid)) {
      const res = await post("revoke", t.client, { token: t.refresh_token, token_type_hint: "refresh_token" }).catch(() => null);
      if (res && res.ok) { revoked++; await store.remove(uid, t.client); } else failed++;
    }
    return { status: 200, body: { revoked, failed } };
  }
  return { status: 400, body: { error: "bad_request" } };
}
