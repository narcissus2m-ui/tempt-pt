// Supabase Edge Function: apple (애플 로그인 연결 보관·해제)
// 배포: Supabase 대시보드 › Edge Functions › apple, "Verify JWT" 끔(로그인한 사람인지 아래에서 직접 확인)
// 비밀 값(Edge Functions › Secrets): APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY(.p8 내용), APPLE_SERVICE_ID(웹용), APPLE_APP_ID(없으면 com.temptpt.app)
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { handleApple } from "./core.js";
const env = (k: string) => Deno.env.get(k) ?? "";
const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const cfg = env("APPLE_PRIVATE_KEY") && env("APPLE_KEY_ID") && env("APPLE_TEAM_ID")
  ? { teamId: env("APPLE_TEAM_ID"), keyId: env("APPLE_KEY_ID"), privateKey: env("APPLE_PRIVATE_KEY"), serviceId: env("APPLE_SERVICE_ID"), appId: env("APPLE_APP_ID") || "com.temptpt.app" } : null;
const ok = <T>(r: { data: T; error: unknown }) => { if (r.error) throw r.error; return r.data; };
const store = {
  save: async (user_id: string, client: string, refresh_token: string) => { ok(await sb.from("apple_tokens").upsert({ user_id, client, refresh_token, updated_at: new Date().toISOString() })); },
  list: async (user_id: string) => ok(await sb.from("apple_tokens").select("client, refresh_token").eq("user_id", user_id)) ?? [],
  remove: async (user_id: string, client: string) => { ok(await sb.from("apple_tokens").delete().eq("user_id", user_id).eq("client", client)); },
};
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let out: { status: number; body: unknown };
  try {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
    const { data } = token ? await sb.auth.getUser(token) : { data: null };
    out = await handleApple({ body: await req.json().catch(() => ({})), uid: data?.user?.id ?? null, cfg, store });
  } catch (e) { console.error(e); out = { status: 500, body: { error: "server" } }; }
  return new Response(JSON.stringify(out.body), { status: out.status, headers: { ...CORS, "Content-Type": "application/json" } });
});
