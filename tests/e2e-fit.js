// TEMPT PT e2e: 강사 → 회원 연결 → 수업 개설 · 일정(일간/주간/월간/일괄) · 요청 · 노쇼 · 과제 도장 · 알림 · 마스터 구독
// 실행: TZ=Asia/Seoul node tests/e2e-fit.js [스크린샷 폴더]   (로컬 Postgres 16 + test-supabase-shim.sql 먼저)
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const { handle, pool, ANON } = require("./fake");
const ROOT = path.resolve(__dirname, "..");
const FILE = "file://" + ROOT + "/index.html";
const SHOTS = process.argv[2] || "/tmp/fitshots";
fs.mkdirSync(SHOTS, { recursive: true });
const NM = ROOT + "/node_modules/";
const LIBS = {
  "react.production.min.js": NM + "react/umd/react.production.min.js",
  "react-dom.production.min.js": NM + "react-dom/umd/react-dom.production.min.js",
  "supabase.js": NM + "@supabase/supabase-js/dist/umd/supabase.js",
};
async function setup(ctx) {
  await ctx.route("**/*", async (route) => {
    const req = route.request(); const url = req.url();
    if (url.startsWith("file://")) return route.continue();
    if (url.startsWith("https://test.supabase.co/")) {
      const buf = req.postDataBuffer();
      const [status, body] = await handle(req.method(), url, req.headers(), buf ? buf.toString("utf8") : null, buf);
      if (body && body.__raw) return route.fulfill({ status, contentType: body.mime, headers: { "access-control-allow-origin": "*" }, body: body.__raw });
      return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: body == null ? "" : JSON.stringify(body) });
    }
    const name = url.split("/").pop();
    if (LIBS[name]) return route.fulfill({ status: 200, contentType: "application/javascript", body: fs.readFileSync(LIBS[name]) });
    return route.fulfill({ status: 200, body: "" });
  });
}
const q1 = async (sql, a) => (await pool.query(sql, a)).rows;
const asRole = async (sub, sql, a) => { const c = await pool.connect(); try { await c.query("begin"); await c.query("set local role authenticated"); await c.query("select set_config('request.jwt.claim.sub', $1, true)", [sub]); const r = await c.query(sql, a); await c.query("rollback"); return r; } catch (e) { await c.query("rollback").catch(() => {}); return { error: e.message }; } finally { c.release(); } };
const count = async (t) => +(await q1(`select count(*) from ${t}`))[0].count;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (c, m) => { if (!c) throw new Error("FAIL: " + m); passed++; console.log("✓", m); };
const errors = [];
const PAGES = [];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==", "base64");
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addD = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return iso(x); };
const at = (date, t) => new Date(`${date}T${t}:00`).toISOString();
const PHONE = { viewport: { width: 440, height: 956 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, timezoneId: "Asia/Seoul", locale: "ko-KR" };

async function open(browser, tag, opts = PHONE) {
  const ctx = await browser.newContext(opts); await setup(ctx);
  const p = await ctx.newPage(); PAGES.push([tag, p]); p.on("pageerror", (e) => errors.push(tag + " " + e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(tag + " console " + m.text()); });
  await ctx.addInitScript((k) => { localStorage.setItem("crackgym.guide.v1.server", JSON.stringify({ url: "https://test.supabase.co", key: k })); if (!sessionStorage.getItem("cg-tour")) localStorage.setItem("crackgym.guide.v1.tour", "*"); }, ANON);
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
const asRoleCommit = async (sub, sql, a) => { const c = await pool.connect(); try { await c.query("begin"); await c.query("set local role authenticated"); await c.query("select set_config('request.jwt.claim.sub', $1, true)", [sub]); const r = await c.query(sql, a); await c.query("commit"); return r; } finally { c.release(); } };
async function refresh(p) {
  while (await p.$(".modal-bg")) { await p.keyboard.press("Escape"); await wait(150); }
  await p.click('button[aria-label="계정과 저장 상태"]');
  await p.click("text=서버에서 새로고침"); await wait(700); await p.click(".sheet >> text=닫기"); await wait(300);
}
const SUB = { assign: ["schedule", "과제"], trainers: ["member", "내 강사"], usage: ["member", "소진률"], inbox: ["member", "문의"] };
const tab = async (p, k) => {
  if (SUB[k]) { await p.click(`nav [data-tab=${SUB[k][0]}]`); await wait(250); await p.click(`#sub-${SUB[k][0]} > .seg button:has-text("${SUB[k][1]}")`); }
  else await p.click(`nav [data-tab=${k}]`);
  await wait(250);
};
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/${n}.png` });
// 화면 넘침 검사: 가로 스크롤, 글자가 상자 밖으로 나감
async function overflowCheck(p, tag) {
  const bad = await p.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push("page-x " + document.documentElement.scrollWidth);
    document.querySelectorAll(".app button, .app .pill, .app .cnt, .app .tag, .app .chip, .app .mev, .app .tg-ev b, .app .tg-ev span, .app .slot, .app .stamp, .app h3, .app .kv3 b, .app .kv3 span, .modal button, .modal h3").forEach((el) => {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height || el.classList.contains("icon")) return; // 알림 숫자 배지는 일부러 밖으로
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "auto") out.push((el.id || el.className) + ": " + (el.textContent || "").trim().slice(0, 30) + " " + el.scrollWidth + ">" + el.clientWidth);
    });
    // 한 줄 라벨이 두 줄로 쪼개졌는지 (버튼·칩·알약·숫자)
    document.querySelectorAll(".app .btn, .app .pill, .app .cnt, .app .chip, .app .seg button, .nav button span, .modal .btn").forEach((el) => {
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
  // DB 비우기 → schema.sql 다시 실행(재실행 안전 확인 겸)
  for (const t of ["chat_messages", "chat_rooms", "consult_targets", "consults", "notifications", "requests", "assignments", "schedules", "packages", "sessions", "measurements", "member_aliases", "member_trainers", "members", "exercises", "profiles"]) await pool.query(`delete from public.${t}`);
  await pool.query("delete from storage.objects"); await pool.query("delete from auth.users");
  await pool.query(fs.readFileSync(ROOT + "/supabase/schema.sql", "utf8"));
  ok(true, "schema.sql 다시 실행해도 오류 없음");
  const browser = await chromium.launch();
  const today = addD(0), tmr = addD(1), yday = addD(-1);

  // ── 강사 가입
  const T = await open(browser, "trainer");
  await T.click(".authwrap .seg >> text=가입");
  ok((await T.$$eval(".authwrap .seg button", (b) => b.map((x) => x.textContent))).join() === "로그인,가입,회원,강사,관리자", "가입 화면: 회원·강사·관리자");
  await signup(T, "강사", "김코치", "t1@test.kr");
  const tid = (await q1("select id from profiles where display_name='김코치'"))[0].id;
  ok((await q1("select role from profiles where id=$1", [tid]))[0].role === "trainer", "강사 가입 → 강사 계정");
  // 구독 전 강사: 잠금 화면 + 서버도 막힘
  ok(await T.$("#trainer-lock") && !(await T.$("nav.nav")), "구독 전 강사: 자물쇠 잠금 화면 (탭 없음)");
  ok(!!(await asRole(tid, "insert into public.members(id, name, trainer_id) values ('lockx', 'x', $1)", [tid])).error, "서버: 구독 전 강사는 회원 등록 불가");
  await overflowCheck(T, "440px 강사 잠금 화면"); await shot(T, "t-lock");
  ok((await T.$$("#plan-pick .plan")).length === 3, "잠금 화면: 등급 3개 (5명·10명·무제한)");
  await T.click('#plan-pick [data-plan="basic"]');
  ok((await T.textContent("#lock-sub")).includes("베이직 · 월 9,000원"), "등급 고르면 신청 버튼에 요금");
  await T.click("#lock-sub"); await T.waitForSelector("#lock-msg");
  ok((await T.textContent("#lock-msg")).includes("구독 신청을 보냈어요"), "구독 신청하기 버튼");
  await T.click("#lock-check"); await wait(500);
  ok(await T.$("#trainer-lock"), "구독 전에는 계속 잠김");
  await q1("update profiles set sub_until = current_date + 30, plan = 'basic' where id=$1", [tid]); // 실서버에서는 마스터가 등급 + 1개월
  await T.click("#lock-check"); await T.waitForSelector("nav.nav");
  ok(!(await T.$("#trainer-lock")), "구독되면 잠금이 풀림");
  ok((await T.$$eval("nav button span", (s) => s.map((x) => x.textContent))).join() === "홈,일정,회원,운동,영양,분석", "강사 탭: 홈·일정(캘린더·과제)·회원·운동·영양·분석");
  ok(await T.textContent(".wm") === "TEMPTPILATES & PT", "머리글 이름 TEMPT PILATES & PT");
  ok((await T.title()) === "TEMPT PT", "문서 제목 TEMPT PT");
  ok(!(await T.content()).includes("선생님"), "화면에 '선생님' 표현 없음");

  // 기본 운동 목록: 앱(app.jsx)과 서버(schema.sql)가 같은 내용, 부위·도구가 모두 앱에 있는 값
  const appEx = await T.evaluate(() => DEFAULT_EXERCISES.map((e) => [e.id, e.name, e.cat, e.p.join(), e.s.join(), e.eq, e.note]));
  const srvEx = (await q1("select id, name, category, muscles, muscles2, equipment, note from exercises where created_by is null")).map((r) => [r.id, r.name, r.category, r.muscles.join(), r.muscles2.join(), r.equipment, r.note]);
  const srt = (l) => JSON.stringify(l.slice().sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  ok(appEx.length === 249 && srt(appEx) === srt(srvEx), "기본 운동 249개: 앱과 서버 내용이 같음");
  ok(new Set(appEx.map((e) => e[1].replace(/\s/g, ""))).size === 249, "기본 운동 이름이 겹치지 않음");
  ok(await T.evaluate(() => DEFAULT_EXERCISES.every((e) => e.p.length && [...e.p, ...e.s].every((k) => MUSCLES[k]) && !e.s.some((k) => e.p.includes(k)) && eqFor(e.cat).includes(e.eq))), "기본 운동마다 부위·도구가 있음");
  ok(await T.evaluate(() => Object.keys(MUSCLES).every((k) => TERMS["mu_" + k] && (BODY.f[k] || BODY.b[k]))), "부위마다 설명과 신체도 그림이 있음 (전완·내전근 포함)");

  // 회원 등록 → 초대 코드
  await T.click("text=+ 회원 추가"); await T.fill("#new-name", "박회원"); await T.press("#new-name", "Enter");
  await T.waitForSelector("#invite-code", { timeout: 8000 }).catch(async (e) => { await shot(T, "dbg"); console.log(await T.textContent("main"), (await q1("select * from members"))); throw e; });
  const code = (await T.textContent("#invite-code")).trim();
  ok(/^[A-Z0-9]{6}$/.test(code) && (await q1("select invite_code from members where name='박회원'"))[0].invite_code === code, "회원 등록 → 6자리 초대 코드");
  const mid = (await q1("select id from members where name='박회원'"))[0].id;
  ok((await count(`member_trainers where member_id='${mid}' and trainer_id='${tid}'`)) === 1, "등록한 강사가 자동으로 담당 강사");

  // 새 수업 개설하기: 10회 × 7일 → 소진 기한 자동 70일
  await T.click("#pkg-new"); await T.fill("#pkg-total", "10"); await T.fill("#pkg-per", "7");
  ok(await T.inputValue("#pkg-exp") === addD(70), "소진 기한 = 수업 수 × 1회당 기한(일)");
  await T.click("#pkg-save"); await T.waitForSelector("#pkg-sum");
  const pk = (await q1("select * from packages where member_id=$1", [mid]))[0];
  ok(pk && pk.total === 10 && pk.per_days === 7 && pk.trainer_id === tid, "수업 패키지 저장 (서버)");
  await shot(T, "t-member");

  // 일정 탭 · 일간: 내일 10:00 빈 칸 → 잡기 (정시/30분)
  await tab(T, "schedule");
  ok(await T.$("#cal-day") || await T.$("#cal-week") || await T.$("#cal-month"), "일정 탭 열림");
  if (!(await T.$("#cal-day"))) await T.click(".calbar .seg >> text=일간");
  await T.click('button[aria-label="다음"]');
  await T.click(`[data-slot="${tmr} 10:30"]`);
  await T.waitForSelector("#quick-add");
  ok((await T.$$eval("#quick-add .seg button", (b) => b.map((x) => x.textContent))).slice(0, 2).join() === "10:00,10:30", "빈 칸 누르면 정시·30분 중 고르기");
  await T.click('#quick-add .seg button:has-text("10:00")');
  await T.click('#qa-members [data-m="박회원"]');
  ok((await T.textContent("#pkg-line")).includes("남은 세션 10"), "잡기 전에 남은 세션 보여 줌");
  await T.click("#qa-go"); await T.waitForSelector(`[data-sch]`);
  const s1 = (await q1("select * from schedules where member_id=$1", [mid]))[0];
  ok(s1 && s1.kind === "lesson" && s1.package_id === pk.id && new Date(s1.starts_at).toISOString() === at(tmr, "10:00"), "수업 일정 저장 + 수업 패키지 자동 연결");
  ok((await count(`notifications where kind='schedule'`)) === 0, "아직 연결 안 된 회원에게는 알림 없음");
  ok((await T.textContent("#cal-counts")).replace(/\s/g, "") === "수업1보강0과제0", "오른쪽 위 개수: 수업 1 · 보강 0 · 과제 0");
  await shot(T, "t-day");

  // 일정 상세: 10분 단위로 바꾸기
  await T.click(`[data-sch="${s1.id}"]`); await T.waitForSelector("#sch-sheet");
  ok((await T.$$eval("#sch-time option", (o) => o.map((x) => x.value))).includes("10:10"), "상세 시간은 10분 단위");
  await T.selectOption("#sch-time", "10:10"); await T.fill("#sch-note", "하체 위주");
  await T.click("#plan-add"); await T.click('#plan-lib [data-ex="백 스쿼트"] input').catch(async () => { await T.click("#plan-lib li:first-child input"); });
  await T.click("#plan-done"); await T.click("#sch-save"); await wait(800);
  const s1b = (await q1("select * from schedules where id=$1", [s1.id]))[0];
  ok(new Date(s1b.starts_at).toISOString() === at(tmr, "10:10") && s1b.note === "하체 위주" && s1b.plan.length === 1, "일정 시각(10분 단위)·메모·미리 할 운동 저장");

  // 주간·월간
  await T.click(".calbar .seg >> text=주간"); await T.waitForSelector("#cal-week");
  ok((await T.$$("#cal-week .tg-dh")).length === 7 && (await T.textContent("#cal-week .tg-dh b")) === "월", "주간: 월~일 7칸");
  ok((await T.$$("#cal-week .tg-gut span")).length === 20, "주간: 왼쪽 시간 눈금 05~00시");
  await shot(T, "t-week");
  await T.click(".calbar .seg >> text=월간"); await T.waitForSelector("#cal-month");
  ok(await T.$(`#cal-month [data-date="${tmr}"] .mev`), "월간: 날짜 칸에 그날 일정");
  await shot(T, "t-month");
  await T.click(`#cal-month [data-date="${tmr}"]`); await T.waitForSelector("#cal-day");
  ok(true, "월간 날짜 누르면 일간으로");

  // 월간 일괄 잡기: 다음 달 1일·8일
  await T.click('#bulk-members [data-m="박회원"]'); await T.waitForSelector("#bulk");
  await T.click('button[aria-label="다음 달"]');
  const nm = new Date(); nm.setMonth(nm.getMonth() + 1, 1); const ym = iso(nm).slice(0, 7);
  for (const dd of ["01", "08", "11"]) { await T.click(`#bulk-cal [data-date="${ym}-${dd}"]`); await T.click(`#bulk-times [data-t="19:00"]`); }
  ok((await T.$$("#bulk-list li")).length === 3, "날짜 → 시간 반복으로 3개 담음");
  await shot(T, "t-bulk");
  const before = await count(`schedules where member_id='${mid}' and starts_at >= '${ym}-01'`); // 월말에는 내일 일정도 다음 달이라 차이로 셈
  await T.click("#bulk-go"); await wait(900);
  if ((await count(`schedules where member_id='${mid}' and starts_at in ('${at(ym + "-01", "19:00")}', '${at(ym + "-08", "19:00")}', '${at(ym + "-11", "19:00")}')`)) !== 3) { await shot(T, "dbg-bulk"); console.log("toast:", await T.textContent(".toast").catch(() => "-"), await T.textContent("#bulk").catch(() => "-")); }
  ok((await count(`schedules where member_id='${mid}' and starts_at in ('${at(ym + "-01", "19:00")}', '${at(ym + "-08", "19:00")}', '${at(ym + "-11", "19:00")}')`)) === 3, "한꺼번에 등록 (3개)");

  // 지난 수업 (어제) → 소진 확인
  await q1("insert into schedules(id, trainer_id, member_id, kind, starts_at, minutes) values ('past1', $1, $2, 'lesson', $3, 50)", [tid, mid, at(yday, "09:00")]);
  await q1("insert into schedules(id, trainer_id, member_id, kind, starts_at, minutes) values ('past2', $1, $2, 'bonus', $3, 50)", [tid, mid, at(yday, "11:00")]);
  await refresh(T);
  await tab(T, "member"); await T.click('[data-member="박회원"] [data-act="edit"]').catch(() => {});
  await T.waitForSelector("#pkg-sum");
  const kv = await T.$$eval("#pkg-sum b", (b) => b.map((x) => x.textContent));
  ok(kv[0] === "9" && kv[1] === "4", "지난 수업 1회 소진 (남은 9 · 예정 4), 보강은 소진 안 됨");

  // ── 소진률 탭 (강사 전용): 소진률 · 속도 · 남은 세션 · 재등록 예정 달
  ok((await T.$$eval("#sub-member > .seg button", (b) => b.map((x) => x.textContent))).join() === "회원,소진률,문의", "강사 회원 탭 위에 [회원 | 소진률 | 문의]");
  await tab(T, "usage"); await T.waitForSelector('#usage-list [data-member="박회원"]');
  const urow = async () => T.$eval('#usage-list [data-member="박회원"]', (li) => ({ b: li.dataset.bucket, t: li.textContent }));
  let u = await urow();
  ok(u.t.includes("소진 1/10회 (10%)") && u.t.includes("남은 세션 9회") && u.t.includes("잡은 수업 4"), "소진률 1/10 · 남은 세션 9 · 잡아 둔 수업 4");
  ok(u.t.includes("속도 주 1회 · 계획 주 1회") && u.t.includes("알맞음"), "소진 속도 = 최근 끝난 수업 ÷ 주, 계획 = 7 ÷ 1회당 기한");
  ok(u.t.includes("다이어트") || u.t.includes("유지") || /린매스업|벌크업|지구력/.test(u.t), "회원 목표(운동 목적) 표시");
  const pkgId = (await q1("select id, expires_on from packages where member_id=$1", [mid]))[0];
  const bucketOf = (d) => (d.slice(0, 7) === today.slice(0, 7) ? "this" : d.slice(0, 7) === iso(new Date(new Date(today + "T00:00").setMonth(new Date(today + "T00:00").getMonth() + 1, 1))).slice(0, 7) ? "next" : "later");
  // 기한을 사흘 뒤로 줄이면 → 기한이 재등록 날짜, 남는 세션 경고
  await q1("update packages set expires_on = $2 where id=$1", [pkgId.id, addD(3)]); await refresh(T); await tab(T, "usage");
  u = await urow();
  ok(u.b === bucketOf(addD(3)), `기한이 먼저 오면 기한 달로 재등록 예정 (${u.b})`);
  ok(await T.$('#usage-list [data-member="박회원"] .warn'), "기한 안에 못 쓸 세션이 남으면 경고");
  await T.click(`#usage-tiles [data-f="${u.b === "later" ? "this" : u.b}"]`); await wait(200);
  ok(u.b === "later" ? !(await T.$('#usage-list [data-member="박회원"]')) : !!(await T.$('#usage-list [data-member="박회원"]')), "타일 누르면 그 달 회원만");
  await overflowCheck(T, "440px 소진률"); await shot(T, "t-usage");
  await T.setViewportSize({ width: 320, height: 640 }); await wait(200); await overflowCheck(T, "320px 소진률"); await shot(T, "t-usage-320"); await T.setViewportSize({ width: 440, height: 956 });
  // 세션을 다 쓰면 → 지금 필요
  await q1("update packages set total = 1 where id=$1", [pkgId.id]); await refresh(T); await tab(T, "usage");
  u = await urow();
  ok(u.b === "now" && u.t.includes("지금 필요"), "세션을 다 쓰면 '지금 필요'");
  await tab(T, "home"); await T.waitForSelector("#renew-home");
  ok((await T.$$eval("#renew-home b", (b) => b.map((x) => x.textContent)))[2] === "1명", "강사 홈 재등록 예정: 지금 필요 1명");
  await T.click("#renew-home"); await T.waitForSelector("#usage-list"); ok(true, "홈 재등록 카드 → 소진률 화면");
  await q1("update packages set total = 10, expires_on = $2 where id=$1", [pkgId.id, pkgId.expires_on]); await refresh(T);

  // ── 회원 가입 → 초대 코드 연결
  const M = await open(browser, "member");
  await signup(M, "회원", "박회원", "m1@test.kr");
  await M.waitForSelector("#claim-code");
  ok((await M.$$eval("nav button span", (s) => s.map((x) => x.textContent))).join() === "홈,일정,운동,영양,분석,내 정보", "회원 탭: 홈·일정(캘린더·과제)·운동·영양·분석·내 정보(내 강사)");
  await shot(M, "m-start");
  await M.fill("#claim-code", code); await M.click("#claim-go"); await wait(1200);
  const muid = (await q1("select id from profiles where display_name='박회원'"))[0].id;
  ok((await q1("select user_id from members where id=$1", [mid]))[0].user_id === muid, "초대 코드로 강사와 연결");
  ok((await count(`notifications where user_id='${tid}' and kind='link'`)) === 1, "강사에게 연결 알림");

  // 첫 로그인 사용법: 할지 묻기 → 탭 둘러보기 → 안내서 위치. 한 번 끝나면 다시 안 뜸, 계정 창에서 다시 보기
  await M.evaluate(() => { sessionStorage.setItem("cg-tour", "1"); localStorage.removeItem("crackgym.guide.v1.tour"); });
  await M.reload(); await M.waitForSelector("#tour-yes");
  ok((await M.textContent("#tour")).includes("둘러볼까요"), "첫 로그인: 사용법 둘러볼지 물어봄");
  await M.click("#tour-yes"); await M.waitForSelector("#tour-next");
  const seen = [];
  for (let i = 0; i < 6; i++) { seen.push(await M.$eval("nav button.on", (b) => b.dataset.tab)); await M.click("#tour-next"); await wait(150); }
  ok(seen.join() === "home,schedule,workout,nutrition,stats,member", "둘러보기: 탭을 하나씩 열며 설명 " + seen.join());
  ok((await M.textContent("#tour-guide")).includes("회원용 안내서") && (await M.textContent("#tour-guide")).includes("용어집"), "마지막: 안내서·용어집 위치 안내");
  await shot(M, "m-tour-guide");
  await M.click("#tour-done"); await M.reload(); await M.waitForSelector("nav.nav"); await wait(400);
  ok(!(await M.$("#tour")), "한 번 끝내면 다시 안 뜸");
  await M.click('button[aria-label="계정과 저장 상태"]'); await M.click("#acct-tour"); await M.waitForSelector("#tour-no");
  await M.click("#tour-no"); ok(!!(await M.$("#tour-guide")), "‘괜찮아요’를 눌러도 안내서 위치는 알려 줌");
  await M.click("#tour-done"); await M.evaluate(() => sessionStorage.removeItem("cg-tour"));

  // 식단: 회원이 적으면 서버에 저장, 강사는 보기만 (화면 + 서버)
  await tab(M, "nutrition"); await M.waitForSelector("#food-q");
  await M.fill("#food-q", "현미"); await M.click('.food-hit:has-text("현미밥")'); await M.click("#food-add"); await wait(1500);
  const ml = await q1("select * from meals where member_id=$1", [mid]);
  ok(ml.length === 1 && ml[0].name === "현미밥" && +ml[0].kcal === 361 && ml[0].created_by === muid, "식단: 회원이 적은 음식 서버 저장");
  ok(!!(await asRole(tid, "insert into public.meals(id, member_id, date, name, kcal) values ('mhack', $1, current_date, 'x', 1)", [mid])).error, "서버: 강사는 회원 식단을 적을 수 없음");
  ok(((await asRole(tid, "delete from public.meals where member_id=$1", [mid])).rowCount || 0) === 0, "서버: 강사는 회원 식단을 지울 수 없음");
  ok((await asRole(tid, "select * from public.meals where member_id=$1", [mid])).rows.length === 1, "서버: 연결된 강사는 회원 식단을 볼 수 있음");
  await refresh(T); await tab(T, "nutrition"); await T.waitForSelector("#meal-list");
  ok(!!(await T.$('[data-meal="현미밥"]')) && !!(await T.$("#meal-ro")) && !(await T.$("#food-q")) && !(await T.$('[data-meal="현미밥"] .x')), "강사 화면: 회원 식단 보기만 (입력·빼기 없음)");
  await tab(M, "trainers"); await M.waitForSelector('[data-trainer="김코치"]');
  ok(!(await M.$$eval("#sub-member > .seg button", (b) => b.map((x) => x.textContent))).includes("소진률") && !(await M.$("#usage-list")) && !(await M.$("#renew-home")), "회원 계정에는 소진률 화면·재등록 카드 없음");
  ok((await M.textContent('[data-trainer="김코치"]')).includes("남은 세션 9회"), "회원 강사 탭: 연결된 강사 목록 + 남은 세션");

  // 강사 프로필 작성 → 회원에게 보임
  await T.click('button[aria-label="계정과 저장 상태"]'); await T.waitForSelector("#tp-form");
  await T.fill("#tp-nick", "코치K"); await T.fill("#tp-philo-in", "다치지 않고 오래 운동하는 몸"); await T.fill("#tp-career-in", "퍼스널 트레이너 7년"); await T.fill("#tp-certs-in", "생활스포츠지도사 2급");
  await T.click("#tp-save"); await T.waitForSelector("#tp-msg"); await shot(T, "t-account"); await T.click(".sheet >> text=닫기");
  await refresh(M); await tab(M, "trainers");
  await M.click('[data-trainer="코치K"] .minfo'); await M.waitForSelector("#tr-profile");
  ok((await M.textContent("#tp-philo")).includes("다치지 않고") && (await M.textContent("#tp-certs")).includes("2급"), "회원: 강사 프로필(철학·경력·자격) 보기");
  await shot(M, "m-trainer");

  // 회원: 일정 보기 → 취소 요청(사유)
  await tab(M, "schedule");
  if (!(await M.$("#cal-week"))) await M.click(".calbar .seg >> text=주간");
  await M.click(".calbar >> text=오늘"); await shot(M, "m-week");
  if (!(await M.$(`[data-sch="${s1.id}"]`))) await M.click('button[aria-label="다음"]'); // 일요일엔 내일이 다음 주
  await M.click(`[data-sch="${s1.id}"]`); await M.waitForSelector("#sch-sheet");
  ok(!(await M.$("#sch-save")) && !(await M.$("#sch-del")), "회원은 일정을 고치거나 지울 수 없음 (화면)");
  await M.click("#req-cancel"); await M.fill("#req-reason", "야근"); await M.click("#req-send"); await wait(900);
  const rq = (await q1("select * from requests where kind='cancel'"))[0];
  ok(rq && rq.reason === "야근" && rq.trainer_id === tid && rq.schedule_id === s1.id, "취소 요청 저장 (사유 포함)");
  ok((await count(`notifications where user_id='${tid}' and kind='request'`)) === 1, "강사에게 취소 요청 알림");
  await M.click("#sch-sheet >> text=닫기").catch(() => {});

  // 회원: 빈 칸 → 수업 일정 요청 (강사 고르기)
  await M.click(".calbar .seg >> text=일간"); await M.click(".calbar >> text=오늘");
  const d3 = addD(3);
  for (let i = 0; i < 3; i++) await M.click('button[aria-label="다음"]');
  await M.click(`[data-slot="${d3} 19:00"]`); await M.waitForSelector("#req-book");
  await M.click('#rb-trainers [data-t="코치K"]').catch(() => {});
  await M.click("#rb-send"); await wait(900);
  const rb = (await q1("select * from requests where kind='book'"))[0];
  ok(rb && new Date(rb.want_at).toISOString() === at(d3, "19:00") && rb.trainer_id === tid, "회원 수업 일정 요청 (강사 선택)");
  ok(!!(await asRole(muid, "insert into public.schedules(id, member_id, starts_at) values ('hack', $1, now())", [mid])).error, "서버: 회원은 일정을 직접 못 잡음");
  ok(!!(await asRole(muid, "update public.schedules set status='canceled' where id=$1", [s1.id])).error || (await asRole(muid, "update public.schedules set status='canceled' where id=$1", [s1.id])).rowCount === 0, "서버: 회원은 일정을 직접 취소 못 함");

  // 강사: 알림 → 요청 승인
  await refresh(T);
  ok(/알림 \d+개/.test(await T.getAttribute("#bell", "aria-label")), "강사 알림 종에 안 읽은 개수");
  await T.click("#bell"); await T.waitForSelector("#notify"); await shot(T, "t-notify");
  await T.click('#notify [data-kind="request"] button'); await T.waitForSelector("#req-list");
  ok((await T.$$("#req-list li")).length === 2, "강사 일정 탭에 회원 요청 2건");
  await shot(T, "t-requests");
  await T.click('#req-list li[data-req="cancel"] [data-act="approve"]'); await wait(900);
  ok((await q1("select status, cancel_reason from schedules where id=$1", [s1.id]))[0].status === "canceled", "취소 요청 승인 → 일정 취소 (소진 안 됨)");
  await T.click('#req-list li[data-req="book"] [data-act="approve"]'); await wait(900);
  ok((await count(`schedules where member_id='${mid}' and starts_at='${at(d3, "19:00")}' and status='planned'`)) === 1, "수업 일정 요청 승인 → 일정 생김");
  ok((await count(`notifications where user_id='${muid}' and kind='decided'`)) === 2, "회원에게 승인 알림 2건");

  // 노쇼: 지난 수업 체크 → 소진 유지, 다시 누르면 해제, 그 시간에 새로 잡기 가능
  await tab(T, "schedule"); await T.click(".calbar .seg >> text=일간");
  await T.click(".calbar >> text=오늘"); await T.click('button[aria-label="이전"]');
  await T.click('[data-sch="past1"]'); await T.waitForSelector("#sch-noshow");
  await T.click("#sch-noshow"); await wait(800);
  ok((await q1("select status from schedules where id='past1'"))[0].status === "noshow", "노쇼 체크");
  ok(!(await T.isDisabled(`[data-slot="${yday} 09:00"]`)), "노쇼 시간 칸에 다시 잡을 수 있음");
  await T.click("#sch-noshow"); await wait(800);
  ok((await q1("select status from schedules where id='past1'"))[0].status === "planned", "노쇼 다시 누르면 해제");
  ok(!!(await asRole(tid, "update public.schedules set status='noshow' where id=$1", [(await q1("select id from schedules where starts_at > now() and status='planned' limit 1"))[0].id])).error, "서버: 시작 전 수업은 노쇼 불가");

  // 지난 수업 → 운동 기록 쓰기 (미리 할 운동 이어짐)
  await q1("update schedules set plan=$1 where id='past1'", [JSON.stringify([{ id: "e1", kind: "strength", cat: "gym", exId: "bench", name: "벤치 프레스", mus: ["chest"], sets: [{ w: 40, r: 10, rir: 2 }] }])]);
  await refresh(T); await tab(T, "schedule"); await T.click(".calbar >> text=오늘"); await T.click('button[aria-label="이전"]');
  await T.click('[data-sch="past1"]'); await T.click("#sch-log"); await wait(600);
  ok((await T.inputValue("#s-date")) === yday && (await T.inputValue("#s-time")) === "09:00", "운동 기록 쓰기: 날짜·시각 채워짐");
  ok((await T.content()).includes("벤치프레스") && (await T.inputValue(".sets input")) === "40", "운동 기록 쓰기: 미리 정한 운동이 들어옴");
  await T.click("#s-save"); await wait(1500);
  ok((await count(`sessions where schedule_id='past1'`)) === 1, "운동 기록이 그 수업과 연결돼 저장");

  // 지난 수업 삭제 → 세션 복구
  await tab(T, "schedule"); await T.click(".calbar >> text=오늘"); await T.click('button[aria-label="이전"]');
  await T.click('[data-sch="past1"]'); await T.click("#sch-del");
  ok((await T.textContent("#sch-sheet")).includes("복구"), "지난 수업 삭제 안내: 세션 복구");
  await T.click("#sch-del-ok"); await wait(900);
  await tab(T, "member"); await T.click('[data-member="박회원"] [data-act="edit"]').catch(() => {}); await T.waitForSelector("#pkg-sum");
  ok((await T.$$eval("#pkg-sum b", (b) => b.map((x) => x.textContent)))[0] === "10", "지난 수업 삭제 → 남은 세션 10으로 복구");

  // ── 과제: 운동 여러 개 체크 · 무게/횟수/RIR · 기한
  await tab(T, "assign"); await T.click("#as-new"); await T.waitForSelector("#as-form");
  await T.click('#as-members [data-m="박회원"]'); await T.fill("#as-title", "하체 홈트");
  await T.click("#plan-add"); const boxes = await T.$$("#plan-lib li input"); await boxes[0].click(); await boxes[1].click(); await T.click("#plan-done");
  ok((await T.$$(".plan-e")).length === 2, "과제: 운동 2개 체크");
  await T.fill(".plan-e .sets input[aria-label='횟수']", "15");
  await T.fill("#as-due", tmr); await shot(T, "t-assign-form");
  await T.click("#as-save"); await wait(900);
  const as1 = (await q1("select * from assignments"))[0];
  ok(as1 && as1.items.length === 2 && String(as1.items[0].sets[0].r) === "15" && iso(new Date(as1.due_on)) === tmr, "과제 저장 (운동·횟수·기한)");
  ok((await count(`notifications where user_id='${muid}' and kind='assignment'`)) === 1, "회원에게 과제 알림");
  // 기한 지난 과제 (미제출 도장 확인용)
  await q1("insert into assignments(id, trainer_id, member_id, title, items, due_on) values ('aold', $1, $2, '지난 과제', $3, $4)", [tid, mid, JSON.stringify(as1.items.slice(0, 1)), yday]);

  // 회원: 과제 탭 → 체크 → 사진 → 제출 → 도장
  await refresh(M);
  ok((await M.getAttribute("#bell", "aria-label")).startsWith("알림"), "회원 알림 종");
  await tab(M, "assign"); await M.waitForSelector('[data-as="하체 홈트"]');
  ok(await M.$('[data-as="지난 과제"] [data-stamp="miss"]'), "기한 지난 과제: 미제출 도장");
  await shot(M, "m-assign");
  await M.click('[data-as="하체 홈트"] .asrow'); await M.waitForSelector("#as-sheet");
  ok(await M.isDisabled("#as-submit"), "운동을 다 체크해야 제출 가능");
  for (const b of await M.$$("#as-items input[type=checkbox]")) await b.click();
  const fi = await M.$("#as-sheet input[type=file]"); if (fi) { await fi.setInputFiles({ name: "proof.png", mimeType: "image/png", buffer: PNG }); await wait(1200); }
  await M.fill("#as-memo", "마지막 세트 힘듦"); await M.click("#as-submit"); await wait(1200);
  const as1b = (await q1("select * from assignments where id=$1", [as1.id]))[0];
  ok(!!as1b.done_at && as1b.member_note === "마지막 세트 힘듦", "과제 제출 (완료 시각·메모)");
  ok(!fi || as1b.photos.length === 1, "인증 사진 첨부");
  ok(await M.$('#as-sheet [data-stamp="ok"]'), "제출 완료 도장");
  ok((await count(`sessions where id='as_${as1.id}'`)) === 1, "제출한 과제가 운동 기록에도 들어감");
  ok((await count(`notifications where user_id='${tid}' and kind='submitted'`)) === 1, "강사에게 제출 알림");
  await shot(M, "m-stamp");
  await M.click("#as-sheet >> text=닫기");
  await M.click('[data-as="지난 과제"] .asrow'); for (const b of await M.$$("#as-items input[type=checkbox]")) await b.click(); await M.click("#as-submit"); await wait(1000);
  ok(await M.$('#as-sheet [data-stamp="late"]'), "기한 뒤 제출: 지연 제출 도장");
  await M.click("#as-sheet >> text=닫기");
  ok(!!(await asRole(muid, "update public.assignments set due_on = current_date + 10 where id='aold'")).error || (await asRole(muid, "update public.assignments set due_on = current_date + 10 where id='aold'")).rowCount === 0, "서버: 회원은 과제 기한을 못 바꿈");

  // ── 자율학습: 회원이 스스로 만드는 과제 (강사는 보기만, 제출 때 알림)
  const tNoti0 = await count(`notifications where user_id='${tid}'`), mNoti0 = await count(`notifications where user_id='${muid}'`);
  await M.click("#as-self-new"); await M.waitForSelector("#as-form");
  ok(!(await M.$("#as-members")), "자율학습: 회원 고르는 칸 없음");
  await M.fill("#as-title", "아침 스트레칭");
  await M.click("#plan-add"); await M.selectOption("#plan-mus", "forearms"); await M.fill(".plan-pick .search", "리스트컬");
  ok((await M.$$eval("#plan-lib [data-ex]", (l) => l.map((x) => x.dataset.ex))).join() === "덤벨 리스트 컬,바벨 리버스 리스트 컬,바벨 리스트 컬", "운동 고르기: 부위(전완)로 좁히고 띄어쓰기 없이 검색");
  await M.fill(".plan-pick .search", ""); await M.selectOption("#plan-mus", ""); await M.click("#plan-done");
  await M.click("#plan-add"); const sb0 = await M.$$("#plan-lib li input"); await sb0[0].click(); await M.click("#plan-done");
  await M.click("#as-save"); await wait(900);
  const sa = (await q1("select * from assignments where title='아침 스트레칭'"))[0];
  ok(sa && sa.self === true && sa.trainer_id === muid && sa.member_id === mid, "자율학습 저장 (self, 만든 회원 본인)");
  ok((await count(`notifications where user_id='${tid}'`)) === tNoti0 && (await count(`notifications where user_id='${muid}'`)) === mNoti0, "자율학습 만들 때는 알림 없음");
  await M.waitForSelector('[data-as="아침 스트레칭"][data-self="1"] .tag.self');
  ok((await M.textContent('[data-as="아침 스트레칭"]')).includes("자율학습"), "목록에 자율학습 꼬리표");
  await M.click('#as-src >> text=자율학습'); await wait(200);
  ok((await M.$$("#as-list li")).length === 1 && !!(await M.$('[data-as="아침 스트레칭"]')), "자율학습 필터");
  await M.click('#as-src >> text=강사 과제'); await wait(200);
  ok(!(await M.$('[data-as="아침 스트레칭"]')) && !!(await M.$('[data-as="하체 홈트"]')), "강사 과제 필터");
  await M.click('#as-src >> text=전체'); await wait(200);
  await M.click('[data-as="하체 홈트"] .asrow'); await M.waitForSelector("#as-sheet");
  ok(!(await M.$("#as-edit")) && !(await M.$("#as-del")), "회원은 강사 과제를 못 고치고 못 지움");
  await M.click("#as-sheet >> text=닫기");
  await M.click('[data-as="아침 스트레칭"] .asrow'); await M.waitForSelector("#as-sheet");
  await M.click("#as-edit"); await M.waitForSelector("#as-form"); await M.fill("#as-title", "아침 스트레칭 20분"); await M.click("#as-save"); await wait(900);
  ok((await q1("select title from assignments where id=$1", [sa.id]))[0].title === "아침 스트레칭 20분", "자율학습 고치기");
  await shot(M, "m-self-list");
  await M.click('[data-as="아침 스트레칭 20분"] .asrow'); await M.waitForSelector("#as-sheet");
  for (const b of await M.$$("#as-items input[type=checkbox]")) await b.click();
  await M.click("#as-submit"); await wait(1200);
  ok(await M.$('#as-sheet [data-stamp="ok"]'), "자율학습 제출: 제출 완료 도장");
  await shot(M, "m-self-stamp");
  ok((await q1(`select note from sessions where id='as_${sa.id}'`))[0]?.note === "자율학습: 아침 스트레칭 20분", "제출한 자율학습이 운동 기록에 들어감");
  ok((await count(`notifications where user_id='${tid}' and kind='submitted' and title='자율학습 제출'`)) === 1, "연결된 강사에게 자율학습 제출 알림");
  ok(!(await M.$("#as-edit")), "제출한 자율학습은 고치기 없음");
  await M.click("#as-sheet >> text=닫기");
  // 서버 권한
  ok((await asRole(muid, "update public.assignments set title='x' where id=$1", [sa.id])).rowCount === 0, "서버: 제출한 자율학습은 못 고침");
  ok(!!(await asRole(muid, "insert into public.assignments(id, member_id, title, due_on) values ('ax1', 'nobody', 'x', current_date)")).error, "서버: 남의 회원에게 자율학습 못 만듦");
  const fake = await asRole(muid, "insert into public.assignments(id, member_id, title, due_on, self) values ('ax2', $1, 'x', current_date, false) returning self", [mid]);
  ok(fake.rows && fake.rows[0].self === true, "서버: 회원이 만든 과제는 언제나 자율학습");
  const tfake = await asRole(tid, "insert into public.assignments(id, member_id, title, due_on, self) values ('ax3', $1, 'x', current_date, true) returning self", [mid]);
  ok(tfake.rows && tfake.rows[0].self === false, "서버: 강사가 만든 과제는 자율학습이 될 수 없음");
  ok((await asRole(tid, "update public.assignments set title='x' where id=$1", [sa.id])).rowCount === 0 && (await asRole(tid, "delete from public.assignments where id=$1", [sa.id])).rowCount === 0, "서버: 강사는 회원 자율학습을 못 고치고 못 지움");
  ok((await asRole(tid, "select id from public.assignments where id=$1", [sa.id])).rowCount === 1, "서버: 연결된 강사는 자율학습을 볼 수 있음");
  // 강사 화면: 회원 자율학습 (보기만)
  await refresh(T); await tab(T, "assign");
  ok(!(await T.$('[data-as="아침 스트레칭 20분"]')), "강사 보낸 과제 목록에는 자율학습 없음");
  await T.click('#as-src >> text=회원 자율학습'); await T.waitForSelector('[data-as="아침 스트레칭 20분"]');
  await shot(T, "t-self-list");
  await T.click('[data-as="아침 스트레칭 20분"] .asrow'); await T.waitForSelector("#as-sheet");
  ok(!(await T.$("#as-edit")) && !(await T.$("#as-del")) && (await T.textContent("#as-sheet")).includes("자율학습"), "강사: 회원 자율학습 보기만");
  await T.click("#as-sheet >> text=닫기");
  await T.click('#as-src >> text=보낸 과제');
  // 제출 전 자율학습 지우기
  await M.click("#as-self-new"); await M.waitForSelector("#as-form"); await M.fill("#as-title", "지울 자율학습");
  await M.click("#plan-add"); await (await M.$$("#plan-lib li input"))[0].click(); await M.click("#plan-done"); await M.click("#as-save"); await wait(900);
  await M.click('[data-as="지울 자율학습"] .asrow'); await M.waitForSelector("#as-sheet"); await M.click("#as-del"); await M.click("#as-sheet .btn.danger"); await wait(900);
  ok((await count("assignments where title='지울 자율학습'")) === 0, "자율학습 지우기");

  // 회원 알림 읽음
  await M.click("#bell"); await M.waitForSelector("#notify"); await wait(600); await M.click("#notify >> text=닫기");
  ok((await count(`notifications where user_id='${muid}' and not read`)) === 0 && (await M.getAttribute("#bell", "aria-label")) === "알림", "알림 열면 읽음 처리");

  // ── 다른 강사: 남의 회원·일정 못 봄, 코드 못 씀
  const T2 = await open(browser, "trainer2");
  await signup(T2, "강사", "이강사", "t2@test.kr");
  const t2 = (await q1("select id from profiles where display_name='이강사'"))[0].id;
  ok(+(await asRole(t2, "select count(*) from public.schedules")).rows[0].count === 0 && +(await asRole(t2, "select count(*) from public.members")).rows[0].count === 0, "서버: 다른 강사는 남의 회원·일정 안 보임");
  ok(!!(await asRole(t2, "select public.claim_member($1)", [code])).error, "서버: 강사는 초대 코드를 쓸 수 없음");
  ok(!!(await asRole(t2, "insert into public.schedules(id, member_id, starts_at) values ('x2', $1, now() + interval '1 day')", [mid])).error, "서버: 연결 안 된 강사는 일정 못 잡음");
  ok((await asRole(muid, "update public.profiles set sub_until = current_date + 30 where id = $1 returning sub_until", [muid])).rows?.[0]?.sub_until == null, "서버: 회원이 스스로 구독 기간을 못 늘림");
  ok(!!(await asRole(tid, "select public.set_subscription($1, current_date + 30)", [muid])).error, "서버: 강사는 구독 지정 불가 (마스터만)");

  // ── 마스터: 구독 지정
  await q1("update profiles set is_master = true where id=$1", [t2]);
  await refresh(T2);
  ok((await T2.$$eval("nav button span", (s) => s.map((x) => x.textContent))).includes("관리"), "마스터: 관리 탭 보임");
  await tab(T2, "admin"); await T2.waitForSelector('#ms-members [data-user="박회원"]');
  ok((await T2.textContent('#ms-members [data-user="박회원"]')).includes("연결") && !(await T2.$('#ms-members [data-user="박회원"] >> text=+1개월')), "마스터: 회원 계정은 구독 없이 목록만 (회원 무료)");
  ok(+(await asRoleCommit(tid, "select count(*) from (select public.request_subscription()) x")).rows[0].count === 1 && (await count(`notifications where user_id='${t2}' and kind='subreq'`)) === 1, "강사 구독 신청 → 마스터에게 알림");
  ok((await asRoleCommit(tid, "select public.request_subscription() v")).rows[0].v === "already", "구독 신청은 하루 한 번");
  await refresh(T2); await tab(T2, "admin");
  ok(await T2.$('#ms-trainers [data-user="코치K"] >> text=+1개월'), "마스터: 강사 구독도 +1개월로 지정");
  await T2.selectOption('#ms-trainers [data-user="코치K"] select', "pro"); await T2.click('#ms-trainers [data-user="코치K"] >> text=+1개월'); await wait(900);
  ok((await q1("select plan from profiles where id=$1", [tid]))[0].plan === "pro", "마스터: 강사 등급 지정 (프로)");
  ok(!!(await asRole(tid, "update public.profiles set plan='basic' where id=$1 returning plan", [tid])).rows?.every((r) => r.plan === "pro"), "서버: 강사가 스스로 등급을 못 바꿈");
  ok(!!(await q1("update profiles set plan='unlimited' where id=$1", [tid]).catch((e) => ({ error: e.message }))).error, "서버: 없어진 등급(무제한·20명)은 지정 불가");
  // 등급 한도: 베이직(회원 15명)으로 내려서 확인. 강사 회원 목록 전체(대기 포함)로 셈
  await q1("update profiles set plan='basic' where id=$1", [tid]);
  const mine = async () => +(await q1("select count(*) from member_trainers where trainer_id=$1", [tid]))[0].count;
  for (let i = 1; (await mine()) < 15; i++) await q1("insert into members(id, name, trainer_id) values ($1, $2, $3)", ["lim" + i, "한도" + i, tid]);
  const lim = await asRole(tid, "insert into public.members(id, name, trainer_id) values ('lim99', 'x', $1)", [tid]);
  ok(!!lim.error && /member_limit/.test(lim.error), "서버: 베이직 15명 다 차면 회원 등록 막힘");
  await refresh(T); await tab(T, "member");
  ok((await T.textContent("#quota")).replace(/\s/g, "").includes("15/15명"), "회원 목록에 회원 수 / 한도");
  await overflowCheck(T, "440px 회원 한도"); await shot(T, "t-quota");
  await T.click('[aria-label="회원 추가"]'); await T.fill("#new-name", "여섯째"); await T.press("#new-name", "Enter"); await wait(500);
  ok((await count("members where name='여섯째'")) === 0 && (await T.textContent(".toast")).includes("15명까지"), "화면: 한도 넘으면 추가 막고 등급 올리기 안내");
  await T.click('button[aria-label="계정과 저장 상태"]'); await T.waitForSelector("#tplan-line");
  ok((await T.textContent("#tplan-state")) === "베이직", "강사 계정 화면: 내 구독 등급");
  await T.click("#tplan-change"); await overflowCheck(T, "440px 내 구독 등급 바꾸기");
  ok((await T.textContent("#plan-pick")).includes("상담 요청 주 5건") && (await T.textContent("#plan-pick")).includes("상담 요청 주 10건") && (await T.textContent("#plan-pick")).includes("상담 요청 무제한"), "등급 고르기: 주간 상담 요청 5 · 10 · 무제한 표시"); await shot(T, "t-plan"); await T.click(".sheet >> text=닫기");
  await q1("DELETE FROM members WHERE id LIKE 'lim%'");
  await q1("update profiles set plan='pro' where id=$1", [tid]);
  await refresh(T);
  ok(!(await q1("select 1 from pg_proc where proname in ('fee_status', 'member_fee_waived')")).length, "서버: 회원 구독료 관련 함수 없음 (회원 무료)");
  await shot(T2, "master");
  await refresh(M); await M.click('button[aria-label="계정과 저장 상태"]'); await M.waitForSelector("#acct-glossary");
  ok(!(await M.$("#sub-state")) && !(await M.textContent(".sheet")).includes("500원"), "회원 계정 화면: 구독 카드 없음 (회원 무료)");
  await shot(M, "m-account"); await M.click(".sheet >> text=닫기");

  // ── 강사 찾기 · 문의 채팅 · 상담 요청 (등급별 주간 한도 5 · 10 · 무제한)
  await tab(T, "member"); ok((await T.$$eval("#sub-member > .seg button", (b) => b.map((x) => x.textContent))).join() === "회원,소진률,문의", "강사 회원 탭 위에 [회원 | 소진률 | 문의]");
  await T.click('button[aria-label="계정과 저장 상태"]'); await T.waitForSelector("#tp-find");
  await T.selectOption("#tp-reg-sido", "서울"); await T.selectOption("#tp-reg-sgg", "강남구"); await T.click("#tp-reg-add");
  await T.selectOption("#tp-reg-sido", "경기"); await T.click("#tp-reg-add");
  ok((await T.$$eval("#tp-regions li span", (s) => s.map((x) => x.textContent))).join() === "서울 강남구,경기 전체", "강사 프로필: 활동 지역 시·군·구 / 시·도 전체로 추가");
  await T.click('#tp-svc [data-svc="diet"]'); await T.click('#tp-svc [data-svc="rehab"]'); await T.check("#tp-listed");
  await overflowCheck(T, "440px 강사 찾기 설정"); await shot(T, "t-find-settings");
  await T.click("#tp-save"); await T.waitForSelector("#tp-msg"); await T.click(".sheet >> text=닫기");
  const tp1 = (await q1("select tprofile from profiles where id=$1", [tid]))[0].tprofile;
  ok(tp1.listed === true && tp1.regions.join() === "서울 강남구,경기" && tp1.services.join() === "diet,rehab" && tp1.philosophy.includes("다치지"), "서버: 지역·서비스·공개 저장 (기존 프로필 유지)");
  // 다른 강사들: 베이직(서울 전체·다이어트), 비공개, 구독 끝남
  const mkT = async (name, plan, until, tpj) => { const id = (await q1("insert into auth.users(raw_user_meta_data) values ($1) returning id", [{ role: "trainer", display_name: name }]))[0].id; await q1("update profiles set plan=$2, sub_until=$3, tprofile=$4 where id=$1", [id, plan, until, tpj]); return id; };
  const bid = await mkT("최베이직", "basic", addD(30), { nickname: "최베이직", regions: ["서울"], services: ["diet"], listed: true });
  await mkT("숨은강사", "pro", addD(30), { nickname: "숨은강사", regions: ["서울 강남구"], services: ["diet"], listed: false });
  await mkT("만료강사", "pro", addD(-2), { nickname: "만료강사", regions: ["서울 강남구"], services: ["diet"], listed: true });
  const sid = await mkT("스탠강사", "standard", addD(30), { nickname: "스탠강사", regions: ["부산 해운대구"], services: ["diet"], listed: true });

  // 강사 없는 회원: 내 강사 › 강사 찾기
  const M3 = await open(browser, "member3");
  await signup(M3, "회원", "정회원", "m3@test.kr");
  const m3 = (await q1("select id from profiles where display_name='정회원'"))[0].id;
  await tab(M3, "trainers"); await M3.waitForSelector("#trainers");
  ok((await M3.$$eval("#trainers > .seg button", (b) => b.map((x) => x.textContent))).join() === "내 강사,강사 찾기,채팅", "회원 내 강사 화면: [내 강사 | 강사 찾기 | 채팅]");
  await M3.click('#trainers > .seg button:has-text("강사 찾기")'); await M3.waitForSelector("#f-go");
  await M3.selectOption("#f-sido", "서울"); await M3.selectOption("#f-sgg", "강남구"); await M3.selectOption("#f-svc", "diet"); await M3.click("#f-go"); await M3.waitForSelector("#find-list"); await wait(300);
  let names = await M3.$$eval("#find-list [data-trainer]", (l) => l.map((x) => x.dataset.trainer));
  ok(names.join() === "최베이직,코치K", "서울 강남구 · 다이어트: 강남구 강사 + 서울 전체 강사 (비공개·구독 끝난 강사 빠짐)");
  await M3.selectOption("#f-svc", "rehab"); await M3.click("#f-go"); await wait(500);
  ok((await M3.$$eval("#find-list [data-trainer]", (l) => l.map((x) => x.dataset.trainer))).join() === "코치K", "서비스로 거르기 (재활·통증)");
  await M3.selectOption("#f-sido", "경기"); await M3.selectOption("#f-sgg", "수원시"); await M3.selectOption("#f-svc", ""); await M3.click("#f-go"); await wait(500);
  ok((await M3.$$eval("#find-list [data-trainer]", (l) => l.map((x) => x.dataset.trainer))).join() === "코치K", "경기 전체 강사는 경기 수원시 검색에도 나옴");
  await M3.selectOption("#f-sido", "부산"); await M3.click("#f-go"); await wait(500);
  ok((await M3.$$eval("#find-list [data-trainer]", (l) => l.map((x) => x.dataset.trainer))).join() === "스탠강사", "부산 전체 검색 → 부산 해운대구 강사");
  const ft = (await asRole(m3, "select * from public.find_trainers('서울', '강남구', null)")).rows || [];
  ok(ft.length === 2 && ft.every((r) => !("display_name" in r) && !("plan" in r) && !("sub_until" in r)), "서버: 찾기 결과엔 공개 프로필만 (실명·등급·구독 없음)");
  ok(((await asRole(m3, "select id from public.profiles where id=$1", [tid])).rows || []).length === 0, "서버: 연결 안 된 회원은 강사 profiles 표를 직접 못 봄");
  await M3.selectOption("#f-sido", "서울"); await M3.selectOption("#f-sgg", "강남구"); await M3.click("#f-go"); await wait(500);
  await overflowCheck(M3, "440px 강사 찾기"); await shot(M3, "m-find");
  await M3.click('#find-list [data-trainer="코치K"] .minfo'); await M3.waitForSelector("#pub-profile");
  ok((await M3.textContent("#pub-regions")).includes("서울 강남구") && (await M3.textContent("#pub-regions")).includes("경기 전체") && (await M3.textContent("#pub-svc")).includes("재활·통증") && (await M3.textContent("#pub-philo")).includes("다치지"), "공개 프로필: 지역·서비스·철학");
  await overflowCheck(M3, "440px 공개 프로필"); await shot(M3, "m-pub-profile");

  // 문의하기 → 1:1 채팅
  await M3.click("#pub-ask"); await M3.waitForSelector("#chat-room");
  await M3.fill("#chat-text", "안녕하세요, 재활 PT 문의드려요"); await M3.click("#chat-send"); await M3.waitForSelector(".msg.me");
  const room = (await q1("select * from chat_rooms where member_uid=$1", [m3]))[0];
  ok(room && room.trainer_id === tid && (await count(`chat_messages where room_id='${room.id}'`)) === 1, "문의하기 → 강사와 채팅방 + 메시지 저장");
  ok((await q1("select title from notifications where user_id=$1 and kind='chat'", [tid]))[0]?.title === "새 문의", "강사에게 '새 문의' 알림");
  await M3.fill("#chat-text", "주 2회 가능해요"); await M3.click("#chat-send"); await wait(500);
  ok((await count(`notifications where user_id='${tid}' and kind='chat'`)) === 1, "안 읽은 채팅 알림은 한 번만");
  // 서버: 다른 사람은 이 방을 못 읽고 못 씀
  ok(((await asRole(muid, "select * from chat_messages where room_id=$1", [room.id])).rows || []).length === 0, "서버: 방에 없는 회원은 메시지를 못 읽음");
  ok(!!(await asRole(muid, "select public.send_chat($1, 'x')", [room.id])).error, "서버: 방에 없는 회원은 메시지를 못 보냄");
  ok(!!(await asRole(m3, "insert into chat_messages(room_id, sender, body) values ($1, $2, 'x')", [room.id, m3])).error, "서버: 메시지 직접 쓰기 막힘 (함수로만)");
  ok(!!(await asRole(m3, "select public.open_chat($1)", [(await q1("select id from profiles where display_name='숨은강사'"))[0].id])).error, "서버: 찾기에 안 보이는 강사에겐 문의 불가");
  await overflowCheck(M3, "440px 채팅방"); await shot(M3, "m-chat");

  // 강사: 회원 탭 › 문의 → 채팅 답장
  await refresh(T); await tab(T, "inbox"); await T.waitForSelector('#chat-list [data-chat="정회원"]');
  ok((await T.textContent('#chat-list [data-chat="정회원"]')).includes("주 2회") && !!(await T.$('#chat-list [data-chat="정회원"] .cbadge')), "강사 문의 화면: 채팅 목록 + 안 읽은 수");
  ok((await T.textContent("#consult-quota")).includes("무제한"), "프로 강사: 이번 주 상담 요청 무제한 표시");
  await T.click('#chat-list [data-chat="정회원"] .minfo'); await T.waitForSelector("#chat-room");
  await T.fill("#chat-text", "네, 화요일 저녁 어떠세요?"); await T.click("#chat-send"); await T.waitForSelector(".msg.me");
  await M3.waitForSelector('.msg:not(.me) >> text=화요일 저녁', { timeout: 9000 }); ok(true, "회원 채팅방에 강사 답장이 몇 초 안에 보임");
  // 강사: 채팅에서 회원 등록 + 초대 코드 → 회원이 눌러 연결
  await T.click("#chat-invite"); await T.click("#chat-invite-go"); await T.waitForSelector(".msg.me >> text=초대 코드");
  await M3.waitForSelector(".msg [data-code]", { timeout: 9000 }); await M3.click(".msg [data-code]"); await wait(1500);
  ok((await count(`members m join member_trainers t on t.member_id=m.id where m.user_id='${m3}' and t.trainer_id='${tid}'`)) === 1, "채팅의 초대 코드 → 회원이 눌러 강사와 연결");
  await refresh(T); await tab(T, "inbox"); await T.click('#chat-list [data-chat="정회원"] .minfo'); await T.waitForSelector("#chat-room");
  ok(!(await T.$("#chat-invite")), "연결된 회원 채팅엔 회원 등록 버튼 없음");
  await overflowCheck(T, "440px 강사 채팅방"); await shot(T, "t-chat");

  // 상담 요청서: 베이직 강사가 이번 주 5건을 이미 받았으면 빠짐
  for (let i = 0; i < 5; i++) { const c = (await q1("insert into consults(member_uid, sido, created_at) values ($1, '서울', now() - interval '8 days') returning id", [muid]))[0].id; await q1("insert into consult_targets(consult_id, trainer_id) values ($1, $2)", [c, bid]); }
  ok((({ used, limit }) => used === 5 && limit === 5)((await asRole(bid, "select public.consult_quota() q")).rows[0].q), "서버: 베이직 이번 주 받은 요청 5 / 5");
  await refresh(M3); await tab(M3, "trainers"); await M3.click('#trainers > .seg button:has-text("강사 찾기")'); await M3.waitForSelector("#consult-open");
  await M3.click("#consult-open"); await M3.waitForSelector("#consult");
  ok((await M3.inputValue("#c-sido")) === "서울" && (await M3.inputValue("#c-sgg")) === "강남구", "검색한 지역이 상담 요청서에 미리 채워짐 (다시 입력 안 함)");
  ok(/region_required/.test((await asRole(m3, "select public.send_consult('', '', '{}', '')")).error || ""), "서버: 지역 없이 상담 요청 불가");
  await M3.selectOption("#c-sido", "서울"); await M3.selectOption("#c-sgg", "강남구"); await M3.click('#c-svc [data-svc="diet"]'); await M3.fill("#c-memo", "3개월 5kg 감량, 평일 저녁");
  await overflowCheck(M3, "440px 상담 요청서"); await shot(M3, "m-consult");
  await M3.click("#c-send"); await M3.waitForSelector("#consult-msg");
  ok((await M3.textContent("#consult-msg")).includes("강사 1명에게"), "상담 요청 → 한도 남은 강사에게만 (베이직 5/5는 빠짐)");
  const cs = (await q1("select id from consults where member_uid=$1", [m3]))[0];
  ok((await q1("select trainer_id from consult_targets where consult_id=$1", [cs.id])).map((r) => r.trainer_id).join() === tid, "서버: 요청서는 코치K에게만 감");
  ok((await count(`notifications where user_id='${tid}' and kind='consult'`)) === 1, "강사에게 '새 상담 요청' 알림");
  ok(/consult_daily/.test((await asRole(m3, "select public.send_consult('서울', '', '{}', '')")).error || ""), "서버: 회원 상담 요청은 하루 한 번");
  ok(/member_only/.test((await asRole(tid, "select public.send_consult('서울', '', '{}', '')")).error || ""), "서버: 강사는 상담 요청을 못 보냄");
  // 지난주 받은 건 이번 주 한도에 안 셈 → 다음 요청은 베이직에게 감
  await q1("update consult_targets set created_at = now() - interval '8 days' where trainer_id=$1", [bid]);
  const r2 = (await asRoleCommit(muid, "select public.send_consult('서울', '송파구', array['diet'], '체중 감량') r")).rows[0].r;
  ok(r2.sent === 1 && (await count(`consult_targets where trainer_id='${bid}' and created_at > now() - interval '1 day'`)) === 1, "지난주 받은 건 빼고 셈 → 새 주에 베이직이 다시 받음");
  // 스탠다드 10건 한도
  for (let i = 0; i < 10; i++) { const c = (await q1("insert into consults(member_uid, sido, created_at) values ($1, '부산', now() - interval '8 days') returning id", [muid]))[0].id; await q1("insert into consult_targets(consult_id, trainer_id) values ($1, $2)", [c, sid]); }
  ok((({ used, limit }) => used === 10 && limit === 10)((await asRole(sid, "select public.consult_quota() q")).rows[0].q), "서버: 스탠다드 한도 10건");
  // 강사: 받은 요청 → 상담 시작
  await refresh(T); await tab(T, "inbox"); await T.waitForSelector('#consult-list [data-consult="정회원"]');
  ok((await T.textContent('#consult-list [data-consult="정회원"]')).includes("서울 강남구") && (await T.textContent('#consult-list [data-consult="정회원"]')).includes("5kg"), "강사 문의 화면: 받은 요청서 (지역·메모)");
  ok((await T.textContent("#consult-quota")).includes("이번 주 1"), "이번 주 받은 상담 요청 수");
  await overflowCheck(T, "440px 강사 문의"); await shot(T, "t-inbox");
  await T.click('#consult-list [data-consult="정회원"] [data-act="accept"]'); await T.waitForSelector("#chat-room");
  ok((await q1("select status from consult_targets where consult_id=$1", [cs.id]))[0].status === "accepted", "상담 시작 → 수락 저장, 채팅방으로");
  // 처음 이야기하는 회원이면 새 채팅방 + 요청 내용이 첫 메시지
  const bc = (await q1("select consult_id from consult_targets where trainer_id=$1 and created_at > now() - interval '1 day'", [bid]))[0].consult_id;
  const brid = (await asRoleCommit(bid, "select public.decide_consult($1, true) r", [bc])).rows[0].r;
  ok(brid && (await q1("select body from chat_messages where room_id=$1", [brid]))[0].body.includes("송파구"), "새 상담 채팅방: 요청 내용이 첫 메시지");
  ok((await q1("select title from notifications where user_id=$1 and kind='chat' order by id desc", [muid]))[0]?.title === "상담 시작", "회원에게 '상담 시작' 알림");
  ok(!!(await asRole(sid, "select public.decide_consult($1, true)", [bc])).error, "서버: 다른 강사의 요청서는 처리 못 함");
  await tab(M3, "trainers"); await M3.click('#trainers > .seg button:has-text("강사 찾기")'); await M3.waitForSelector("#my-consults");
  ok((await M3.textContent("#my-consults")).includes("보냄 1 · 답함 1"), "회원: 보낸 상담 요청 (보냄·답함 수)");
  for (const w of [320]) {
    await M3.setViewportSize({ width: w, height: 640 }); await T.setViewportSize({ width: w, height: 640 });
    await M3.click('#trainers > .seg button:has-text("강사 찾기")'); await M3.click("#f-go"); await wait(500); await overflowCheck(M3, `${w}px 강사 찾기`); await shot(M3, `m-find-${w}`);
    await M3.click('#find-list [data-trainer="코치K"] .minfo'); await overflowCheck(M3, `${w}px 공개 프로필`);
    await M3.click("#pub-ask"); await M3.waitForSelector("#chat-room"); await overflowCheck(M3, `${w}px 채팅방`); await shot(M3, `m-chat-${w}`);
    await M3.click('#trainers > .seg button:has-text("채팅")'); await M3.waitForSelector("#chat-list"); await overflowCheck(M3, `${w}px 채팅 목록`);
    await tab(T, "inbox"); await T.waitForSelector("#consult-list"); await overflowCheck(T, `${w}px 강사 문의`); await shot(T, `t-inbox-${w}`);
    await T.click('button[aria-label="계정과 저장 상태"]'); await T.waitForSelector("#tp-find"); await overflowCheck(T, `${w}px 강사 찾기 설정`); await T.click(".sheet >> text=닫기");
    await M3.setViewportSize({ width: 440, height: 956 }); await T.setViewportSize({ width: 440, height: 956 });
  }

  // ── 화면 검사: 440px(아이폰 17 Pro Max) · 320px, 강사·회원·마스터
  const views = [["T", T, ["home", "schedule", "assign", "member", "usage", "inbox", "workout", "nutrition", "stats"]], ["M", M, ["home", "schedule", "assign", "trainers", "workout", "nutrition", "stats", "member"]], ["MS", T2, ["admin", "schedule"]]];
  for (const w of [440, 320]) {
    for (const [tag, p, tabs] of views) {
      await p.setViewportSize({ width: w, height: w === 440 ? 956 : 640 });
      for (const k of tabs) {
        await tab(p, k);
        if (k === "schedule") for (const v of ["일간", "주간", "월간"]) { await p.click(`.calbar .seg >> text=${v}`); await wait(200); await overflowCheck(p, `${w}px ${tag} 일정 ${v}`); if (w === 320) await shot(p, `${tag}-${k}-${v}-320`); }
        else { await overflowCheck(p, `${w}px ${tag} ${k}`); if (w === 320) await shot(p, `${tag}-${k}-320`); }
      }
    }
    // 창들
    await tab(T, "schedule"); await T.click(".calbar .seg >> text=일간"); await T.click(".calbar >> text=오늘");
    for (let i = 0; i < 3; i++) await T.click('button[aria-label="다음"]');
    await T.click(`[data-sch]`); await T.waitForSelector("#sch-sheet"); await overflowCheck(T, `${w}px 일정 상세`); await shot(T, `t-sheet-${w}`); await T.click("#sch-sheet >> text=닫기");
    await T.click('#bulk-members [data-m="박회원"]'); await T.click('button[aria-label="다음 달"]'); await T.click(`#bulk-cal [data-date="${ym}-15"]`); await overflowCheck(T, `${w}px 일괄 잡기`); await shot(T, `t-bulk-${w}`); await T.click("text=‹ 일정으로");
    await tab(M, "assign"); await M.click('[data-as="하체 홈트"] .asrow'); await overflowCheck(M, `${w}px 과제 도장`); await shot(M, `m-stamp-${w}`); await M.click("#as-sheet >> text=닫기");
    await M.click('[data-as="아침 스트레칭 20분"] .asrow'); await overflowCheck(M, `${w}px 자율학습 도장`); await M.click("#as-sheet >> text=닫기");
    await M.click('#as-src >> text=자율학습'); await overflowCheck(M, `${w}px 회원 자율학습 목록`); await M.click('#as-src >> text=전체');
    await M.click("#as-self-new"); await M.waitForSelector("#as-form"); await overflowCheck(M, `${w}px 자율학습 만들기`); await M.click("#as-form .back");
    await tab(T, "assign"); await T.click('#as-src >> text=회원 자율학습'); await overflowCheck(T, `${w}px 강사 회원 자율학습`); await shot(T, `t-self-${w}`); await T.click('#as-src >> text=보낸 과제');
  }

  ok(errors.length === 0, "페이지 오류 없음" + (errors.length ? " → " + errors.slice(0, 5).join(" | ") : ""));
  console.log(`\n${passed}개 통과`);
  await browser.close(); await pool.end();
})().catch(async (e) => { console.error(e); for (const [t, p] of PAGES) { try { await p.screenshot({ path: `${SHOTS}/FAIL-${t}.png` }); console.error("--", t, (await p.innerText("main")).slice(0, 900)); } catch (x) {} } console.error("errors:", errors.slice(0, 8)); process.exit(1); });
