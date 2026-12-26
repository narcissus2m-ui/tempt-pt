// TEMPT PT 강사 구독 결제 처리 (토스페이먼츠 자동결제). Edge Function(index.ts)과 테스트가 함께 써요.
// rpc(name, args): service_role로 Supabase 함수 호출, toss(method, path, body, idemKey): 토스 API 호출 → { ok, status, data }
// 금액·기간·등급 계산은 전부 데이터베이스 함수(billing_*)가 하고, 여기서는 순서만 맞춰요.

// 카드사 코드 → 이름 (토스 issuerCode)
const ISSUERS = {
  "3K": "기업BC", "46": "광주", "71": "롯데", "30": "산업", "31": "BC", "51": "삼성", "38": "새마을", "41": "신한", "62": "신협",
  "36": "씨티", "33": "우리", "W1": "우리", "37": "우체국", "39": "저축은행", "35": "전북", "42": "제주", "15": "카카오뱅크",
  "3A": "케이뱅크", "24": "토스뱅크", "21": "하나", "61": "현대", "11": "국민", "91": "NH농협", "34": "수협",
};
export function cardLabel(card) {
  if (!card) return "카드";
  const name = ISSUERS[card.issuerCode] || "카드";
  const num = String(card.number || "").replace(/[^0-9*]/g, "");
  return num.length >= 4 ? `${name} · ${num.slice(-4)}` : name;
}

const MSG = {
  not_billable: "결제할 수 있는 강사 계정이 아니에요.",
  no_card: "등록된 카드가 없어요. 카드를 먼저 등록해 주세요.",
  already_paid: "이미 이번 기간 결제가 끝났어요.",
  not_due: "아직 결제할 날이 아니에요.",
  not_paid: "결제된 구독이 없어요.",
  not_upgrade: "지금보다 높은 등급만 바로 올릴 수 있어요.",
  bad_plan: "등급을 다시 골라 주세요.",
  busy: "결제를 처리하고 있어요. 잠시 뒤 다시 확인해 주세요.",
  customer_mismatch: "카드 등록 정보가 이 계정과 맞지 않아요. 다시 등록해 주세요.",
  no_refund: "환불 조건(첫 결제 후 7일 안, 연결한 회원 없음)에 맞지 않아요.",
};
const known = (e) => { const m = String((e && e.message) || e); const k = Object.keys(MSG).find((x) => m.includes(x)); return k ? MSG[k] : null; };
const fail = (e) => [200, { ok: false, error: known(e) || "결제 처리 중 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요." }];

// 주문 하나 결제 → 결과 반영
async function charge(rpc, toss, uid, kind, plan) {
  const o = await rpc("billing_start", { uid, kind, p_plan: plan || null });
  if (o.none) return { ok: true, none: true };
  if (o.free) return { ok: true, free: true };
  let r;
  try {
    r = await toss("POST", `/v1/billing/${encodeURIComponent(o.billing_key)}`, { customerKey: o.customer_key, amount: o.amount, orderId: o.order_id, orderName: o.order_name }, o.order_id);
  } catch (e) {
    return { ok: false, pending: true, error: MSG.busy }; // 응답을 못 받음: 10분 뒤 정기 실행이 토스에 확인
  }
  const done = r.ok && r.data && r.data.status === "DONE";
  const msg = done ? null : (r.data && r.data.message) || "카드사에서 결제를 거절했어요.";
  await rpc("billing_finish", { p_order: o.order_id, p_ok: done, p_key: (r.data && r.data.paymentKey) || null, p_receipt: (r.data && r.data.receipt && r.data.receipt.url) || null, p_msg: msg });
  return { ok: done, amount: o.amount, kind: o.kind, error: done ? null : msg };
}

// 응답을 못 받은 주문 정리: 토스에 주문번호로 물어봄
async function settleStale(rpc, toss) {
  const list = (await rpc("billing_stale", {})) || [];
  for (const oid of list) {
    try {
      const r = await toss("GET", `/v1/payments/orders/${encodeURIComponent(oid)}`);
      if (r.ok && r.data && r.data.status === "DONE") await rpc("billing_finish", { p_order: oid, p_ok: true, p_key: r.data.paymentKey || null, p_receipt: (r.data.receipt && r.data.receipt.url) || null, p_msg: null });
      else if (r.status === 404 || (r.data && ["ABORTED", "EXPIRED", "CANCELED"].includes(r.data.status))) await rpc("billing_finish", { p_order: oid, p_ok: false, p_msg: "결제가 끝나지 않았어요." });
    } catch (e) { /* 다음 실행에서 다시 */ }
  }
  return list.length;
}

export async function handleBilling({ body, uid, cronOk, rpc, toss, ready }) {
  const action = body && body.action;
  if (!ready) return [200, { ok: false, error: "결제 서버 설정(비밀 키)이 아직 안 됐어요." }];
  if (action === "cron") {
    if (!cronOk) return [401, { ok: false, error: "unauthorized" }];
    const stale = await settleStale(rpc, toss);
    const due = (await rpc("billing_due", {})) || [];
    let done = 0, failed = 0;
    for (const id of due) {
      try { const r = await charge(rpc, toss, id, "renew"); if (r.ok) done++; else failed++; } catch (e) { failed++; }
    }
    return [200, { ok: true, due: due.length, done, failed, stale }];
  }
  if (!uid) return [401, { ok: false, error: "로그인이 필요해요." }];
  try {
    if (action === "issue") {
      const { authKey, customerKey, plan } = body;
      if (!authKey || !customerKey) return [200, { ok: false, error: "카드 등록 정보가 없어요. 다시 등록해 주세요." }];
      const r = await toss("POST", "/v1/billing/authorizations/issue", { authKey, customerKey });
      if (!r.ok || !r.data || !r.data.billingKey) return [200, { ok: false, error: (r.data && r.data.message) || "카드를 등록하지 못했어요." }];
      await rpc("billing_save_key", { uid, ckey: customerKey, bkey: r.data.billingKey, p_card: cardLabel(r.data.card) });
      const c = await charge(rpc, toss, uid, "auto", plan);
      return [200, { ...c, card: cardLabel(r.data.card) }];
    }
    if (action === "start") return [200, await charge(rpc, toss, uid, "auto", body.plan)];
    if (action === "upgrade") return [200, await charge(rpc, toss, uid, "upgrade", body.plan)];
    if (action === "refund") {
      const rows = (await rpc("billing_refundable", { uid })) || [];
      const done = [];
      for (const p of rows) {
        const r = await toss("POST", `/v1/payments/${encodeURIComponent(p.payment_key)}/cancel`, { cancelReason: "구독 7일 안 환불(회원 연결 없음)" }, "refund_" + p.order_id);
        if (!r.ok) { if (done.length) await rpc("billing_refunded", { uid, p_orders: done }); return [200, { ok: false, error: (r.data && r.data.message) || "환불하지 못했어요." }]; }
        done.push(p.order_id);
      }
      await rpc("billing_refunded", { uid, p_orders: done });
      return [200, { ok: true, amount: rows.reduce((a, p) => a + p.amount, 0) }];
    }
    return [400, { ok: false, error: "unknown action" }];
  } catch (e) { return fail(e); }
}
