// TEMPT PT 스토어 출시 준비 e2e: 앱 안 계정 삭제 · 스토어 앱(결제 화면 숨김) · 푸시 토큰
// 실행: TZ=Asia/Seoul node tests/e2e-store.js [스크린샷 폴더]   (로컬 Postgres 16 + test-supabase-shim.sql 먼저)
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const { handle, pool, ANON } = require("./fake");
const ROOT = path.resolve(__dirname, "..");
const FILE = "file://" + ROOT + "/index.html";
const SHOTS = process.argv[2] || "/tmp/storeshots";
fs.mkdirSync(SHOTS, { recursive: true });
const NM = ROOT + "/node_modules/";
const LIBS = {
  "react.production.min.js": NM + "react/umd/react.production.min.js",
  "react-dom.production.min.js": NM + "react-dom/umd/react-dom.production.min.js",
  "supabase.js": NM + "@supabase/supabase-js/dist/umd/supabase.js",
};
const q1 = async (sql, a) => (await pool.query(sql, a)).rows;
const admin = async (sql, a) => { const c = await pool.connect(); try { await c.query("begin"); await c.query("select set_config('app.admin', '1', true)"); await c.query(sql, a); await c.query("commit"); } finally { c.release(); } };
const count = async (t) => +(await q1(`select count(*) from ${t}`))[0].count;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (c, m) => { if (!c) throw new Error("FAIL: " + m); passed++; console.log("✓", m); };
const errors = [];
const PHONE = { viewport: { width: 440, height: 956 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, timezoneId: "Asia/Seoul", locale: "ko-KR" };

// 스토어 앱 흉내: Capacitor 네이티브 + Firebase 메시징 플러그인
const FAKE_NATIVE = () => {
  window.__push = { token: "fcm-test-token-0123456789abcdef", asked: 0 };
  window.Capacitor = {
    isNativePlatform: () => true, getPlatform: () => "ios",
    registerPlugin: (name) => name !== "FirebaseMessaging" ? {} : {
      checkPermissions: async () => ({ receive: "prompt" }),
      requestPermissions: async () => { window.__push.asked++; return { receive: "granted" }; },
      getToken: async () => ({ token: window.__push.token }),
      addListener: async () => ({ remove() {} }),
    },
  };
};

async function open(browser, tag, native) {
  const ctx = await browser.newContext(PHONE);
  await ctx.route("**/*", async (route) => {
    const req = route.request(); const url = req.url();
    if (url.startsWith("file://")) return route.continue();
    if (url.startsWith("https://test.supabase.co/")) {
      const buf = req.postDataBuffer();
      const [status, body] = await handle(req.method(), url, req.headers(), buf ? buf.toString("utf8") : null, buf);
      return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: body == null ? "" : JSON.stringify(body) });
    }
    const name = url.split("/").pop();
    if (LIBS[name]) return route.fulfill({ status: 200, contentType: "application/javascript", body: fs.readFileSync(LIBS[name]) });
    return route.fulfill({ status: 200, body: "" });
  });
  if (native) await ctx.addInitScript(FAKE_NATIVE);
  await ctx.addInitScript((k) => { localStorage.setItem("crackgym.guide.v1.server", JSON.stringify({ url: "https://test.supabase.co", key: k })); if (!sessionStorage.getItem("cg-tour")) localStorage.setItem("crackgym.guide.v1.tour", "*"); }, ANON);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(tag + " " + e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(tag + " console " + m.text()); });
  await p.goto(FILE);
  await p.waitForSelector("text=로그인 없이 이 기기에서만 쓰기");
  return p;
}
async function signup(p, role, name, email) {
  await p.click(".authwrap .seg >> text=가입");
  await p.click(`.authwrap .seg button:has-text("${role}")`);
  await p.fill("#a-name", name); await p.fill("#a-email", email); await p.fill("#a-pw", "secret12");
  await p.click("button[type=submit]");
  await p.waitForSelector("nav.nav, #trainer-lock");
}
const acct = async (p) => { await p.click('button[aria-label="계정과 저장 상태"]'); await p.waitForSelector(".sheet"); };
const closeSheet = async (p) => { await p.click(".sheet >> text=닫기"); await wait(200); };
async function overflowCheck(p, tag) {
  const bad = await p.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push("page-x " + document.documentElement.scrollWidth);
    document.querySelectorAll(".btn, .pill, h3").forEach((el) => {
      const r = el.getBoundingClientRect(); if (!r.width || el.classList.contains("icon")) return;
      if (el.scrollWidth > el.clientWidth + 1) out.push("x " + (el.id || el.className) + ": " + el.textContent.trim().slice(0, 30));
      const lh = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.5;
      const pad = parseFloat(getComputedStyle(el).paddingTop) + parseFloat(getComputedStyle(el).paddingBottom) + parseFloat(getComputedStyle(el).borderTopWidth) * 2;
      if (el.classList.contains("btn") && r.height - pad > lh * 1.6) out.push("wrap " + (el.id || el.className) + ": " + el.textContent.trim().slice(0, 30));
    });
    return out;
  });
  ok(bad.length === 0, `${tag}: 넘침·줄바꿈 없음` + (bad.length ? " → " + bad.slice(0, 6).join(" | ") : ""));
}
const deleteMe = async (p) => {
  await acct(p);
  await p.click("#acct-del"); await p.waitForSelector("#acct-del-ask");
  ok(await p.$eval("#acct-del-ok", (b) => b.disabled), "계정 삭제: '삭제'라고 적기 전에는 버튼이 꺼짐");
  await p.fill("#acct-del-word", "삭제");
  await p.click("#acct-del-ok");
  await p.waitForSelector("text=로그인 없이 이 기기에서만 쓰기", { timeout: 8000 });
};

(async () => {
  for (const t of ["push_tokens", "chat_messages", "chat_rooms", "consult_targets", "consults", "notifications", "requests", "assignments", "schedules", "packages", "sessions", "measurements", "member_aliases", "member_trainers", "members", "payments", "subscriptions", "profiles"]) await pool.query(`delete from public.${t}`).catch(() => {});
  await pool.query("delete from public.payments_archive").catch(() => {});
  await pool.query("delete from storage.objects"); await pool.query("delete from auth.users");
  await pool.query(fs.readFileSync(ROOT + "/supabase/schema.sql", "utf8"));
  ok(true, "schema.sql 다시 실행해도 오류 없음 (계정 삭제·푸시 절 포함)");
  const browser = await chromium.launch();

  // ── 1. 웹: 강사 + 회원 둘 연결
  const T = await open(browser, "trainer");
  await signup(T, "강사", "삭제강사", "dt@test.kr");
  const tid = (await q1("select id from profiles where display_name='삭제강사'"))[0].id;
  await q1("update profiles set sub_until = current_date + 30, plan = 'basic' where id=$1", [tid]);
  await q1("insert into members(id, name, trainer_id) values ('m-solo', '계정없는회원', $1), ('m-linked', '연결회원', $1), ('m-left', '나갈회원', $1)", [tid]);
  await q1("insert into payments(trainer_id, order_id, kind, plan, amount, status) values ($1, 'ord-1', 'first', 'basic', 9000, 'done')", [tid]);
  await q1("insert into subscriptions(trainer_id, auto_renew, paid_until) values ($1, true, current_date + 20)", [tid]);
  // 회원 A: 강사 기록과 연결 / 회원 B: 강사 없이 혼자 기록
  const A = await open(browser, "memberA");
  await signup(A, "회원", "연결회원", "ma@test.kr");
  const aid = (await q1("select id from profiles where display_name='연결회원'"))[0].id;
  await admin("update members set user_id=$1 where id='m-linked'", [aid]);
  const B = await open(browser, "memberB");
  await signup(B, "회원", "혼자회원", "mb@test.kr");
  const bid = (await q1("select id from profiles where display_name='혼자회원'"))[0].id;
  await q1("insert into members(id, name, user_id) values ('m-own', '혼자회원', $1)", [bid]);
  await q1("insert into measurements(id, member_id, date, weight_kg) values ('ms-own', 'm-own', current_date, 70), ('ms-lk', 'm-linked', current_date, 60)");
  // 회원 C: 강사 기록에 연결됐다가 계정 삭제 → 강사 목록에 남음
  const C = await open(browser, "memberC");
  await signup(C, "회원", "나갈회원", "mc@test.kr");
  const cid = (await q1("select id from profiles where display_name='나갈회원'"))[0].id;
  await admin("update members set user_id=$1 where id='m-left'", [cid]);

  // 계정 삭제 카드: 모든 계정 유형에 있음 (마스터 제외)
  await acct(B);
  ok(!!(await B.$("#acct-del")), "회원: 계정 · 저장 창에 계정 삭제");
  await B.click("#acct-del");
  ok((await B.textContent("#acct-del-ask")).includes("연결된 센터·강사가 없으면"), "회원 삭제 안내: 무엇이 지워지는지");
  await overflowCheck(B, "440px 계정 삭제 확인");
  await B.screenshot({ path: `${SHOTS}/m-delete.png` });
  await closeSheet(B);
  await deleteMe(B);
  ok((await count(`auth.users where id='${bid}'`)) === 0 && (await count(`profiles where id='${bid}'`)) === 0, "회원(강사 없음) 삭제: 로그인 계정·프로필 지움");
  ok((await count("members where id='m-own'")) === 0 && (await count("measurements where id='ms-own'")) === 0, "회원(강사 없음) 삭제: 내 기록 모두 지움");

  await deleteMe(C);
  const left = (await q1("select user_id from members where id='m-left'"))[0];
  ok(left && left.user_id === null, "회원(강사 있음) 삭제: 기록은 강사 목록에 남고 계정 연결만 끊김");
  ok((await count(`notifications where user_id='${tid}' and kind='unlink' and body like '%나갈회원%'`)) === 1, "회원 삭제 → 강사에게 알림");

  // 강사 삭제
  await acct(T);
  await T.click("#acct-del");
  ok((await T.textContent("#acct-del-ask")).includes("자동 결제가 멈추고"), "강사 삭제 안내: 구독·결제 기록 설명");
  await T.screenshot({ path: `${SHOTS}/t-delete.png` });
  await closeSheet(T);
  await deleteMe(T);
  ok((await count(`profiles where id='${tid}'`)) === 0, "강사 삭제: 계정 지움");
  ok((await count("members where id in ('m-solo', 'm-left')")) === 0, "강사 삭제: 앱 계정 없는 회원 기록 지움");
  ok((await count("members where id='m-linked'")) === 1 && (await count("measurements where id='ms-lk'")) === 1, "강사 삭제: 회원 본인 계정이 있는 기록은 회원에게 남음");
  ok((await count(`notifications where user_id='${aid}' and kind='unlink'`)) === 1, "강사 삭제 → 연결된 회원에게 알림");
  ok((await count(`subscriptions where trainer_id='${tid}'`)) === 0, "강사 삭제: 구독(자동 결제) 멈춤");
  ok((await count(`payments_archive where trainer_id='${tid}' and order_id='ord-1' and amount=9000`)) === 1, "강사 삭제: 결제 기록은 5년 보관용으로 따로 남김");
  // 마스터는 못 지움 · 로그인 안 하면 못 부름
  await q1("insert into auth.users(id, email) values ('00000000-0000-0000-0000-00000000aaaa', 'boss@test.kr')");
  await q1("update profiles set is_master = true, role = 'trainer' where id='00000000-0000-0000-0000-00000000aaaa'");
  const asRole = async (sub, sql) => { const c = await pool.connect(); try { await c.query("begin"); await c.query("set local role authenticated"); await c.query("select set_config('request.jwt.claim.sub', $1, true)", [sub]); await c.query(sql); await c.query("rollback"); return {}; } catch (e) { await c.query("rollback").catch(() => {}); return { error: e.message }; } finally { c.release(); } };
  ok(/master_cannot_delete/.test((await asRole("00000000-0000-0000-0000-00000000aaaa", "select public.delete_my_account()")).error || ""), "서버: 마스터 계정은 삭제 불가");
  ok(/not_signed_in/.test((await asRole("", "select public.delete_my_account()")).error || ""), "서버: 로그인 안 하면 삭제 불가");
  ok(!!(await asRole(aid, "select * from public.payments_archive")).error, "서버: 보관 결제 기록은 앱에서 못 읽음");
  ok(!!(await asRole(aid, "select * from public.push_tokens")).error, "서버: 푸시 토큰 표는 앱에서 직접 못 읽음");

  // ── 2. 스토어 앱: 결제·가격 없음 + 푸시 토큰
  const S = await open(browser, "store-trainer", true);
  await signup(S, "강사", "앱강사", "st@test.kr");
  const sid = (await q1("select id from profiles where display_name='앱강사'"))[0].id;
  ok(!!(await S.$("#trainer-lock")) && !!(await S.$("#store-lock-line")), "스토어 앱 강사 잠금: 상태만 보이는 잠금 화면");
  const lockText = await S.textContent("#trainer-lock");
  ok(!/\d[\d,]*원|결제|구독하기|구독 신청|카드/.test(lockText), "스토어 앱 잠금: 가격·결제·구독 안내 없음");
  ok(!/환불/.test(await S.textContent("#foot-legal")) && /개인정보처리방침/.test(await S.textContent("#foot-legal")), "스토어 앱 바닥글: 약관·개인정보처리방침만 (환불 정책 없음)");
  ok(!(await S.$("#plan-pick")) && !(await S.$("#lock-pay")) && !(await S.$("#lock-sub")), "스토어 앱 잠금: 등급 고르기·결제 버튼 없음");
  await overflowCheck(S, "440px 스토어 앱 잠금"); await S.screenshot({ path: `${SHOTS}/store-lock.png` });
  await wait(600);
  ok((await count(`push_tokens where user_id='${sid}' and token='fcm-test-token-0123456789abcdef' and platform='ios'`)) === 1, "스토어 앱: 로그인하면 푸시 알림 허락을 받고 기기 토큰 저장");
  ok((await S.evaluate(() => window.__push.asked)) === 1, "스토어 앱: 알림 허락은 한 번만 물음");
  await q1("update profiles set sub_until = current_date + 30, plan = 'standard' where id=$1", [sid]);
  await S.click("#lock-check"); await S.waitForSelector("nav.nav");
  await acct(S);
  const sheet = await S.textContent(".sheet");
  ok((await S.textContent("#tplan-line")).includes("명") && !/\d[\d,]*원/.test(await S.textContent("#tplan-line")), "스토어 앱 내 등급: 회원 수·기한만, 가격 없음");
  ok(!(await S.$("#tplan-btns")) && !(await S.$("#tplan-change")) && !(await S.$("#tplan-legal")), "스토어 앱 내 등급: 등급 바꾸기·카드·해지 버튼 없음");
  ok(!/서버 설정/.test(sheet) && !/환불 정책/.test(sheet), "스토어 앱: 서버 설정·환불 정책 없음");
  ok((await S.getAttribute("#acct-legal a:has-text('개인정보처리방침')", "href")) === "https://narcissus2m-ui.github.io/tempt-pt/legal/privacy.html", "스토어 앱: 개인정보처리방침은 웹 주소로 열림");
  ok(!(await S.$("a[href*='guide/trainer.html']")), "스토어 앱: 결제 설명이 있는 강사용 안내서 링크 숨김");
  await overflowCheck(S, "440px 스토어 앱 계정 창"); await S.screenshot({ path: `${SHOTS}/store-account.png` });
  // 알림 생기면 푸시 트리거: 설정 전·pg_net 없어도 알림 저장은 그대로
  await q1("insert into push_config(k, v) values ('url', 'https://example.invalid/functions/v1/push') on conflict (k) do update set v = excluded.v");
  await q1("insert into notifications(user_id, kind, title, body) values ($1, 'test', '테스트', '푸시 트리거 확인')", [sid]);
  ok((await count(`notifications where user_id='${sid}' and kind='test'`)) === 1, "푸시 트리거: pg_net이 없어도 알림 저장은 됨");
  // 로그아웃하면 이 기기 토큰 지움
  await S.click("#acct-logout"); await S.waitForSelector("text=로그인 없이 이 기기에서만 쓰기");
  ok((await count(`push_tokens where user_id='${sid}'`)) === 0, "스토어 앱: 로그아웃하면 이 기기로 푸시 안 감(토큰 지움)");

  // 웹은 그대로: 잠금 화면에 가격·결제
  const W = await open(browser, "web-trainer");
  await signup(W, "강사", "웹강사", "wt@test.kr");
  ok(/\d[\d,]*원/.test(await W.textContent("#trainer-lock")) && !!(await W.$("#plan-pick")), "웹: 잠금 화면에 등급·요금 그대로");
  ok((await count("push_tokens")) === 0, "웹: 푸시 토큰 저장 안 함");

  // 320px 계정 삭제 확인
  await W.setViewportSize({ width: 320, height: 700 });
  await acct(W); await W.click("#acct-del");
  await overflowCheck(W, "320px 계정 삭제 확인");

  ok(errors.length === 0, "페이지 오류 없음" + (errors.length ? " → " + errors.slice(0, 5).join(" | ") : ""));
  await browser.close(); await pool.end();
  console.log(`\n${passed}개 통과`);
})().catch(async (e) => { console.error(e); console.error(errors.slice(0, 5)); process.exit(1); });
