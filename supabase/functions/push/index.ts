// Supabase Edge Function: push (TEMPT PT 스토어 앱 푸시 알림)
// 알림(notifications)이 생기면 DB 트리거가 { id }와 x-push-key를 보내요 → 받은 사람의 기기 토큰으로 FCM(구글 Firebase) 발송.
// 배포: Supabase 대시보드 › Edge Functions › push, "Verify JWT" 끔(x-push-key로 직접 확인해요)
// 비밀 값: Edge Functions › Secrets 에 FCM_SERVICE_ACCOUNT = Firebase 서비스 계정 JSON 전체(프로젝트 설정 › 서비스 계정 › 새 비공개 키)
// SUPABASE_URL · SUPABASE_SERVICE_ROLE_KEY 는 Supabase가 자동으로 넣어 줘요(저장소·앱에는 없음).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const SA = (() => { try { return JSON.parse(Deno.env.get("FCM_SERVICE_ACCOUNT") ?? ""); } catch { return null; } })();

const b64url = (b: ArrayBuffer | string) =>
  btoa(typeof b === "string" ? b : String.fromCharCode(...new Uint8Array(b))).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
let cached: { token: string; exp: number } | null = null;
async function accessToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp - 60 > now) return cached.token;
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({ iss: SA.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const pem = String(SA.private_key).replace(/-----[^-]+-----|\s/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head + "." + claim));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: head + "." + claim + "." + b64url(sig) }),
  });
  const data = await res.json();
  if (!data.access_token) throw new Error("FCM 인증 실패: " + JSON.stringify(data));
  cached = { token: data.access_token, exp: now + (data.expires_in ?? 3600) };
  return cached.token;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  const key = req.headers.get("x-push-key") ?? "";
  if (!key || (await sb.rpc("push_key_ok", { k: key })).data !== true) return json(401, { error: "unauthorized" });
  if (!SA) return json(200, { skipped: "FCM_SERVICE_ACCOUNT 없음" });
  const { id } = await req.json().catch(() => ({}));
  const { data: n } = await sb.from("notifications").select("id, user_id, kind, title, body, ref").eq("id", id).maybeSingle();
  if (!n) return json(200, { skipped: "no notification" });
  const { data: toks } = await sb.from("push_tokens").select("token").eq("user_id", n.user_id);
  if (!toks?.length) return json(200, { sent: 0 });
  const { count } = await sb.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", n.user_id).eq("read", false);
  const at = await accessToken();
  let sent = 0;
  for (const { token } of toks) {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${SA.project_id}/messages:send`, {
      method: "POST", headers: { Authorization: "Bearer " + at, "Content-Type": "application/json" },
      body: JSON.stringify({ message: {
        token,
        notification: { title: n.title || "TEMPT PT", body: n.body || "" },
        data: { kind: String(n.kind ?? ""), ref: String(n.ref ?? ""), id: String(n.id) },
        android: { priority: "high", notification: { sound: "default" } },
        apns: { payload: { aps: { sound: "default", badge: count ?? 1 } } },
      } }),
    });
    if (res.ok) { sent++; continue; }
    const err = await res.json().catch(() => ({}));
    const code = JSON.stringify(err);
    if (res.status === 404 || /UNREGISTERED|INVALID_ARGUMENT.*token/i.test(code)) await sb.from("push_tokens").delete().eq("token", token);  // 앱을 지운 기기
  }
  return json(200, { sent });
});
