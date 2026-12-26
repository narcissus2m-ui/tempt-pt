// 센터·관리자 e2e: 옛 서버를 올린 뒤(upgrade.sql) 센터 관리자 · 센터 강사 · 다른 센터 강사 · 여러 센터 회원 · 마스터 · 새 가입
// 실행: PGPASSWORD=pg python3 tests/server.py && TZ=Asia/Seoul node tests/e2e-center.js [스크린샷 폴더]   (server.py가 만든 DB를 그대로 씀)
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
process.env.E2E_DB = process.env.E2E_DB || "tempt_test";
const { users, handle, pool, ANON } = require("./fake");
const ROOT = path.resolve(__dirname, "..");
const FILE = "file://" + ROOT + "/index.html";
const SHOTS = process.argv[2] || "/tmp/centershots";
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


const ID = Object.fromEntries(["master", "adminA", "trA", "trA2", "trB", "mem", "solo", "indie", "adminB"].map((k, i) => [k, `00000000-0000-0000-0000-00000000000${i + 1}`]));
async function login(browser, k) {
  if (!users.has(k + "@x")) { const r = (await q1("select id, raw_user_meta_data m from auth.users where id=$1", [ID[k]]))[0]; users.set(k + "@x.kr", { id: r.id, password: "secret12", meta: r.m }); }
  const p = await open(browser, k);
  await p.fill("#a-email", k + "@x.kr"); await p.fill("#a-pw", "secret12"); await p.click("button[type=submit]"); await p.waitForSelector("nav.nav, #trainer-lock"); await wait(400);
  return p;
}
async function signup(browser, tag, role, name, code) {
  const p = await open(browser, tag);
  await p.click(".authwrap .seg >> text=가입"); await p.click(`.authwrap .seg button:has-text("${role}")`);
  await p.fill("#a-name", name); await p.fill("#a-email", tag + "@x.kr"); await p.fill("#a-pw", "secret12"); if (code) await p.fill("#a-code", code);
  await p.click("button[type=submit]"); return p;
}
const names = (p) => p.$$eval(".mlist .mlrow", (L) => L.map((x) => x.dataset.member).sort().join());
const navs = (p) => p.$$eval("nav button span", (s) => s.map((x) => x.textContent).join());
const both = async (p, tag) => { await overflowCheck(p, "440px " + tag); await shot(p, tag.replace(/[ ·]/g, "-")); await p.setViewportSize({ width: 320, height: 640 }); await wait(200); await overflowCheck(p, "320px " + tag); await shot(p, tag.replace(/[ ·]/g, "-") + "-320"); await p.setViewportSize({ width: 440, height: 956 }); await wait(150); };
const calTo = async (p, date) => { await tab(p, "workout"); await p.waitForSelector(".cal"); for (let i = 0; i < 24 && !(await p.$(`[data-date="${date}"]`)); i++) { await p.click('button[aria-label="이전 달"]'); await wait(60); } await p.click(`[data-date="${date}"]`); await wait(150); };

(async () => {
  const browser = await chromium.launch();
  // ── 센터 관리자
  const A = await login(browser, "adminA");
  ok(await navs(A) === "홈,일정,회원,운동,영양,분석,관리", "관리자: 강사 탭 + 관리, 잠금 없음");
  await tab(A, "member"); ok(await names(A) === "A2담당,배정없음,회원", "관리자: 센터 회원 전부"); await both(A, "관리자 회원");
  await tab(A, "admin"); await A.waitForSelector("#adm-center"); ok((await A.textContent("#adm-center")).includes("센터A") && !(await A.$("#adm-top")), "관리 탭: 자기 센터만 (마스터 메뉴 없음)");
  ok((await A.$$eval("[data-staff]", (L) => L.map((x) => x.dataset.staff).sort().join())) === "adminA,trA,trA2", "강사 관리: 센터 직원"); await both(A, "관리 강사");
  await A.click('[data-staff="trA"] .mrow'); await A.waitForSelector("#st-phone"); ok(!(await A.$('#st-role option[value="admin"]')), "관리자는 강사를 관리자로 못 올림");
  await A.fill("#st-memo", "저녁 근무"); await A.click("#st-save"); await A.waitForSelector("#st-msg"); ok((await q1("select memo from staff_notes where trainer_id=$1", [ID.trA]))[0].memo === "저녁 근무", "강사 메모 저장"); await both(A, "관리 강사 정보");
  await A.click('#adm-view >> text=회원 배정'); await A.waitForSelector('[data-member="배정없음"]');
  await A.selectOption('.assign[data-member="배정없음"] select', { label: "trA" }); await A.waitForSelector('.assign[data-member="배정없음"] .chip.t');
  ok((await q1("select center_id is not null c from member_trainers where member_id='m2'"))[0].c, "회원 배정 저장 (센터 배정)"); await both(A, "관리 회원 배정");
  await A.click('#adm-view >> text=가입 코드'); await A.waitForSelector("#trainer-code"); ok(await A.textContent("#trainer-code") === "CODEAAAAAA", "가입 코드 보임"); await both(A, "관리 가입 코드");
  await tab(A, "member"); await A.click('button[aria-label="회원 추가"]'); await A.fill("#new-name", "새회원"); await A.click(".addbar >> text=추가"); await A.waitForSelector("#invite-code"); await wait(900);
  const nm = (await q1("select m.id, m.invite_code, (select count(*) from center_members c where c.member_id=m.id) c, (select count(*) from member_trainers t where t.member_id=m.id) t from members m where name='새회원'"))[0];
  ok(+nm.c === 1 && +nm.t === 0, "관리자가 등록: 센터 회원, 담당은 비어 있음"); await both(A, "관리자 회원 정보");
  await A.click("#pkg-new"); await A.click("#pkg-save"); await wait(900); ok((await q1("select trainer_id from packages where member_id=$1", [nm.id]))[0].trainer_id === ID.adminA, "관리자도 직접 수업 개설 (구독 없이)");
  await tab(A, "usage"); ok(!!(await A.$('#usage-list [data-member="새회원"]')) && !(await A.$('#usage-list [data-member="A2담당"]')), "소진률: 내가 수업을 개설한 회원만");
  // ── 센터 강사
  const T = await login(browser, "trA");
  ok(await navs(T) === "홈,일정,회원,운동,영양,분석", "센터 강사: 관리 탭 없음, 구독 없이 열림");
  await tab(T, "member"); ok(await names(T) === "배정없음,회원", "센터 강사: 배정받은 회원만");
  await T.click('button[aria-label="계정과 저장 상태"]'); ok((await T.textContent("#tplan-state")) === "센터 소속" && (await T.textContent(".sheet")).includes("센터A") && !(await T.$("#join-code")), "계정: 센터 소속 표시, 구독 권유 없음"); await shot(T, "trainer-account"); await T.click(".sheet >> text=닫기");
  await T.click('.mlrow[data-member="회원"] [data-act="edit"]'); await T.waitForSelector("#m-away"); ok((await T.textContent("#m-leave")) === "내 담당에서 빼기", "강사 연결 카드: 담당에서 빼기 · 다른 센터 안내");
  await calTo(T, "2026-11-01"); ok((await T.textContent('[data-session="s_priv"]')).includes("3일이 지난"), "강사: 3일 지난 기록은 보기만"); ok((await T.textContent('[data-session="s_priv"]')).includes("벤치프레스"), "옮긴 뒤에도 지난 기록의 운동 이름");
  await calTo(T, "2026-11-04"); ok((await T.textContent(".main")).includes("비공개 기록"), "강사: 회원이 비공개로 둔 기록은 날짜만"); await both(T, "비공개 기록");
  const B = await login(browser, "trB");
  await calTo(B, "2026-11-01"); ok(!(await B.$('[data-session="s_priv"]')) && (await B.textContent(".main")).includes("비공개 기록 · 센터A"), "다른 센터 강사: 비공개 기록은 센터 이름과 날짜만");
  await calTo(B, "2026-11-02"); ok((await B.textContent('[data-session="s_pub"]')).includes("다른 센터에서 쓴") && (await B.textContent('[data-session="s_pub"]')).includes("A센터 운동"), "다른 센터 강사: 공개 기록은 보기만, 운동 이름 보임");
  // ── 회원
  const M = await login(browser, "mem");
  await tab(M, "trainers"); await M.click("#sub-member >> text=내 강사"); await M.waitForSelector("#my-centers"); ok((await M.$$eval("#my-centers > li", (L) => L.map((x) => x.dataset.center).join())) === "센터A,센터B", "회원: 내 센터 목록"); await both(M, "회원 내 센터");
  await calTo(M, "2026-11-02"); await M.click('[data-session="s_pub"] .pubtog'); await wait(500); ok(!(await q1("select is_public from sessions where id='s_pub'"))[0].is_public && (await M.textContent('[data-session="s_pub"] .pubtog')) === "비공개", "회원: 기록 비공개로 바꾸기"); await both(M, "회원 공개 버튼");
  await refresh(B); await calTo(B, "2026-11-02"); ok(!(await B.$('[data-session="s_pub"]')), "다른 센터 강사에게 바로 가려짐");
  await refresh(T); await calTo(T, "2026-11-02"); ok(!!(await T.$('[data-session="s_pub"] [data-edit-session]')), "기록을 쓴 센터 강사에게는 그대로 보이고 고칠 수 있음");
  await tab(M, "member"); await M.click("#sub-member > .seg >> text=내 정보"); await M.waitForSelector('[data-meas="b1"]'); ok((await M.textContent('[data-meas="b1"] .pubtog')) === "비공개" && !!(await M.$("#m-memo-ro")), "회원: 인바디 공개 버튼, 강사 메모는 보기만");
  await tab(M, "trainers"); await M.click('#my-centers [data-center="센터B"] >> text=연결 해제'); await M.click('#my-centers [data-center="센터B"] >> text="해제"'); await wait(900);
  ok((await q1("select count(*) from center_members where member_id='m1'"))[0].count === "1" && !(await M.$('#my-centers [data-center="센터B"]')), "회원: 센터 연결 해제"); await refresh(B); await tab(B, "member"); ok(!(await B.$('.mlrow[data-member="회원"]')), "해제한 센터 강사에게서 사라짐");
  // ── 혼자 쓰던 회원이 센터 코드로 연결
  const S = await login(browser, "solo"); await tab(S, "trainers"); await S.click("#sub-member >> text=내 강사"); await S.fill("#claim-code", nm.invite_code); await S.click("#claim-go"); await S.waitForSelector("#my-centers");
  ok((await q1("select member_id from packages where trainer_id=$1", [ID.adminA]))[0].member_id === "solo", "초대 코드 연결: 관리자가 만든 수업까지 내 기록으로 합쳐짐");
  // ── 마스터
  const MS = await login(browser, "master"); await MS.click("#act-chip"); await MS.waitForSelector("#master-menu"); await both(MS, "마스터 센터 고르기"); await MS.click('#master-menu [data-center="센터A"]'); await wait(900);
  ok((await MS.textContent("#act-chip")).includes("센터A"), "마스터: 센터 고르기"); await tab(MS, "member"); ok(await names(MS) === "A2담당,배정없음,혼자,회원", "마스터: 고른 센터 회원");
  await both(MS, "마스터 회원"); await tab(MS, "admin"); await MS.click("#adm-top >> text=모든 센터"); await MS.waitForSelector("#adm-centers"); await both(MS, "마스터 모든 센터");
  await MS.click("#inv-issue"); await MS.waitForSelector("#inv-list li:not(.used)"); const code = await MS.$eval("#inv-list li:not(.used)", (x) => x.dataset.code);
  await MS.click("#adm-top >> text=계정·구독"); await MS.waitForSelector("#ms-trainers"); ok((await MS.textContent('#ms-trainers [data-user="trA"]')).includes("구독 없이") && !(await MS.$('#ms-trainers [data-user="trA"] select')), "마스터: 센터 강사는 구독 단추 없음"); await both(MS, "마스터 계정 구독");
  await calTo(MS, "2026-11-04"); ok(!(await MS.textContent(".main")).includes("비공개 기록 ·"), "마스터: 비공개 기록도 모두 보임");
  // ── 새 관리자
  const N = await signup(browser, "newadmin", "관리자", "김원장"); await N.waitForSelector("#act-code"); ok(!(await N.$("nav.nav")), "관리자 가입: 코드 넣기 전에는 활성화 화면만"); await both(N, "관리자 활성화");
  await N.fill("#act-code", "NOPE"); await N.fill("#act-center", "새센터"); await N.click("#act-go"); await N.waitForSelector("#act-err"); await N.fill("#act-code", code); await N.click("#act-go"); await N.waitForSelector("nav.nav");
  ok(await navs(N) === "홈,일정,회원,운동,영양,분석,관리", "코드로 센터 열림"); await tab(N, "admin"); ok((await N.textContent("#adm-center")).includes("새센터"), "새 센터 관리");
  // ── 새 강사: 틀린 코드 / 센터 코드 / 개인 강사 → 나중에 센터로
  const W = await signup(browser, "wrong", "강사", "틀림", "XXXX"); await W.waitForSelector("#a-msg"); ok((await W.textContent("#a-msg")).includes("코드가 맞지") && !(await q1("select 1 from profiles where display_name='틀림'")).length, "틀린 강사 코드는 가입 안 됨"); await both(W, "강사 가입");
  const C = await signup(browser, "newtr", "강사", "새강사", "codebbbbbb"); await C.waitForSelector("nav.nav"); ok(!(await C.$("#trainer-lock")), "센터 코드로 가입한 강사: 바로 열림");
  const I = await signup(browser, "solotr", "강사", "개인강사"); await I.waitForSelector("#trainer-lock"); ok(!!(await I.$("#join-code")), "개인 강사: 구독 잠금 + 센터 코드 칸"); await both(I, "개인 강사 잠금");
  await I.fill("#join-code", "codebbbbbb"); await I.click("#join-go"); await I.waitForSelector("nav.nav"); ok(true, "개인 강사가 센터 코드로 들어가면 바로 열림");
  ok(errors.length === 0, "페이지 오류 없음 " + errors.join(" | "));
  console.log(`\n${passed}개 통과`); await browser.close(); await pool.end();
})().catch(async (e) => { console.error(e); for (const [t, p] of PAGES) { try { console.log("--", t, (await p.innerText(".app")).slice(0, 300).replace(/\n+/g, " / ")); } catch (x) {} } console.log("errors:", errors); process.exit(1); });
