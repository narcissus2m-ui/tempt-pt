// 네이버 회원 정보 응답({ resultcode, response: { id, name, … } })을 Supabase가 읽는 모양({ sub, name })으로 바꿈.
// 이메일은 일부러 넘기지 않음: 네이버 이메일은 본인 확인된 주소인지 알 수 없어, 같은 이메일의 다른 계정에 자동으로 붙으면 안 됨.
export async function naverUserinfo(authorization, fetchFn = fetch) {
  if (!/^Bearer .+/i.test(authorization || "")) return { status: 401, body: { error: "no_token" } };
  let res, data;
  try {
    res = await fetchFn("https://openapi.naver.com/v1/nid/me", { headers: { Authorization: authorization } });
    data = await res.json();
  } catch (e) { return { status: 502, body: { error: "naver_unreachable" } }; }
  const me = data && data.response;
  if (!res.ok || data.resultcode !== "00" || !me || !me.id) return { status: 401, body: { error: "naver_rejected" } };
  const name = me.name || me.nickname || "";
  return { status: 200, body: { sub: String(me.id), id: String(me.id), ...(name ? { name, full_name: name } : {}) } };
}
