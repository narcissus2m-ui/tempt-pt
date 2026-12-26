// TEMPT PT 간편 로그인 e2e: 버튼·첫 로그인·역할 한 번만·계정 연결/해제·취소·스토어 앱 복귀·아이폰 애플·계정 삭제·서버 함수
// 실행: TZ=Asia/Seoul node tests/e2e-social.js [스크린샷 폴더]   (로컬 Postgres 16 + test-supabase-shim.sql + schema.sql 먼저)
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { handle, pool, ANON, social } = require("./fake");
const ROOT = path.resolve(__dirname, ".."), SHOTS = process.argv[2] || "/tmp/socialshots", NM = ROOT + "/node_modules/";
fs.mkdirSync(SHOTS, { recursive: true });
const PAGE = "https://app.test/tempt-pt/", HTML = fs.readFileSync(ROOT + "/index.html");
const LIBS = { "react.production.min.js": NM + "react/umd/react.production.min.js", "react-dom.production.min.js": NM + "react-dom/umd/react-dom.production.min.js", "supabase.js": NM + "@supabase/supabase-js/dist/umd/supabase.js" };
const ALL = ["kakao", "naver", "google", "apple"];
let passed = 0; const errors = [];
const ok = (c, m) => { if (!c) throw new Error("FAIL: " + m); passed++; console.log("✓", m); };
const q1 = async (sql, a) => (await pool.query(sql, a)).rows;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 스토어 앱 흉내: 브라우저 창은 주소만 기록하고, 테스트가 appUrlOpen으로 돌려보냄
const NATIVE = (plat) => {
  window.__n = { opened: [], closed: 0, url: null, apple: null };
  const P = {
    Browser: { open: async (o) => { window.__n.opened.push(o.url); }, close: async () => { window.__n.closed++; }, addListener: async () => ({ remove() {} }) },
    App: { addListener: async (ev, fn) => { if (ev === "appUrlOpen") window.__n.url = fn; return { remove() {} }; }, exitApp() {} },
    AppleSignIn: { authorize: async () => { if (!window.__n.apple) { const e = new Error("x"); e.code = "canceled"; throw e; } return window.__n.apple; } },
    FirebaseMessaging: { checkPermissions: async () => { window.__n.push = 1; return { receive: "denied" }; } },
  };
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => plat, registerPlugin: (n) => P[n] || {} };
};
async function open(browser, { list = ALL, native, width = 440 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 956 }, isMobile: true, hasTouch: true, timezoneId: "Asia/Seoul", locale: "ko-KR" });
  await ctx.route("**/*", async (route) => {
    const req = route.request(), url = req.url();
    if (url.startsWith("https://app.test/")) return route.fulfill({ status: 200, contentType: "text/html", body: HTML });
    if (url.startsWith("https://test.supabase.co/")) {
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
      const buf = req.postDataBuffer(); const [status, body] = await handle(req.method(), url, req.headers(), buf ? buf.toString("utf8") : null, buf);
      if (status === 302) return route.fulfill({ status: 200, contentType: "text/html", body: `<script>location.replace(${JSON.stringify(body.location)})</script>` });
      return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: body == null ? "" : JSON.stringify(body) });
    }
    const name = url.split("/").pop();
    return LIBS[name] ? route.fulfill({ status: 200, contentType: "application/javascript", body: fs.readFileSync(LIBS[name]) }) : route.fulfill({ status: 200, body: "" });
  });
  if (native) await ctx.addInitScript(NATIVE, native);
  await ctx.addInitScript(([k, l]) => { localStorage.setItem("crackgym.guide.v1.server", JSON.stringify({ url: "https://test.supabase.co", key: k, ...(l ? { social: l } : {}) })); localStorage.setItem("crackgym.guide.v1.tour", "*"); }, [ANON, list]);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await p.goto(PAGE); await p.waitForSelector("text=로그인 없이 이 기기에서만 쓰기");
  return p;
}
const fits = async (p, tag) => {
  const bad = await p.evaluate(() => {
    const out = []; if (document.documentElement.scrollWidth > innerWidth + 1) out.push("page");
    document.querySelectorAll(".btn, .sbtn, .pill, h3, .loginlist li, .seg button").forEach((el) => {
      const r = el.getBoundingClientRect(); if (!r.width) return;
      if (el.scrollWidth > el.clientWidth + 1 || r.right > innerWidth + 1) out.push("x " + el.textContent.trim().slice(0, 24));
      if (/btn/.test(el.className) && el.querySelectorAll("br").length === 0 && r.height > 60) out.push("wrap " + el.textContent.trim().slice(0, 24));
    });
    return out;
  });
  ok(!bad.length, tag + ": 넘침·줄바꿈 없음" + (bad.length ? " → " + bad.join(" | ") : ""));
};
const emailSignup = async (p, role, name, email) => {
  await p.click(".authwrap .seg >> text=가입"); await p.click(`.authwrap .form .seg button:has-text("${role}")`);
  await p.fill("#a-name", name); await p.fill("#a-email", email); await p.fill("#a-pw", "secret12"); await p.click("button[type=submit]");
  await p.waitForSelector("nav.nav, #trainer-lock");
};
const finish = async (p, role, name) => { await p.click(`#finish .seg button:has-text("${role}")`); if (name != null) await p.fill("#fin-name", name); await p.click("#fin-go"); await p.waitForSelector("nav.nav, #trainer-lock"); };
const acct = async (p) => { await p.click('button[aria-label="계정과 저장 상태"]'); await p.waitForSelector(".sheet"); };
const row = (k) => `#acct-logins [data-login="${k}"]`;
const prof = async (name) => (await q1("select * from profiles where display_name=$1", [name]))[0];

async function servers() {
  const { naverUserinfo } = await import(ROOT + "/supabase/functions/naver-userinfo/core.js");
  const nv = (data, okk = true) => async () => ({ ok: okk, json: async () => data });
  let r = await naverUserinfo("Bearer t", nv({ resultcode: "00", response: { id: "n1", name: "김네이버", email: "victim@test.kr" } }));
  ok(r.status === 200 && r.body.sub === "n1" && r.body.name === "김네이버" && !("email" in r.body), "네이버 함수: 응답 모양을 바꾸고 이메일은 넘기지 않음");
  ok((await naverUserinfo("Bearer t", nv({ resultcode: "024", message: "x" }, false))).status === 401 && (await naverUserinfo("", nv({}))).status === 401, "네이버 함수: 잘못된 토큰 거절");
  const { handleApple, appleSecret } = await import(ROOT + "/supabase/functions/apple/core.js");
  const kp = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const cfg = { teamId: "TEAM", keyId: "KEY", privateKey: kp.privateKey.export({ type: "pkcs8", format: "pem" }), serviceId: "web.id", appId: "app.id" };
  const jwt = (await appleSecret({ ...cfg, clientId: "web.id" })).split(".");
  ok(crypto.verify("sha256", Buffer.from(jwt[0] + "." + jwt[1]), { key: kp.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(jwt[2], "base64url")), "애플 비밀 값: ES256 서명이 맞음");
  const rows = new Map(), sent = [];
  const store = { save: async (u, c, t) => rows.set(u + c, { client: c, refresh_token: t }), list: async (u) => [...rows].filter(([k]) => k.startsWith(u)).map(([, v]) => v), remove: async (u, c) => rows.delete(u + c) };
  let down = false;
  const fetchFn = async (url, o) => { sent.push([url, Object.fromEntries(o.body)]); return { ok: !down, json: async () => ({ refresh_token: "rt-app" }) }; };
  ok((await handleApple({ body: { action: "revoke" }, uid: null, cfg, store, fetchFn })).status === 401, "애플 함수: 로그인 안 한 사람 거절");
  await handleApple({ body: { action: "save", code: "one" }, uid: "u1", cfg, store, fetchFn }); await handleApple({ body: { action: "save", refresh_token: "rt-web" }, uid: "u1", cfg, store, fetchFn });
  down = true; r = await handleApple({ body: { action: "revoke" }, uid: "u1", cfg, store, fetchFn });
  ok(r.body.failed === 2 && rows.size === 2, "애플 함수: 해제에 실패하면 값을 남겨 둠");
  down = false; sent.length = 0; r = await handleApple({ body: { action: "revoke" }, uid: "u1", cfg, store, fetchFn });
  ok(r.body.revoked === 2 && !rows.size && sent.map((x) => x[1].client_id).sort().join() === "app.id,web.id" && sent.every((x) => /\/auth\/revoke$/.test(x[0])), "애플 함수: 앱·웹 연결을 각각 맞는 ID로 해제");
}

(async () => {
  await pool.query("select set_config('app.admin','1',false)");
  await pool.query("truncate public.profiles cascade"); await pool.query("delete from auth.users");
  await pool.query(fs.readFileSync(ROOT + "/supabase/schema.sql", "utf8")); ok(true, "schema.sql 다시 실행해도 오류 없음");
  await servers();
  const browser = await chromium.launch();

  const back = async (p) => { const [, b] = await handle("GET", await p.evaluate(() => window.__n.opened.at(-1)), {}, null); await p.evaluate((u) => window.__n.url({ url: u }), b.location); return b.location; };
  // ── 1. 꺼져 있으면 예전 그대로
  const off = await open(browser, { list: null });
  ok(!(await off.$("#a-social")), "SOCIAL_LOGINS가 비어 있으면 간편 로그인 버튼 없음");
  await emailSignup(off, "회원", "이메일회원", "old@test.kr"); await acct(off);
  ok(!(await off.$("#acct-logins")) && (await prof("이메일회원")).setup_done, "꺼져 있으면 로그인 방법 카드 없음, 이메일 가입은 첫 화면 건너뜀");
  await off.context().close();

  // ── 2. 카카오로 처음 → 회원
  const K = await open(browser, { width: 320 });
  ok((await K.$$eval("#a-social .sbtn", (b) => b.map((x) => x.textContent))).join() === "카카오로 계속하기,네이버로 계속하기,Google로 계속하기", "웹: 버튼 세 개, 애플 없음");
  await fits(K, "320px 로그인"); await K.screenshot({ path: SHOTS + "/login-320.png" });
  social.next = null; await K.click('[data-social="kakao"]'); await K.waitForSelector("#a-msg");
  ok((await K.textContent("#a-msg")).includes("취소") && K.url() === PAGE, "취소하면 로그인 화면에 안내, 주소는 깨끗함");
  social.next = { sub: "k1", email: "k@test.kr", name: "카카오회원" };
  await K.click('[data-social="kakao"]'); await K.waitForSelector("#finish");
  ok(social.authorize.at(-1).challenge && social.authorize.at(-1).back === PAGE && !K.url().includes("code="), "PKCE로 로그인하고 주소에 코드가 남지 않음");
  ok((await K.inputValue("#fin-name")) === "카카오회원" && !(await prof("카카오회원")).setup_done, "첫 로그인: 이름이 채워지고 역할은 아직 안 정함");
  await K.click("#fin-go"); ok((await K.textContent("#fin-msg")).includes("골라"), "역할을 안 고르면 진행 안 됨");
  await fits(K, "320px 첫 로그인"); await K.screenshot({ path: SHOTS + "/finish-320.png" });
  await K.reload(); await K.waitForSelector("#finish"); ok(true, "새로고침해도 첫 로그인 화면이 이어짐");
  await finish(K, "회원"); await K.waitForSelector("#claim-code");
  let me = await prof("카카오회원"); ok(me.role === "member" && me.setup_done, "회원으로 시작 → 초대 코드 화면");
  const rpcAs = async (id, sql, a) => { const c = await pool.connect(); try { await c.query("begin"); await c.query("set local role authenticated"); await c.query("select set_config('request.jwt.claim.sub',$1,true)", [id]); await c.query("select set_config('app.admin','',true)"); await c.query(sql, a); await c.query("commit"); return ""; } catch (e) { await c.query("rollback"); return e.message; } finally { c.release(); } };
  ok(/already_setup/.test(await rpcAs(me.id, "select public.finish_signup('trainer','x')")), "서버: 역할은 두 번 못 정함");
  await rpcAs(me.id, "update public.profiles set setup_done=false, role='trainer' where id=$1", [me.id]); me = await prof("카카오회원");
  ok(me.setup_done && me.role === "member", "서버: 직접 고쳐서 다시 고르기도 막힘");
  ok(/permission denied/.test(await rpcAs(me.id, "select * from public.apple_tokens")), "서버: 애플 값은 앱에서 못 읽음");
  // 다시 로그인하면 바로 들어감
  await acct(K); await K.waitForSelector(row("kakao")); ok((await K.textContent(row("kakao"))).includes("사용 중") && !(await K.$(row("kakao") + " button")), "하나뿐인 로그인은 해제 버튼 없음");
  await fits(K, "320px 로그인 방법"); await K.click("#acct-logout"); await K.waitForSelector("#a-social");
  await K.click('[data-social="kakao"]'); await K.waitForSelector("nav.nav"); ok(!(await K.$("#finish")), "두 번째부터는 바로 로그인");

  // 비밀번호 만들기 → 아이폰 앱에서 이메일로 로그인
  const setPw = async (p, a, b, mail) => { if (mail != null) await p.fill("#pw-email", mail); await p.fill("#pw-new", a); await p.fill("#pw-again", b); await p.click("#pw-save"); };
  const iosIn = async (email, pw) => { const p = await open(browser, { native: "ios", width: 320 }); await p.fill("#a-email", email); await p.fill("#a-pw", pw); await p.click("button[type=submit]"); await p.waitForSelector("nav.nav, #trainer-lock, #a-msg"); return p; };
  await acct(K); await K.click("#pw-open"); await setPw(K, "abc", "abc"); ok((await K.textContent("#pw-msg")).includes("6자"), "비밀번호 만들기: 짧으면 안내");
  await setPw(K, "secret77", "secret78"); ok((await K.textContent("#pw-msg")).includes("서로 달라요"), "비밀번호 만들기: 두 번 입력이 다르면 안내");
  await fits(K, "320px 비밀번호 만들기"); await K.screenshot({ path: SHOTS + "/pw-320.png" });
  await setPw(K, "secret77", "secret77"); await K.waitForSelector("#acct-login-msg");
  ok((await K.textContent(row("email"))).includes("k@test.kr") && (await K.textContent("#pw-open")) === "비밀번호 바꾸기", "카카오 회원: 비밀번호를 만들면 이메일 로그인이 켜짐"); await fits(K, "320px 비밀번호 만든 뒤");
  let P = await iosIn("k@test.kr", "wrong77"); ok((await P.textContent("#a-msg")).includes("맞지 않습니다"), "아이폰: 비밀번호가 틀리면 거절"); await P.context().close();
  P = await iosIn("k@test.kr", "secret77"); await acct(P); ok((await P.textContent(".sheet")).includes("카카오회원") && !(await P.$("#finish")), "아이폰: 카카오로 가입한 회원이 이메일로 같은 계정에 로그인"); await P.context().close(); await K.context().close();

  // ── 3. 네이버(이메일 없음) → 강사
  const N = await open(browser); social.next = { sub: "n1", name: "" };
  await N.screenshot({ path: SHOTS + "/login-440.png" });
  await N.click('[data-social="naver"]'); await N.waitForSelector("#finish");
  ok(social.authorize.at(-1).provider === "custom:naver", "네이버는 직접 추가한 로그인(custom:naver)");
  await N.click("#fin-go"); await N.screenshot({ path: SHOTS + "/finish-440.png" });
  await finish(N, "강사", "네이버강사"); ok((await prof("네이버강사")).role === "trainer" && !!(await N.$("#trainer-lock, .lockwrap")), "강사로 시작 → 구독 전 잠금 화면 그대로");
  await acct(N); ok((await N.textContent(".sheet")).includes("네이버 로그인 ·"), "이메일이 없으면 '네이버 로그인'으로 표시");
  await N.click("#pw-open"); await setPw(N, "secret88", "secret88", "k@test.kr"); await N.waitForSelector("#pw-msg"); ok((await N.textContent("#pw-msg")).includes("다른 TEMPT PT 계정"), "네이버: 이미 쓰는 이메일은 거절");
  await N.screenshot({ path: SHOTS + "/pw-naver-440.png" });
  await setPw(N, "secret88", "secret88", "nv@test.kr"); await N.waitForSelector("#acct-login-msg"); ok((await N.textContent(row("email"))).includes("메일 인증 기다리는 중") && (await N.textContent("#acct-login-msg")).includes("nv@test.kr"), "네이버: 메일 링크를 누르기 전에는 기다리는 중");
  P = await iosIn("nv@test.kr", "secret88"); ok(!!(await P.$("#a-msg")), "네이버: 메일 인증 전에는 이메일로 로그인 안 됨"); await P.context().close();
  social.confirm("nv@test.kr"); await N.reload(); await N.waitForSelector("#trainer-lock"); await acct(N); await N.waitForSelector(row("email")); ok((await N.textContent("#pw-open")) === "비밀번호 바꾸기", "네이버: 메일 인증 뒤 이메일 로그인 켜짐");
  P = await iosIn("nv@test.kr", "secret88"); ok(!!(await P.$("#trainer-lock")), "아이폰: 네이버로 가입한 강사가 이메일로 로그인"); await P.context().close(); await N.context().close();

  // ── 4. 기존 이메일 회원: 같은 이메일 구글은 같은 계정, 다른 로그인은 연결
  const E = await open(browser); await E.fill("#a-email", "old@test.kr"); await E.fill("#a-pw", "secret12");
  const n0 = +(await q1("select count(*) c from profiles"))[0].c;
  social.next = { sub: "g1", email: "old@test.kr", name: "구글이름" }; await E.click('[data-social="google"]'); await E.waitForSelector("nav.nav");
  ok(+(await q1("select count(*) c from profiles"))[0].c === n0 && !(await E.$("#finish")), "같은 이메일의 구글 로그인은 기존 계정으로");
  await acct(E); await E.waitForSelector(row("naver") + " button");
  social.next = { sub: "n2", name: "네이버둘" }; await E.click(row("naver") + " button"); await E.waitForSelector("#acct-login-msg");
  await E.waitForSelector(row("naver") + ' >> text=연결 해제');
  ok((await E.textContent("#acct-login-msg")).includes("네이버 로그인을 연결했어요"), "로그인 연결 → 계정 창이 다시 열리고 결과 안내");
  social.next = { sub: "k1", email: "k@test.kr" }; await E.click(row("kakao") + " button"); await E.waitForSelector("#acct-login-msg.errtxt");
  ok((await E.textContent("#acct-login-msg")).includes("이미 다른 TEMPT PT 계정"), "다른 계정이 쓰는 로그인은 연결 안 되고 이유 안내");
  await E.screenshot({ path: SHOTS + "/methods-440.png" }); await fits(E, "440px 로그인 방법");
  await E.click(row("naver") + ' >> text=연결 해제'); await E.click(row("naver") + ' >> text=해제하기'); await E.waitForSelector(row("naver") + ' >> text=/^연결$/');
  ok(true, "연결 해제");
  ok(!(await E.$(row("apple"))), "웹: 로그인 방법에 애플 연결 없음");
  // 아이폰에서 애플을 연결한 계정은 웹에서도 보고 해제할 수 있음 → 애플 쪽도 해제
  const E2 = await open(browser, { native: "ios" }); await E2.fill("#a-email", "old@test.kr"); await E2.fill("#a-pw", "secret12"); await E2.click("button[type=submit]"); await E2.waitForSelector("nav.nav"); await acct(E2);
  social.next = { sub: "a1" }; await E2.click(row("apple") + " button"); await E2.waitForFunction(() => window.__n.opened.length);
  await back(E2); await E2.waitForSelector(row("apple") + ' >> text=연결 해제'); await wait(200);
  ok(social.calls.some((c) => c.action === "save" && c.refresh_token === "apple-web-refresh"), "아이폰: 애플 연결, 해제에 쓸 값을 서버에 맡김"); await E2.context().close();
  await E.reload(); await E.waitForSelector("nav.nav"); await acct(E);
  await E.waitForSelector(row("apple") + ' >> text=연결 해제'); await E.click(row("apple") + ' >> text=연결 해제'); await E.click(row("apple") + ' >> text=해제하기'); await E.waitForSelector(row("apple"), { state: "detached" });
  ok(social.calls.at(-1).action === "revoke", "애플 연결 해제 → 애플 쪽 연결도 해제, 웹 목록에서 사라짐"); await E.context().close();

  // ── 5. 이메일 계정이 있는데 새로 만들어진 경우
  const D = await open(browser); social.next = { sub: "n9", name: "실수계정" }; await D.click('[data-social="naver"]'); await D.waitForSelector("#finish");
  await D.click("#fin-old"); await D.click("#fin-old-ok"); await D.waitForSelector("#a-msg");
  ok(!(await prof("실수계정")) && (await D.textContent("#a-msg")).includes("이메일로 로그인한 뒤"), "쓰던 계정에 연결하기 → 빈 계정을 지우고 이메일 로그인 안내"); await D.context().close();

  // ── 6. 안드로이드 앱: 브라우저 창 → 앱으로 복귀
  const A = await open(browser, { native: "android" }); social.next = { sub: "g7", email: "g7@test.kr", name: "안드회원" };
  ok(!(await A.$('[data-social="apple"]')), "안드로이드 앱: 애플 버튼 없음");
  await A.click('[data-social="google"]'); await A.waitForFunction(() => window.__n.opened.length);
  await A.evaluate(() => window.__n.url({ url: "com.temptpt.app://other?code=zz" }));
  ok(/^com\.temptpt\.app:\/\/login\?code=/.test(await back(A)), "앱: com.temptpt.app://login 으로 돌아옴");
  await A.waitForSelector("#finish"); ok((await A.evaluate(() => window.__n.closed)) === 1 && !(await A.evaluate(() => window.__n.push)), "앱: 브라우저 창을 닫고, 가입을 마치기 전에는 푸시 허락을 묻지 않음");
  await finish(A, "회원"); await wait(100); ok(await A.evaluate(() => window.__n.push === 1), "앱: 가입을 마치면 푸시 허락");
  ok(await A.evaluate(async () => { const id = JSON.parse(localStorage.getItem("crackgym.guide.v1.auth")).user.id; await window.__n.url({ url: "com.temptpt.app://login?code=evil" }); return JSON.parse(localStorage.getItem("crackgym.guide.v1.auth")).user.id === id; }), "앱: 이 기기에서 시작하지 않은 로그인 주소는 무시"); await A.context().close();

  // ── 7. 아이폰 앱: 애플 기본 창, 계정 삭제 때 연결 해제
  const I = await open(browser, { native: "ios", width: 320 });
  ok((await I.getAttribute("#a-social .sbtn", "data-social")) === "apple", "아이폰 앱: Apple 버튼이 맨 위");
  ok((await I.$$eval("#a-social .sbtn", (b) => b.map((x) => x.dataset.social))).join() === "apple,kakao,naver,google", "아이폰 앱: 애플·카카오·네이버·구글 네 개"); await fits(I, "320px 아이폰 로그인 화면"); await I.screenshot({ path: SHOTS + "/ios-login-320.png" });
  await I.click('[data-social="apple"]'); await I.waitForSelector("#a-msg"); ok((await I.textContent("#a-msg")).includes("취소"), "아이폰: 애플 창을 닫으면 취소 안내");
  social.next = { sub: "a7", email: "x@privaterelay.appleid.com" }; social.calls.length = 0;
  await I.evaluate(() => { window.__n.apple = { identityToken: "idt", authorizationCode: "ac7", nonce: "raw-nonce", name: "신애플" }; });
  await I.click('[data-social="apple"]'); await I.waitForSelector("#finish"); await wait(200);
  ok((await I.inputValue("#fin-name")) === "신애플" && social.idNonce === "raw-nonce" && !(await I.evaluate(() => window.__n.opened.length)), "아이폰: 브라우저 없이 로그인, 애플이 준 이름을 채움");
  ok(social.calls.some((c) => c.action === "save" && c.code === "ac7" && c.uid), "아이폰: 해제에 쓸 코드를 서버에 맡김");
  await finish(I, "회원"); await acct(I); await I.click("#acct-del"); ok((await I.textContent("#acct-del-ask")).includes("Apple 로그인 연결도"), "계정 삭제 안내에 Apple 연결");
  await I.fill("#acct-del-word", "삭제"); await I.click("#acct-del-ok"); await I.waitForSelector("#a-social");
  ok(social.calls.at(-1).action === "revoke" && !(await prof("신애플")), "계정 삭제 → 애플 연결 해제 후 계정 삭제");
  await browser.close();
  ok(!errors.length, "화면 오류 없음" + (errors.length ? " → " + errors.slice(0, 4).join(" | ") : ""));
  console.log(`\n${passed}개 통과`); await pool.end();
})().catch(async (e) => { console.error(e); process.exit(1); });
