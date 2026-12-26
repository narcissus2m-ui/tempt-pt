// Supabase Edge Function: naver-userinfo (네이버 간편 로그인)
// Supabase › Authentication › 직접 추가한 네이버 로그인의 UserInfo URL에 이 함수 주소를 넣어요. "Verify JWT" 끔(네이버 토큰으로 확인).
import { naverUserinfo } from "./core.js";
Deno.serve(async (req) => {
  const { status, body } = await naverUserinfo(req.headers.get("authorization"));
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
