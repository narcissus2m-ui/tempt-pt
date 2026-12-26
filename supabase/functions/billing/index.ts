// Supabase Edge Function: billing (TEMPT PT 강사 구독 자동결제)
// 배포: Supabase 대시보드 › Edge Functions › billing (core.js와 함께), "Verify JWT" 끔(직접 확인해요)
// 비밀 값: Edge Functions › Secrets 에 TOSS_SECRET_KEY = 토스페이먼츠 시크릿 키(test_sk_… 또는 live_sk_…)
// SUPABASE_URL · SUPABASE_SERVICE_ROLE_KEY 는 Supabase가 자동으로 넣어 줘요(저장소·앱에는 없음).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { handleBilling } from "./core.js";

const SECRET = Deno.env.get("TOSS_SECRET_KEY") ?? "";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const rpc = async (name: string, args: Record<string, unknown>) => {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
};
const toss = async (method: string, path: string, payload?: unknown, idem?: string) => {
  const headers: Record<string, string> = { Authorization: "Basic " + btoa(SECRET + ":"), "Content-Type": "application/json" };
  if (idem) headers["Idempotency-Key"] = idem;
  const res = await fetch("https://api.tosspayments.com" + path, { method, headers, body: payload ? JSON.stringify(payload) : undefined, signal: AbortSignal.timeout(60000) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const body = await req.json().catch(() => ({}));
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  let uid: string | null = null;
  if (token) { const { data } = await sb.auth.getUser(token); uid = data?.user?.id ?? null; }
  const ck = req.headers.get("x-cron-key");
  const cronOk = ck ? (await sb.rpc("billing_cron_ok", { k: ck })).data === true : false;
  const [status, out] = await handleBilling({ body, uid, cronOk, rpc, toss, ready: !!SECRET });
  return new Response(JSON.stringify(out), { status, headers: { ...cors, "Content-Type": "application/json" } });
});
