// TEMPT PT 강사 구독 결제 e2e: 카드 등록 → 첫 결제 → 등급 올리기·내리기 → 정기 결제 → 실패·재시도·잠금 → 해지·다시 켜기 → 7일 환불 → 서버 보안
// 실행: TZ=Asia/Seoul node tests/e2e-billing.js [스크린샷 폴더]   (e2e-fit.js와 같은 로컬 Postgres. 가짜 토스는 tests/fake.js)
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const { handle, pool, ANON, toss, billing, log } = require("./fake");
const ROOT = path.resolve(__dirname, "..");
const FILE = "http://app.test/index.html"; // file://는 주소가 바뀌면 저장소가 가끔 비워져서 http로
const SHOTS = process.argv[2] || "/tmp/billshots";
fs.mkdirSync(SHOTS, { recursive: true });
const NM = ROOT + "/node_modules/";
const LIBS = {
  "react.production.min.js": NM + "react/umd/react.production.min.js",
  "react-dom.production.min.js": NM + "react-dom/umd/react-dom.production.min.js",
  "supabase.js": NM + "@supabase/supabase-js/dist/umd/supabase.js",
};
// 가짜 토스 SDK: 카드 등록 창 대신 바로 successUrl로 이동
const FAKE_SDK = `window.TossPayments = function (ck) { window.__tossCk = ck; return { payment: function (o) { return { requestBillingAuth: async function (r) {
  window.__tossReq = r; const u = r.successUrl + (r.successUrl.indexOf("?") >= 0 ? "&" : "?") + "customerKey=" + encodeURIComponent(o.customerKey) + "&authKey=" + (window.__authKey || "auth_" + Date.now());
  location.href = u; } }; } }; };`;
async function setup(ctx) {
  await ctx.route("**/*", async (route) => {
    const req = route.request(); const url = req.url();
    if (url.startsWith("http://app.test/")) { const f = new URL(url).pathname.slice(1); const fp = f.startsWith("legal/") ? ROOT + "/" + f : ROOT + "/" + f; return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: fs.existsSync(fp) ? fs.readFileSync(fp) : "" }); }
    if (url === "https://js.tosspayments.com/v2/standard") return route.fulfill({ status: 200, contentType: "application/javascript", body: FAKE_SDK });
    if (url.startsWith("https://test.supabase.co/")) {
      const buf = req.postDataBuffer();
      const [status, body] = await handle(req.method(), url, req.headers(), buf ? buf.toString("utf8") : null, buf);
      return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: body == null ? "" : JSON.stringify(body) });
    }
    const name = url.split("/").pop();
    if (LIBS[name]) return route.fulfill({ status: 200, contentType: "application/javascript", body: fs.readFileSync(LIBS[name]) });
    return route.fulfill({ status: 200, body: "" });
  });
}
const q1 = async (sql, a) => (await pool.query(sql, a)).rows;
const asRole = async (sub, sql, a) => { const c = await pool.connect(); try { await c.query("begin"); await c.query(sub ? "set local role authenticated" : "set local role anon"); await c.query("select set_config('request.jwt.claim.sub', $1, true)", [sub || ""]); const r = await c.query(sql, a); await c.query("rollback"); return r; } catch (e) { await c.query("rollback").catch(() => {}); return { error: e.message }; } finally { c.release(); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (c, m) => { if (!c) throw new Error("FAIL: " + m); passed++; console.log("✓", m); };
const errors = [];
const PAGES = [];
const PHONE = { viewport: { width: 440, height: 956 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, timezoneId: "Asia/Seoul", locale: "ko-KR" };
const kstToday = async () => (await q1("select public.kst_today()::text d"))[0].d;
const sub = async (id) => (await q1("select s.*, p.plan, p.sub_until::text su, s.paid_until::text pu, s.period_start::text ps from subscriptions s join profiles p on p.id = s.trainer_id where trainer_id=$1", [id]))[0];
const pays = async (id) => q1("select kind, plan, amount, status, period_start::text ps, period_end::text pe from payments where trainer_id=$1 order by id", [id]);
const cronKey = async () => (await q1("select v from billing_secrets where k='cron_key'"))[0].v;
const cron = async () => (await billing({ action: "cron" }, null, await cronKey()))[1];

async function open(browser, tag) {
  const ctx = await browser.newContext(PHONE); await setup(ctx);
  const p = await ctx.newPage(); PAGES.push([tag, p]); p.on("pageerror", (e) => errors.push(tag + " " + e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(tag + " console " + m.text()); });
  await ctx.addInitScript((k) => { localStorage.setItem("crackgym.guide.v1.server", JSON.stringify({ url: "https://test.supabase.co", key: k })); if (!sessionStorage.getItem("cg-tour")) localStorage.setItem("crackgym.guide.v1.tour", "*"); window.CG_TOSS_CK = "test_ck_fake"; }, ANON);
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
async function acct(p) { while (await p.$(".sheet")) { await p.click(".sheet >> text=닫기"); await wait(200); } await p.click('button[aria-label="계정과 저장 상태"]'); await p.waitForSelector("#tplan-line"); }
async function reload(p) { await p.click("text=서버에서 새로고침"); await wait(700); }
const shot = async (p, n) => { await p.screenshot({ path: `${SHOTS}/${n}.png` }); const el = (await p.$(".card:has(#tplan-line)")) || (await p.$("#trainer-lock")); if (el) await el.screenshot({ path: `${SHOTS}/${n}-card.png` }).catch(() => {}); };
async function overflowCheck(p, tag) {
  const bad = await p.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push("page-x " + document.documentElement.scrollWidth);
    document.querySelectorAll(".app button, .app .pill, .app h3, .sheet button, .sheet .pill, .sheet h3").forEach((el) => {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height || el.classList.contains("icon")) return;
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "auto") out.push((el.id || el.className) + ": " + (el.textContent || "").trim().slice(0, 30) + " " + el.scrollWidth + ">" + el.clientWidth);
    });
    document.querySelectorAll(".app .btn, .app .pill, .sheet .btn, .sheet .pill, .nw").forEach((el) => {
      const r = el.getBoundingClientRect(); if (!r.width) return;
      const lh = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.5;
      const pad = parseFloat(getComputedStyle(el).paddingTop) + parseFloat(getComputedStyle(el).paddingBottom) + parseFloat(getComputedStyle(el).borderTopWidth) * 2;
      if (r.height - pad > lh * 1.6) out.push("wrap " + (el.id || el.className) + ": " + el.textContent.trim().slice(0, 30));
    });
    return out;
  });
  ok(bad.length === 0, `${tag}: 넘침·줄바꿈 없음` + (bad.length ? " → " + bad.slice(0, 6).join(" | ") : ""));
}

(async () => {
  await pool.query("delete from public.members where id in ('payref', 'payx')"); await pool.query("delete from public.payments"); await pool.query("delete from public.billing_keys"); await pool.query("delete from public.subscriptions");
  await pool.query("delete from public.profiles where display_name like '결제%'"); await pool.query("delete from auth.users where raw_user_meta_data->>'display_name' like '결제%'");
  await pool.query(fs.readFileSync(ROOT + "/supabase/schema.sql", "utf8"));
  ok(true, "schema.sql (결제 표 포함) 다시 실행해도 오류 없음");
  const today = await kstToday();
  const browser = await chromium.launch();

  // ── 잠금 화면: 카드 등록 버튼, 동의 전에는 못 누름, 약관 링크·사업자 정보
  const T = await open(browser, "trainer");
  await signup(T, "강사", "결제코치", "pay1@test.kr");
  const tid = (await q1("select id from profiles where display_name='결제코치'"))[0].id;
  ok(await T.$("#trainer-lock #lock-pay") && !(await T.$("#lock-sub")), "결제 켜짐: 잠금 화면에 카드 등록 버튼 (구독 신청 버튼 대신)");
  ok(await T.$eval("#lock-pay", (b) => b.disabled), "자동 결제 동의 전에는 카드 등록 못 누름");
  ok((await T.$$("#bill-agree .legal a")).length === 3 && (await T.$$("#foot-legal a")).length === 3, "동의 칸·바닥에 이용약관·환불 정책·개인정보처리방침 링크");
  ok((await T.textContent("#biz-info")).includes("사업자등록번호"), "바닥에 판매자 정보 (사업자등록번호·통신판매업)");
  for (const f of ["terms", "refund", "privacy"]) ok(fs.existsSync(ROOT + `/legal/${f}.html`), `legal/${f}.html 있음`);
  await T.click('#plan-pick [data-plan="basic"]');
  ok((await T.textContent("#bill-agree")).includes("9,000원"), "동의 문구에 고른 등급 요금");
  await overflowCheck(T, "440px 결제 잠금 화면"); await shot(T, "b-lock-440");
  await T.setViewportSize({ width: 320, height: 640 }); await overflowCheck(T, "320px 결제 잠금 화면"); await shot(T, "b-lock-320"); await T.$eval("#lock-check", (e) => e.scrollIntoView({ block: "end" })); await T.screenshot({ path: `${SHOTS}/b-lock-320-bottom.png` }); await T.setViewportSize({ width: 440, height: 956 });

  // ── 카드 등록 → 돌아오면 첫 결제 → 잠금 풀림
  await T.check("#bill-agree input");
  await T.click("#lock-pay");
  await T.waitForSelector("nav.nav", { timeout: 15000 });
  ok(!(await T.$("#trainer-lock")), "카드 등록 후 첫 결제 → 잠금 풀림");
  ok(!(await T.evaluate(() => location.search)), "돌아온 주소의 authKey는 바로 지움");
  let s = await sub(tid), P = await pays(tid);
  ok(P.length === 1 && P[0].kind === "first" && P[0].amount === 9000 && P[0].status === "done", "첫 결제 9,000원 (베이직)");
  ok(s.plan === "basic" && s.auto_renew && s.ps === today && s.pu === (await q1("select public.period_end_of($1)::text d", [today]))[0].d, "결제 기간 한 달 (오늘 ~ 다음 달 전날)");
  ok(s.su === (await q1("select (public.period_end_of($1) + 1)::text d", [today]))[0].d, "만료일은 다음 결제일 당일까지 열림");
  ok(s.card === "신한 · 123*", "카드는 카드사·끝자리만 저장");
  ok(toss.charges[0].amount === 9000 && toss.charges[0].customerKey === s.customer_key, "토스에 보낸 금액·고객 키가 서버 값");

  // ── 내 구독 화면
  await acct(T);
  ok((await T.textContent("#tplan-bill")).includes("다음 결제") && (await T.textContent("#tplan-card")).includes("신한"), "내 구독: 다음 결제일·결제 카드");
  await T.click("#tplan-history"); await T.waitForSelector("#pay-list");
  ok((await T.$$("#pay-list li")).length === 1 && (await T.textContent("#pay-list")).includes("첫 결제"), "결제 내역 1건");
  await T.click(".sheet .card >> text=닫기");
  await overflowCheck(T, "440px 내 구독 (결제)"); await shot(T, "b-plan-440");

  // 등급 올리기: 첫날이면 차액 = 15,000 - 9,000
  await T.click("#tplan-change"); await T.click('#plan-pick [data-plan="standard"]');
  await T.waitForSelector("#tplan-quote b");
  ok((await T.textContent("#tplan-quote")).includes("6,000원"), "올리기 차액 미리 보기 (남은 기간 일할)");
  await overflowCheck(T, "440px 등급 올리기"); await T.setViewportSize({ width: 320, height: 640 }); await overflowCheck(T, "320px 등급 올리기"); await shot(T, "b-up-320"); await T.setViewportSize({ width: 440, height: 956 });
  await T.click("#tplan-up"); await T.waitForSelector("#tplan-msg");
  ok((await T.textContent("#tplan-msg")).includes("6,000원"), "올리기 결제 완료 안내");
  s = await sub(tid); P = await pays(tid);
  ok(s.plan === "standard" && P[1].kind === "upgrade" && P[1].amount === 6000 && s.pu === P[0].pe, "올리기: 바로 스탠다드, 결제 기간은 그대로");
  // 내리기 예약
  await T.click("#tplan-change"); await T.click('#plan-pick [data-plan="basic"]');
  ok((await T.textContent("#tplan-quote")).includes("다음 결제일"), "내리기는 다음 결제일부터 안내");
  await T.click("#tplan-down"); await wait(600);
  s = await sub(tid);
  ok(s.next_plan === "basic" && s.plan === "standard", "내리기 예약: 지금은 스탠다드, 다음 결제부터 베이직");
  ok((await T.textContent("#tplan-bill")).includes("베이직으로 바뀜") && (await T.textContent("#tplan-bill")).includes("9,000원"), "다음 결제 금액이 바뀐 등급으로 보임");
  ok(!!(await asRole(tid, "select public.billing_set_next_plan('pro')")).error, "서버: 높은 등급은 예약 불가(바로 올리기만)");

  // ── 정기 결제: 기간이 끝나면 매일 아침 실행
  ok((await cron()).due === 0, "기간 안에는 정기 결제 대상 아님");
  await q1("update subscriptions set paid_until = public.kst_today() - 1, period_start = public.kst_today() - 31 where trainer_id=$1", [tid]);
  await q1("update profiles set sub_until = public.kst_today() where id=$1", [tid]);
  await q1("update payments set period_start = period_start - 31, period_end = period_end - 31 where trainer_id=$1", [tid]); // 지난달 결제였던 것처럼
  let c = await cron();
  s = await sub(tid); P = await pays(tid);
  ok(c.due === 1 && c.done === 1 && P[2].kind === "renew" && P[2].amount === 9000 && P[2].plan === "basic", "정기 결제: 예약한 베이직 요금으로 결제");
  ok(s.plan === "basic" && s.next_plan == null && s.ps === today && s.fail_count === 0, "정기 결제 후 등급 베이직, 새 기간 시작");
  ok((await q1("select count(*)::int n from notifications where user_id=$1 and kind='billing' and title='구독 결제 완료'", [tid]))[0].n === 1, "정기 결제 완료 알림");
  ok((await cron()).due === 0, "같은 기간은 다시 결제하지 않음");

  // ── 결제 실패 → 하루씩 유예 → 카드 바꾸면 바로 결제
  await q1("update subscriptions set paid_until = public.kst_today() - 2, period_start = public.kst_today() - 32 where trainer_id=$1", [tid]);
  await q1("delete from payments where trainer_id=$1 and kind='renew'", [tid]);
  await q1("update profiles set sub_until = public.kst_today() - 1 where id=$1", [tid]);
  toss.failNext = 1;
  c = await cron(); s = await sub(tid);
  ok(c.failed === 1 && s.fail_count === 1 && s.last_error === "잔액이 부족해요", "카드 거절 → 실패 1번, 사유 저장");
  ok(s.su >= today, "실패해도 유예 기간 동안은 열림");
  ok((await cron()).due === 0, "오늘 이미 실패했으면 오늘은 다시 안 함");
  ok((await q1("select count(*)::int n from notifications where user_id=$1 and title='구독 결제 실패'", [tid]))[0].n === 1, "결제 실패 알림");
  await T.click(".sheet-h >> text=닫기"); await acct(T); await reload(T);
  ok((await T.textContent("#tplan-bill")).includes("결제가 안 됐어요"), "내 구독: 결제 실패 안내");
  await T.click(".sheet-h >> text=닫기"); await wait(200);
  ok(await T.$("#bill-fail"), "화면 위에 결제 실패 띠");
  await overflowCheck(T, "440px 결제 실패 띠"); await shot(T, "b-fail-440");
  await T.click("#bill-fail .linkbtn"); await T.waitForSelector("#tplan-cardbtn");
  await T.click("#tplan-cardbtn");
  await T.waitForSelector("nav.nav", { timeout: 15000 }); await wait(1500);
  s = await sub(tid); P = await pays(tid);
  ok(s.fail_count === 0 && P[P.length - 1].kind === "renew" && P[P.length - 1].status === "done", "카드 바꾸면 밀린 정기 결제를 바로 처리");
  ok(toss.issued === 2 && (await q1("select billing_key from billing_keys where trainer_id=$1", [tid]))[0].billing_key.endsWith("_2"), "새 카드 빌링키로 교체");

  // ── 세 번 실패 → 잠김 → 등록된 카드로 다시 구독
  await q1("update subscriptions set paid_until = public.kst_today() - 4, period_start = public.kst_today() - 34, fail_count = 2 where trainer_id=$1", [tid]);
  await q1("delete from payments where trainer_id=$1 and kind='renew'", [tid]);
  await q1("update profiles set sub_until = public.kst_today() - 1 where id=$1", [tid]);
  toss.failNext = 1; c = await cron(); s = await sub(tid);
  ok(s.fail_count === 3 && s.su < today, "세 번째 실패 → 만료 (잠김)");
  ok((await cron()).due === 0, "세 번 실패 뒤에는 자동 재시도 멈춤");
  ok(!!(await asRole(tid, "insert into public.members(id, name, trainer_id) values ('payx', 'x', $1)", [tid])).error, "서버: 잠긴 강사는 회원 등록 불가");
  await acct(T); await reload(T); await T.click(".sheet-h >> text=닫기"); await T.waitForSelector("#trainer-lock");
  ok(await T.$("#lock-again") && (await T.textContent("#lock-card")).includes("신한"), "잠금 화면: 등록된 카드로 다시 구독");
  await overflowCheck(T, "440px 다시 구독"); await T.setViewportSize({ width: 320, height: 640 }); await overflowCheck(T, "320px 다시 구독"); await shot(T, "b-again-320"); await T.$eval("#lock-check", (e) => e.scrollIntoView({ block: "end" })); await T.screenshot({ path: `${SHOTS}/b-again-320-bottom.png` }); await T.setViewportSize({ width: 440, height: 956 });
  await T.check("#bill-agree input"); await T.click("#lock-again"); await T.waitForSelector("nav.nav", { timeout: 15000 });
  s = await sub(tid); P = await pays(tid);
  ok(P[P.length - 1].kind === "first" && P[P.length - 1].ps === today && s.fail_count === 0 && s.su > today, "다시 구독: 오늘부터 새 기간");

  // ── 해지 · 다시 켜기
  await acct(T);
  await T.click("#tplan-cancel"); await T.waitForSelector("#tplan-cancel-ask");
  await overflowCheck(T, "440px 해지 확인");
  await T.click("#tplan-cancel-ok"); await T.waitForSelector("#tplan-resume");
  s = await sub(tid);
  ok(!s.auto_renew && s.su === s.pu, "해지: 자동 결제 끔, 결제한 기간 끝까지 사용");
  ok((await T.textContent("#tplan-bill")).includes("해지됨"), "내 구독: 해지됨 표시");
  await q1("update subscriptions set paid_until = public.kst_today() - 1 where trainer_id=$1", [tid]);
  ok((await cron()).due === 0, "해지하면 정기 결제 안 함");
  await q1("update subscriptions set paid_until = public.period_end_of(public.kst_today()) where trainer_id=$1", [tid]);
  await T.click("#tplan-resume"); await wait(700);
  s = await sub(tid);
  ok(s.auto_renew && s.su > s.pu, "자동 결제 다시 켜기");

  // ── 7일 안 환불 (회원 없음)
  await reload(T); await T.waitForSelector("#tplan-refund");
  await T.click("#tplan-refund"); await overflowCheck(T, "440px 환불 확인"); await shot(T, "b-refund-440");
  const before = toss.cancels.length;
  await T.click("#tplan-refund-ok"); await T.waitForSelector("#trainer-lock", { timeout: 15000 });
  P = await pays(tid); s = await sub(tid);
  ok(toss.cancels.length === before + 1 && P[P.length - 1].status === "canceled", "환불: 토스 결제 취소, 내역 '환불'");
  ok(!s.auto_renew && s.su < today, "환불하면 바로 구독 끝 (잠김)");

  // 회원을 연결했으면 환불 불가 (서버)
  await q1("update payments set status='done' where trainer_id=$1 and status='canceled'", [tid]);
  await q1("update subscriptions set paid_until = public.period_end_of(public.kst_today()), auto_renew = true where trainer_id=$1", [tid]);
  await q1("insert into members(id, name, trainer_id) values ('payref', '환불회원', $1)", [tid]);
  if (!(await q1("select 1 from member_trainers where member_id='payref'")).length) await q1("insert into member_trainers(member_id, trainer_id) values ('payref', $1)", [tid]);
  ok((await billing({ action: "refund" }, tid))[1].ok === false, "서버: 회원을 연결한 뒤에는 7일 환불 불가");
  ok((await asRole(tid, "select public.refund_ok() v")).rows[0].v === false, "환불 버튼 조건도 서버가 판단");

  // ── 서버 보안: 앱(강사·회원·비로그인)은 결제 상태를 직접 못 바꿈
  ok(((await asRole(tid, "select * from public.billing_keys")).error || "").includes("permission"), "빌링키는 강사 본인도 못 읽음");
  ok(((await asRole(tid, "update public.subscriptions set paid_until = '2099-01-01' where trainer_id = $1 returning 1", [tid])).error || "").includes("permission"), "구독 기간 직접 수정 불가");
  ok(((await asRole(tid, "insert into public.payments(trainer_id, order_id, kind, plan, amount, status) values ($1, 'hack1', 'first', 'pro', 0, 'done')", [tid])).error || "").includes("permission"), "결제 내역 직접 추가 불가");
  for (const f of ["billing_start($1, 'first', 'pro')", "billing_finish('x', true)", "billing_save_key($1, 'a', 'b', 'c')", "billing_refunded($1, '{}')"]) ok(!!(await asRole(tid, `select public.${f}`, f.includes("$1") ? [tid] : [])).error, `서버 전용 함수 막힘: ${f.split("(")[0]}`);
  ok(((await asRole(tid, "update public.profiles set sub_until = '2099-01-01', plan = 'pro' where id = $1 returning sub_until::text, plan", [tid])).rows || [{}])[0].plan !== "pro", "강사가 스스로 등급·만료일 못 바꿈");
  ok((await billing({ action: "cron" }, null, "wrong"))[0] === 401 && (await billing({ action: "cron" }, null, null))[0] === 401, "정기 결제 호출은 비밀 키가 맞아야 함");
  ok((await billing({ action: "start", plan: "pro" }, null))[0] === 401, "로그인 안 하면 결제 못 함");
  const muser = (await q1("insert into auth.users(raw_user_meta_data) values ('{\"role\":\"member\",\"display_name\":\"결제회원\"}') returning id"))[0].id;
  ok(!!(await asRole(muser, "select public.billing_customer()")).error, "회원은 결제 고객 키를 못 만듦 (회원 무료)");
  const other = (await q1("insert into auth.users(raw_user_meta_data) values ('{\"role\":\"trainer\",\"display_name\":\"결제다른\"}') returning id"))[0].id;
  await asRole(other, "select public.billing_customer()");
  await q1("insert into subscriptions(trainer_id) values ($1) on conflict do nothing", [other]);
  const r = await billing({ action: "issue", authKey: "auth_x", customerKey: s.customer_key, plan: "pro" }, other);
  ok(r[1].ok === false && !(await q1("select 1 from billing_keys where trainer_id=$1", [other])).length, "다른 강사의 고객 키로 카드 등록 불가");
  ok((await billing({ action: "issue", authKey: "bad_1", customerKey: "x", plan: "pro" }, other))[1].error.includes("카드"), "카드 등록 실패 사유 전달");

  // 응답을 못 받은 주문은 다음 실행에서 토스에 확인해 정리
  await q1("insert into payments(trainer_id, order_id, kind, plan, amount, period_start, period_end, created_at) values ($1, 'cgstale_1', 'upgrade', 'pro', 100, public.kst_today(), public.kst_today(), now() - interval '20 minutes')", [tid]);
  c = await cron();
  ok(c.stale === 1 && (await q1("select status from payments where order_id='cgstale_1'"))[0].status === "failed", "확인 안 된 주문 정리 (토스에 없으면 실패)");

  ok(errors.length === 0, "페이지 오류 없음" + (errors.length ? " → " + errors.slice(0, 5).join(" | ") : ""));
  console.log(`\n${passed}개 통과`);
  await browser.close(); await pool.end();
})().catch(async (e) => { console.error(e); console.error("FAKELOG", log.slice(-3).join("\n")); for (const [t, p] of PAGES) { try { await p.screenshot({ path: `${SHOTS}/FAIL-${t}.png` }); console.error("--", t, (await p.innerText("body")).slice(0, 1200)); } catch (x) {} } console.error("errors:", errors.slice(0, 8)); process.exit(1); });
