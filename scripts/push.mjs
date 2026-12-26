import crypto from "node:crypto";
// Tangerine 푸시 알림 발송기 (GitHub Actions에서 10분마다 실행)
// 실패해도 항상 정상 종료합니다(예약 실행 실패 메일이 쌓이지 않도록).
import fs from "node:fs";
import webpush from "web-push";

const { GIST_ID, VAPID_PRIVATE_KEY, FORCE } = process.env;
const ST = ".push-state/state.json";
const WINDOW = 90 * 60e3; // 정한 시각부터 90분 안에만 보냄(GitHub 지연 대비)
const PLAN_DAYS = { 1: ["mg", "anki", "ac"], 2: ["mg", "anki", "fm", "fmlec"], 3: ["mg", "anki", "ac"], 4: ["mg", "anki", "fm", "fmlec"], 5: ["mg", "anki", "ac"], 6: ["mg", "anki", "fm", "fmlec", "wn"], 0: [] };
const NAME = { mg: "경영학 20문제", anki: "Anki", ac: "회계학 10문제", fm: "재무관리 5문제", fmlec: "재무 이론", wn: "헷갈림 복습" };

async function main() {
  if (!GIST_ID || !VAPID_PRIVATE_KEY) { console.log("Secrets(GIST_ID, VAPID_PRIVATE_KEY)가 아직 없어요 · 건너뜀"); return; }
  fs.mkdirSync(".push-state", { recursive: true });
  let st = { sent: {}, lastTest: 0 };
  try { st = Object.assign(st, JSON.parse(fs.readFileSync(ST, "utf8"))); } catch {}

  const g = await (await fetch("https://api.github.com/gists/" + GIST_ID, { headers: { Accept: "application/vnd.github+json", "User-Agent": "tangerine-push" } })).json();
  const read = async f => { if (!f) return null; let t = f.content; if (f.truncated) t = await (await fetch(f.raw_url)).text(); try { return JSON.parse(t); } catch { return null; } };
  const cfg = await read(g.files && g.files["push.json"]);
  if (!cfg || !cfg.subs || !cfg.subs.length || !cfg.vapidPublic) { console.log("등록된 기기가 없어요"); save(st); return; }
  // 복사하다 섞인 공백·줄바꿈·따옴표·패딩을 정리하고, 표준 base64도 받아 줌
  const norm = v => String(v || "").replace(/[\s"'`]/g, "").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const priv = norm(VAPID_PRIVATE_KEY), pub = norm(cfg.vapidPublic);
  if (/^(ghp_|github_pat_|gho_)/.test(priv)) { console.log("VAPID_PRIVATE_KEY에 GitHub 토큰이 들어가 있어요: 앱의 ‘비공개 키 복사’ 값으로 바꿔 주세요"); save(st); return; }
  if (/^[0-9a-f]{32}$/.test(priv)) { console.log("VAPID_PRIVATE_KEY에 동기화 ID가 들어가 있어요: 앱의 ‘비공개 키 복사’ 값으로 바꿔 주세요"); save(st); return; }
  const pl = Buffer.from(priv, "base64url").length, ul = Buffer.from(pub, "base64url").length;
  if (pl !== 32) { console.log(`비공개 키 형식이 맞지 않아요(디코딩 ${pl}바이트, 정상 32): VAPID_PRIVATE_KEY에 앱에서 복사한 값만 넣어 주세요`); save(st); return; }
  if (ul !== 65) { console.log(`앱의 공개 키 형식이 맞지 않아요(${ul}바이트): 앱에서 ‘알림 서버 키 만들기’를 다시 해 주세요`); save(st); return; }
  try {
    const ec = crypto.createECDH("prime256v1"); ec.setPrivateKey(Buffer.from(priv, "base64url"));
    if (!ec.getPublicKey().equals(Buffer.from(pub, "base64url"))) { console.log("키 짝이 달라요: 앱에서 키를 새로 만든 뒤 GitHub의 VAPID_PRIVATE_KEY를 그 새 값으로 바꿔 주세요"); save(st); return; }
    webpush.setVapidDetails("https://sanh0ch0.github.io/major-quiz/", pub, priv);
  } catch (e) { console.log("키를 읽지 못했어요: " + (e.message || e)); save(st); return; }
  console.log(`키 확인됨 · 등록된 기기 ${cfg.subs.length}대`);
  const prog = (await read(g.files && g.files["progress.json"])) || { P: {} };

  // 한국 시간 기준 오늘
  const now = Date.now(), kst = new Date(now + 9 * 3600e3);
  const dayKey = kst.toISOString().slice(0, 10), dow = kst.getUTCDay();
  const day0 = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - 9 * 3600e3;
  let n = 0, due = 0;
  for (const id in prog.P || {}) { const p = prog.P[id]; if ((p.t || 0) >= day0 && !p.m) n++; if (p.d && p.d <= now && (p.c || 0) + (p.w || 0) > 0) due++; }
  const cal = (prog.CAL || {})[dayKey] || {};
  const tasks = PLAN_DAYS[dow] || [];

  const msgs = [];
  if (FORCE === "test" || (cfg.test && cfg.test > (st.lastTest || 0) && now - cfg.test < 2 * 3600e3)) {
    msgs.push({ title: "🍊 Tangerine 테스트", body: "서버에서 보낸 테스트 알림이에요. 정해진 시각에도 이렇게 와요.", tag: "mq-test" });
    st.lastTest = Math.max(st.lastTest || 0, cfg.test || now);
  }
  (cfg.times || []).forEach((x, i) => {
    if (!x || !x.on || !/^\d\d:\d\d$/.test(x.t)) return;
    const [h, m] = x.t.split(":").map(Number), at = day0 + (h * 60 + m) * 60e3, key = dayKey + "|" + x.t;
    if (now < at || now - at > WINDOW || st.sent[key]) return;
    st.sent[key] = now;
    msgs.push(compose(i, { n, due, cal, tasks }));
  });
  // 오래된 기록 정리
  for (const k in st.sent) if (now - st.sent[k] > 3 * 86400e3) delete st.sent[k];

  for (const m of msgs) {
    let ok = 0, gone = 0;
    for (const s of cfg.subs) {
      try { await webpush.sendNotification(s.sub, JSON.stringify(Object.assign({ url: "./" }, m)), { TTL: 3600, urgency: "normal" }); ok++; }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) gone++; else console.log("보내기 실패", e.statusCode || "", (e.body || e.message || "").toString().slice(0, 120)); }
    }
    console.log(`알림 '${m.title}' → ${ok}대 성공${gone ? `, 만료 ${gone}대` : ""}`);
  }
  if (!msgs.length) console.log("지금 보낼 알림 없음");
  save(st);
}
function compose(i, { n, due, cal, tasks }) {
  const goal = n >= 10 ? `오늘 ${n}문제 · 최소 목표 달성 ✓` : `오늘 ${n} / 10문제`;
  if (i === 0) {
    if (!tasks.length) return { title: "🍊 오늘은 쉬는 날", body: `쉬어도 괜찮아요. 10문제만 풀어도 달력이 칠해져요${due ? ` · 복습 ${due}문제` : ""}` };
    return { title: "🍊 오늘 할 것", body: tasks.map(k => NAME[k]).join(" · ") + ` — 최소 목표는 아무 과목 10문제${due ? ` · 복습 ${due}문제` : ""}` };
  }
  if (i === 1) return n >= 10 ? { title: "🍊 잘하고 있어요", body: `${goal} · 오늘 할 것까지 조금만 더` } : { title: "🍊 점심 전에 5문제 어때요?", body: goal };
  if (cal.lv === 2) return { title: "🍊 오늘 할 것 달성!", body: `${goal} · 달력이 칠해졌어요. 퇴근길엔 라디오로 이론 복습` };
  return n >= 10 ? { title: "🍊 최소 목표는 채웠어요", body: `${goal} · 오늘 할 것까지 하면 달력이 진하게 칠해져요` } : { title: "🍊 퇴근길에 10문제만", body: `${goal} · 10문제만 풀어도 달력이 칠해져요` };
}
function save(st) { try { fs.mkdirSync(".push-state", { recursive: true }); fs.writeFileSync(ST, JSON.stringify(st)); } catch {} }
main().catch(e => { console.log("오류:", e.message); process.exitCode = 0; });
