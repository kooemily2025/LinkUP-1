// ===== LinkUp — script.js (메신저 기능) =====
// 1단계: 화면(UI) / 2단계: Firebase 연결 확인 / 3단계: 구글 로그인·회원가입
// 친구·채팅 목록의 데모 데이터는 화면 확인용 샘플이며, 새로고침하면 사라집니다.
// 로그인은 실제로 동작하고, 친구/채팅 저장은 4단계 이후 하나씩 Firebase에 연결하면서 교체합니다.

import { firebaseReady, checkConnection, loginWithGoogle, logout, watchAuth, saveUserProfile } from "./firebase.js";

/* ---------- 유틸 ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const COLORS = ["#2f6bff", "#7a5cff", "#0fa3b1", "#e8590c", "#d6336c", "#2b9348", "#f08c00", "#495057"];
const colorOf = (key) => COLORS[[...String(key)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const uid = () => Math.random().toString(36).slice(2, 10);
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

const fmtTime = (ts) => new Date(ts).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
const fmtDate = (ts) => new Date(ts).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric", weekday: "short" });
function fmtListTime(ts) {
  const now = Date.now();
  if (sameDay(ts, now)) return fmtTime(ts);
  if (sameDay(ts, now - DAY)) return "어제";
  return new Date(ts).toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
}

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove("show"), 2400);
}
const needFirebase = (what) => toast(`${what}은(는) 아직 구현 전이에요 (다음 단계에서 연결)`);

/* ---------- 데모 데이터 (화면 확인용) ---------- */
const t0 = Date.now();
// 미리보기용 내 정보. (id는 데모 메시지가 "내 메시지"를 구분하는 내부 키로도 쓰입니다.)
const DEMO_ME = { id: "@AB123456", name: "나", status: "오늘도 좋은 하루!" };
const state = {
  tab: "chats",
  activeChatId: null,
  search: "",
  pendingImage: null,
  me: { ...DEMO_ME },
  friends: [
    { id: "@KM204817", name: "김민준", status: "회의 중" },
    { id: "@SY773301", name: "이서연", status: "커피 한 잔 ☕" },
    { id: "@JH558120", name: "박지후", status: "" },
    { id: "@HA390046", name: "최하은", status: "여행 가고 싶다" }
  ],
  requests: [{ id: "@DW615902", name: "정다운", status: "잘 부탁드려요" }],
  chats: [
    {
      id: "c1", type: "direct", with: "@SY773301", unread: 2,
      messages: [
        { id: "m1", from: "@SY773301", text: "내일 점심 어때?", ts: t0 - DAY - 2 * HOUR },
        { id: "m2", from: "@AB123456", text: "좋아! 12시 괜찮아?", ts: t0 - DAY - 2 * HOUR + 3 * MIN, read: true },
        { id: "m3", from: "@SY773301", text: "응 괜찮아", ts: t0 - 50 * MIN },
        { id: "m4", from: "@SY773301", text: "역 앞에서 만나자", ts: t0 - 49 * MIN }
      ]
    },
    {
      id: "c2", type: "group", name: "주말 모임", members: ["@AB123456", "@KM204817", "@JH558120", "@HA390046"], unread: 0,
      messages: [
        { id: "m5", from: "@KM204817", text: "토요일 7시 확정!", ts: t0 - 3 * HOUR },
        { id: "m6", from: "@AB123456", text: "확인했어요", ts: t0 - 2 * HOUR, read: true },
        { id: "m7", from: "@HA390046", text: "저도 갈게요", ts: t0 - HOUR }
      ]
    },
    {
      id: "c3", type: "direct", with: "@KM204817", unread: 0,
      messages: [{ id: "m8", from: "@AB123456", text: "자료 보내드렸어요", ts: t0 - 3 * DAY, read: false }]
    }
  ]
};

/* ---------- 조회 도우미 ---------- */
const userById = (id) => (id === state.me.id ? state.me : state.friends.find((f) => f.id === id) || { id, name: "알 수 없음", status: "" });
const chatById = (id) => state.chats.find((c) => c.id === id);
const chatName = (c) => (c.type === "group" ? c.name : userById(c.with).name);
const lastMsg = (c) => c.messages[c.messages.length - 1];
const lastPreview = (c) => {
  const m = lastMsg(c);
  if (!m) return "새 채팅방이에요";
  return m.img ? "사진을 보냈어요" : m.text;
};

function avatarHTML(name, key, size = "", img = "") {
  const style = img ? `background-image:url('${esc(img)}')` : `background:${colorOf(key)}`;
  return `<div class="avatar ${size}" style="${style}" aria-hidden="true">${img ? "" : esc([...name][0] || "?")}</div>`;
}

/* ---------- 목록 렌더링 ---------- */
function renderPanel() {
  const app = $("#app");
  app.dataset.tab = state.tab;
  $$(".rail-btn").forEach((b) => {
    const on = b.dataset.tab === state.tab;
    b.classList.toggle("is-active", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  $("#panelTitle").textContent = { chats: "채팅", friends: "친구", me: "내 정보" }[state.tab];
  $("#searchBox").hidden = state.tab === "me";
  $("#searchInput").placeholder = state.tab === "friends" ? "친구 이름 또는 ID 검색" : "채팅방 검색";
  $("#newGroupBtn").hidden = state.tab !== "chats";
  $("#addFriendBtn").hidden = state.tab === "me";
  $("#chatList").hidden = state.tab !== "chats";
  $("#friendsView").hidden = state.tab !== "friends";
  $("#meView").hidden = state.tab !== "me";

  $("#friendsDot").hidden = state.requests.length === 0;
  $("#chatsDot").hidden = !state.chats.some((c) => c.unread > 0);

  if (state.tab === "chats") renderChatList();
  if (state.tab === "friends") renderFriends();
  if (state.tab === "me") renderMe();
}

function setEmpty(text) {
  const el = $("#listEmpty");
  el.hidden = !text;
  el.textContent = text || "";
}

function renderChatList() {
  const q = state.search.trim().toLowerCase();
  const rows = state.chats
    .filter((c) => !q || chatName(c).toLowerCase().includes(q))
    .sort((a, b) => (lastMsg(b)?.ts || 0) - (lastMsg(a)?.ts || 0));
  $("#chatList").innerHTML = rows.map((c) => {
    const name = chatName(c);
    const m = lastMsg(c);
    return `<li class="item ${c.id === state.activeChatId ? "is-active" : ""}" data-chat="${c.id}" tabindex="0" role="button">
      ${avatarHTML(name, c.type === "group" ? c.id : c.with)}
      <div class="item-main">
        <div class="item-top"><span class="item-name">${esc(name)}${c.type === "group" ? ` <small style="color:var(--muted);font-weight:500">${c.members.length}</small>` : ""}</span><span class="item-time">${m ? fmtListTime(m.ts) : ""}</span></div>
        <div class="item-bottom"><span class="item-sub">${esc(lastPreview(c))}</span>${c.unread ? `<span class="badge">${c.unread}</span>` : ""}</div>
      </div></li>`;
  }).join("");
  setEmpty(rows.length ? "" : q ? "검색 결과가 없어요." : "아직 채팅방이 없어요.\n친구 탭에서 대화를 시작해 보세요.");
}

function renderFriends() {
  const q = state.search.trim().toLowerCase();
  const match = (u) => !q || u.name.toLowerCase().includes(q) || u.id.toLowerCase().includes(q);
  const reqs = state.requests.filter(match);
  const fr = state.friends.filter(match);

  $("#requestSection").hidden = reqs.length === 0;
  $("#requestCount").textContent = reqs.length;
  $("#requestList").innerHTML = reqs.map((u) => `<li class="item">
      ${avatarHTML(u.name, u.id)}
      <div class="item-main"><div class="item-name">${esc(u.name)}</div><div class="item-sub">${esc(u.id)}</div></div>
      <div class="item-actions">
        <button class="btn btn-primary btn-sm" data-accept="${esc(u.id)}" type="button">수락</button>
        <button class="btn btn-ghost btn-sm" data-decline="${esc(u.id)}" type="button">거절</button>
      </div></li>`).join("");

  $("#friendCount").textContent = fr.length;
  $("#friendList").innerHTML = fr.map((u) => `<li class="item" data-friend="${esc(u.id)}" tabindex="0" role="button">
      ${avatarHTML(u.name, u.id)}
      <div class="item-main"><div class="item-name">${esc(u.name)}</div><div class="item-sub">${esc(u.status || u.id)}</div></div>
      <div class="item-actions"><button class="btn btn-ghost btn-sm" data-remove="${esc(u.id)}" type="button">삭제</button></div></li>`).join("");
  setEmpty(!reqs.length && !fr.length ? (q ? "검색 결과가 없어요." : "아직 친구가 없어요.\n+ 버튼으로 친구를 추가해 보세요.") : "");
}

function renderMe() {
  const me = state.me;
  $("#meView").innerHTML = `
    <div class="me-card">
      ${avatarHTML(me.name, me.uid || me.id, "lg", me.photo || "")}
      <h3>${esc(me.name)}</h3>
      <div class="me-id">${esc(me.displayId || me.id)}</div>
      ${me.email ? `<div class="me-status">${esc(me.email)}</div>` : ""}
      <div class="me-status">${esc(me.status || "상태 메시지를 입력해 보세요")}</div>
    </div>
    <div class="me-actions">
      <button class="btn btn-ghost" id="editProfileBtn" type="button">프로필 편집</button>
      <button class="btn btn-danger" id="logoutBtn" type="button">로그아웃</button>
    </div>`;
  setEmpty("");
}

/* ---------- 대화창 렌더링 ---------- */
function openChat(id) {
  const c = chatById(id);
  if (!c) return;
  state.activeChatId = id;
  c.unread = 0;
  $("#app").dataset.view = "chat";
  $("#placeholder").hidden = true;
  $("#chat").hidden = false;

  const name = chatName(c);
  $("#chatAvatar").innerHTML = avatarHTML(name, c.type === "group" ? c.id : c.with, "sm");
  $("#chatName").textContent = name;
  $("#chatSub").textContent = c.type === "group" ? `멤버 ${c.members.length}명` : userById(c.with).status || userById(c.with).id;
  closeMenu();
  renderMessages();
  renderPanel();
  if (window.matchMedia("(min-width: 861px)").matches) $("#messageInput").focus();
}

function renderMessages(keepScroll = false) {
  const c = chatById(state.activeChatId);
  if (!c) return;
  const box = $("#messages");
  let html = `<button class="load-older" id="loadOlder" type="button">이전 메시지 불러오기</button>`;
  let prev = null;
  c.messages.forEach((m, i) => {
    if (!prev || !sameDay(prev.ts, m.ts)) html += `<div class="date-divider">${fmtDate(m.ts)}</div>`;
    const mine = m.from === state.me.id;
    const next = c.messages[i + 1];
    const first = !prev || prev.from !== m.from || !sameDay(prev.ts, m.ts);
    const showTime = !next || next.from !== m.from || fmtTime(next.ts) !== fmtTime(m.ts);
    const u = userById(m.from);
    const body = m.img ? `<div class="bubble img"><img src="${esc(m.img)}" alt="전송한 이미지" /></div>` : `<div class="bubble">${esc(m.text)}</div>`;
    const readMark = mine ? `<span class="${m.read ? "read" : ""}">${m.read ? "읽음" : "1"}</span>` : "";
    const meta = `<div class="meta">${readMark}${showTime ? `<span>${fmtTime(m.ts)}</span>` : ""}</div>`;
    const lead = mine ? "" : first ? avatarHTML(u.name, u.id, "sm") : `<div class="avatar-spacer"></div>`;
    const nameLine = !mine && first && c.type === "group" ? `<span class="msg-name">${esc(u.name)}</span>` : "";
    html += `<div class="msg ${mine ? "mine" : "theirs"}">${lead}<div class="msg-col">${nameLine}<div class="bubble-row">${body}${meta}</div></div></div>`;
    prev = m;
  });
  const before = box.scrollHeight - box.scrollTop;
  box.innerHTML = html;
  box.scrollTop = keepScroll ? box.scrollHeight - before : box.scrollHeight;
}

function closeChatView() {
  $("#app").dataset.view = "list";
  state.activeChatId = null;
  renderPanel();
}

/* ---------- 메시지 보내기 ---------- */
function sendMessage() {
  const c = chatById(state.activeChatId);
  if (!c) return;
  const input = $("#messageInput");
  const text = input.value.trim();
  if (!text && !state.pendingImage) return;

  if (state.pendingImage) {
    c.messages.push({ id: uid(), from: state.me.id, img: state.pendingImage, ts: Date.now(), read: false });
    clearImage();
  }
  if (text) c.messages.push({ id: uid(), from: state.me.id, text, ts: Date.now(), read: false });

  input.value = "";
  autoGrow();
  updateSendState();
  renderMessages();
  renderPanel();
}

function autoGrow() {
  const el = $("#messageInput");
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 140) + "px";
}
function updateSendState() {
  $("#sendBtn").disabled = !$("#messageInput").value.trim() && !state.pendingImage;
}
function clearImage() {
  if (state.pendingImage) URL.revokeObjectURL(state.pendingImage);
  state.pendingImage = null;
  $("#imageInput").value = "";
  $("#imagePreview").hidden = true;
  updateSendState();
}

/* ---------- 채팅 만들기 / 나가기 ---------- */
function openDirectChat(friendId) {
  // 중복 채팅방 방지: 이미 있으면 그 방을 연다
  let c = state.chats.find((x) => x.type === "direct" && x.with === friendId);
  if (!c) {
    c = { id: "c" + uid(), type: "direct", with: friendId, unread: 0, messages: [] };
    state.chats.push(c);
  }
  state.tab = "chats";
  openChat(c.id);
}

function leaveChat() {
  const c = chatById(state.activeChatId);
  if (!c) return;
  if (!confirm(`'${chatName(c)}' 채팅방에서 나갈까요?`)) return;
  state.chats = state.chats.filter((x) => x.id !== c.id);
  $("#chat").hidden = true;
  $("#placeholder").hidden = false;
  closeChatView();
  toast("채팅방에서 나갔어요");
}

/* ---------- 모달 ---------- */
function openModal(id) {
  const m = $(id);
  m.hidden = false;
  const first = $("input[type=text]", m);
  if (first) setTimeout(() => first.focus(), 30);
}
function closeModals() { $$(".modal").forEach((m) => (m.hidden = true)); }

function openGroupModal() {
  $("#groupNameInput").value = "";
  $("#groupError").textContent = "";
  $("#groupPickList").innerHTML = state.friends.length
    ? state.friends.map((u) => `<li><label class="item">
        <input type="checkbox" value="${esc(u.id)}" />
        ${avatarHTML(u.name, u.id, "sm")}
        <div class="item-main"><div class="item-name">${esc(u.name)}</div></div></label></li>`).join("")
    : `<li class="empty">먼저 친구를 추가하세요.</li>`;
  openModal("#groupModal");
}

function openFriendModal() {
  $("#friendIdInput").value = "";
  $("#friendError").textContent = "";
  $("#friendResult").innerHTML = "";
  openModal("#friendModal");
}

function closeMenu() {
  $("#chatMenu").hidden = true;
  $("#chatMenuBtn").setAttribute("aria-expanded", "false");
}

/* ---------- 이벤트 ---------- */
function bindEvents() {
  // 로그인 (UI만)
  $("#googleLoginBtn").addEventListener("click", handleLoginClick);

  // 왼쪽 메뉴
  $$(".rail-btn").forEach((b) => b.addEventListener("click", () => {
    state.tab = b.dataset.tab;
    state.search = "";
    $("#searchInput").value = "";
    renderPanel();
  }));

  $("#searchInput").addEventListener("input", (e) => { state.search = e.target.value; renderPanel(); });
  $("#newGroupBtn").addEventListener("click", openGroupModal);
  $("#addFriendBtn").addEventListener("click", openFriendModal);

  // 채팅 목록 클릭
  const activate = (e) => {
    const chat = e.target.closest("[data-chat]");
    if (chat) return openChat(chat.dataset.chat);
    const accept = e.target.closest("[data-accept]");
    if (accept) {
      const u = state.requests.find((r) => r.id === accept.dataset.accept);
      state.requests = state.requests.filter((r) => r !== u);
      if (u && !state.friends.some((f) => f.id === u.id)) state.friends.push(u);
      toast(`${u.name}님과 친구가 되었어요`);
      return renderPanel();
    }
    const decline = e.target.closest("[data-decline]");
    if (decline) {
      state.requests = state.requests.filter((r) => r.id !== decline.dataset.decline);
      return renderPanel();
    }
    const remove = e.target.closest("[data-remove]");
    if (remove) {
      const u = userById(remove.dataset.remove);
      if (confirm(`${u.name}님을 친구에서 삭제할까요?`)) {
        state.friends = state.friends.filter((f) => f.id !== u.id);
        renderPanel();
      }
      return;
    }
    const friend = e.target.closest("[data-friend]");
    if (friend) openDirectChat(friend.dataset.friend);
  };
  $(".panel").addEventListener("click", activate);
  $(".panel").addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-chat],[data-friend]")) { e.preventDefault(); activate(e); }
  });

  // 내 정보
  $("#meView").addEventListener("click", async (e) => {
    if (e.target.id === "editProfileBtn") {
      const name = prompt("이름", state.me.name);
      if (name === null) return;
      const status = prompt("상태 메시지", state.me.status);
      if (name.trim()) state.me.name = name.trim().slice(0, 20);
      if (status !== null) state.me.status = status.trim().slice(0, 60);
      renderPanel();
    }
    if (e.target.id === "logoutBtn") {
      if (state.me.uid) {
        try { await logout(); } catch (err) { console.error(err); toast("로그아웃에 실패했어요. 다시 시도해 주세요."); }
      } else {
        showLoggedOut(); // 미리보기 모드
      }
    }
  });

  // 대화창
  $("#backBtn").addEventListener("click", () => { $("#chat").hidden = true; $("#placeholder").hidden = false; closeChatView(); });
  $("#chatMenuBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = $("#chatMenu").hidden;
    $("#chatMenu").hidden = !open;
    e.currentTarget.setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", closeMenu);
  $("#leaveChatBtn").addEventListener("click", leaveChat);
  $("#messages").addEventListener("click", (e) => {
    if (e.target.id === "loadOlder") needFirebase("이전 메시지 불러오기");
  });

  // 입력창
  const input = $("#messageInput");
  input.addEventListener("input", () => { autoGrow(); updateSendState(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
  });
  $("#composer").addEventListener("submit", (e) => { e.preventDefault(); sendMessage(); });

  // 이미지 첨부 (미리보기만, 실제 업로드는 8단계)
  $("#imageBtn").addEventListener("click", () => $("#imageInput").click());
  $("#imageInput").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast("이미지 파일만 보낼 수 있어요");
    if (file.size > 5 * 1024 * 1024) return toast("5MB 이하의 이미지만 보낼 수 있어요");
    clearImage();
    state.pendingImage = URL.createObjectURL(file);
    $("#imagePreviewImg").src = state.pendingImage;
    $("#imagePreview").hidden = false;
    updateSendState();
  });
  $("#imageCancel").addEventListener("click", clearImage);

  // 모달
  $$(".modal").forEach((m) => m.addEventListener("click", (e) => {
    if (e.target === m || e.target.closest("[data-close]")) closeModals();
  }));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeModals(); closeMenu(); } });

  // 친구 검색 (ID 형식 확인 + 내 목록에서만 조회, 실제 검색은 5단계)
  $("#friendForm").addEventListener("submit", (e) => {
    e.preventDefault();
    let id = $("#friendIdInput").value.trim().toUpperCase();
    if (id && !id.startsWith("@")) id = "@" + id;
    const err = $("#friendError");
    const result = $("#friendResult");
    result.innerHTML = "";
    if (!/^@[A-Z]{2}\d{6}$/.test(id)) { err.textContent = "ID는 @AB123456 형식으로 입력해 주세요."; return; }
    if (id === state.me.id) { err.textContent = "내 ID는 추가할 수 없어요."; return; }
    if (state.friends.some((f) => f.id === id)) { err.textContent = "이미 친구예요."; return; }
    if (state.requests.some((r) => r.id === id)) { err.textContent = "이미 받은 요청이 있어요. 친구 탭에서 수락해 주세요."; return; }
    err.textContent = "";
    result.innerHTML = `<p class="empty" style="padding:16px">전체 사용자 검색은 Firebase 연결 후 가능해요.<br>(5단계: 친구 시스템에서 구현)</p>`;
  });

  // 그룹 채팅 만들기
  $("#groupForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("#groupNameInput").value.trim();
    const picked = $$("#groupPickList input:checked").map((i) => i.value);
    const err = $("#groupError");
    if (!name) { err.textContent = "채팅방 이름을 입력해 주세요."; return; }
    if (picked.length < 2) { err.textContent = "친구를 2명 이상 선택해 주세요."; return; }
    const c = { id: "c" + uid(), type: "group", name, members: [state.me.id, ...picked], unread: 0, messages: [] };
    state.chats.push(c);
    closeModals();
    state.tab = "chats";
    openChat(c.id);
  });
}

bindEvents();
showConnectionStatus();
startAuth();

/* ---------- 3단계: 로그인 / 로그아웃 / 상태 유지 ---------- */
const LOGIN_ERRORS = {
  "auth/popup-closed-by-user": "로그인이 취소됐어요.",
  "auth/cancelled-popup-request": "로그인이 취소됐어요.",
  "auth/popup-blocked": "팝업이 차단됐어요. 브라우저에서 팝업을 허용한 뒤 다시 시도해 주세요.",
  "auth/unauthorized-domain": "승인되지 않은 도메인이에요. Firebase 콘솔 > Authentication > 설정 > 승인된 도메인에 현재 주소를 추가하세요.",
  "auth/operation-not-allowed": "Google 로그인이 꺼져 있어요. Firebase 콘솔 > Authentication > 로그인 방법에서 켜 주세요.",
  "auth/network-request-failed": "네트워크 오류예요. 인터넷 연결을 확인해 주세요."
};

async function handleLoginClick() {
  // Firebase 설정 전에는 화면만 둘러볼 수 있는 미리보기 모드로 들어갑니다.
  if (!firebaseReady) {
    toast("Firebase 설정 전이라 미리보기 모드로 들어가요");
    showApp();
    return;
  }
  const btn = $("#googleLoginBtn");
  btn.disabled = true;
  btn.style.opacity = ".6";
  try {
    await loginWithGoogle(); // 성공하면 watchAuth 가 화면을 전환합니다.
  } catch (err) {
    console.error("[LinkUp] 로그인 실패:", err);
    toast(LOGIN_ERRORS[err.code] || `로그인에 실패했어요 (${err.code || err.message})`);
  } finally {
    btn.disabled = false;
    btn.style.opacity = "";
  }
}

function startAuth() {
  if (!firebaseReady) return;
  // 저장된 로그인 상태를 확인하는 동안 로그인 화면이 깜빡이지 않도록 잠시 숨깁니다.
  $("#loginScreen").hidden = true;
  watchAuth(async (user) => {
    if (!user) return showLoggedOut();
    state.me = {
      ...DEMO_ME,
      uid: user.uid,
      name: user.displayName || "사용자",
      photo: user.photoURL || "",
      email: user.email || "",
      displayId: "ID는 4단계에서 발급돼요",
      status: ""
    };
    showApp();
    try {
      const { isNew } = await saveUserProfile(user);
      toast(isNew ? `${state.me.name}님, 가입을 환영해요!` : `${state.me.name}님, 다시 만나서 반가워요`);
    } catch (err) {
      console.error("[LinkUp] 프로필 저장 실패:", err);
      toast(err.code === "permission-denied"
        ? "로그인은 됐지만 프로필 저장이 막혔어요. Firestore 규칙을 확인하세요."
        : `프로필 저장 실패 (${err.code || err.message})`);
    }
  });
}

function showApp() {
  $("#loginScreen").hidden = true;
  $("#app").hidden = false;
  renderPanel();
}

function showLoggedOut() {
  state.me = { ...DEMO_ME };
  state.tab = "chats";
  state.activeChatId = null;
  state.search = "";
  $("#searchInput").value = "";
  $("#chat").hidden = true;
  $("#placeholder").hidden = false;
  $("#app").dataset.view = "list";
  $("#app").hidden = true;
  $("#loginScreen").hidden = false;
}

// 2단계: 로그인 화면 아래에 Firebase 연결 상태를 표시합니다.
async function showConnectionStatus() {
  const note = $("#demoNote");
  note.textContent = "Firebase 연결 확인 중…";
  const result = await checkConnection();
  note.textContent = result.ok ? result.message + " · 아직 화면 미리보기 모드예요" : result.message;
  note.style.color = result.ok ? "#2b9348" : "#e5484d";
}
