// ===== LinkUp — script.js (메신저 기능) =====
// 1단계 UI / 2단계 연결 확인 / 3단계 구글 로그인 / 4단계 고유 ID·프로필
// 5단계 친구 시스템 / 6단계 1:1 채팅 (모두 Firebase 실제 데이터로 동작)
// 아직 미구현: 그룹 채팅(7단계), 이미지 전송(8단계)

import {
  firebaseReady, checkConnection, loginWithGoogle, logout, watchAuth,
  saveUserProfile, updateMyProfile, findUserByLinkupId, getUserProfile,
  listenFriendships, listenIncomingRequests, listenOutgoingRequests,
  sendFriendRequest, cancelFriendRequest, acceptFriendRequest, removeFriend,
  listenChats, getOrCreateDirectChat, listenMessages, loadOlderMessages,
  sendChatMessage, markChatRead, leaveChatRoom, pairIdOf, PAGE_SIZE
} from "./firebase.js";

/* ---------- 유틸 ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DAY = 86400000;
const COLORS = ["#2f6bff", "#7a5cff", "#0fa3b1", "#e8590c", "#d6336c", "#2b9348", "#f08c00", "#495057"];
const colorOf = (key) => COLORS[[...String(key)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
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
  toast.t = setTimeout(() => el.classList.remove("show"), 2800);
}
const errText = (err) =>
  err && err.code === "permission-denied"
    ? "권한이 없어요. Firestore 규칙이 최신인지 확인해 주세요."
    : `오류가 발생했어요 (${(err && (err.code || err.message)) || "unknown"})`;

/* ---------- 상태 ---------- */
const state = {
  tab: "chats",
  activeChatId: null,
  search: "",
  me: null,          // { uid, id(=uid), name, photo, email, status, linkupId, displayId }
  friends: [],       // [{ uid, name, status, photo, displayId }]
  incoming: [],      // 받은 요청 [{ ...사람, reqId }]
  outgoing: [],      // 보낸 요청 [{ ...사람, reqId }]
  chats: [],         // 채팅방 목록
  tempChat: null,    // 방금 만들어서 아직 목록에 안 들어온 채팅방
  msgs: new Map(),   // 열려 있는 채팅방의 메시지 (id → 메시지)
  msgsLoaded: false,
  cursorDoc: null,   // 이전 메시지 불러오기 기준
  cursorTs: null,
  hasMore: false,
  searchResult: null
};
const people = new Map(); // uid → 공개 프로필 캐시
let session = null;       // { unsubs: [], msgUnsub }
let pendingPhoto = null;

const emptyState = () => {
  state.tab = "chats"; state.activeChatId = null; state.search = "";
  state.friends = []; state.incoming = []; state.outgoing = []; state.chats = [];
  state.tempChat = null; state.msgs = new Map(); state.msgsLoaded = false;
  state.cursorDoc = null; state.cursorTs = null; state.hasMore = false; state.searchResult = null;
  people.clear();
};

/* ---------- 사람 / 채팅 조회 ---------- */
function person(uid) {
  if (state.me && uid === state.me.uid) return state.me;
  return people.get(uid) || { uid, id: uid, name: "알 수 없음", status: "", photo: "", displayId: "" };
}

async function loadPeople(uids, force = false) {
  const need = [...new Set(uids)].filter((u) => u && u !== (state.me && state.me.uid) && (force || !people.has(u)));
  await Promise.all(need.map(async (u) => {
    try {
      const p = await getUserProfile(u);
      if (p) people.set(u, { uid: u, id: u, name: p.displayName, status: p.status, photo: p.photoURL, linkupId: p.linkupId, displayId: p.linkupId ? "@" + p.linkupId : "" });
    } catch (err) { console.error("[LinkUp] 프로필 불러오기 실패:", err); }
  }));
}

const getChat = (id) => state.chats.find((c) => c.id === id) || (state.tempChat && state.tempChat.id === id ? state.tempChat : null);
const chatName = (c) => (c.type === "group" ? c.name : person(c.otherUid).name);
const isUnread = (c) => {
  const me = state.me.uid;
  return !!c.last && c.last.from !== me && c.lastAt > (c.readAt[me] || 0) && c.lastAt > (c.leftAt[me] || 0);
};

function avatarHTML(name, key, size = "", img = "") {
  const style = img ? `background-image:url('${esc(img)}')` : `background:${colorOf(key)}`;
  return `<div class="avatar ${size}" style="${style}" aria-hidden="true">${img ? "" : esc([...name][0] || "?")}</div>`;
}
const personAvatar = (u, size = "") => avatarHTML(u.name, u.uid || u.id, size, u.photo || "");

/* ---------- 목록 렌더링 ---------- */
function renderPanel() {
  if (!state.me) return;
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

  $("#friendsDot").hidden = state.incoming.length === 0;
  $("#chatsDot").hidden = !state.chats.some(isUnread);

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
  const me = state.me.uid;
  const q = state.search.trim().toLowerCase();
  const rows = state.chats
    .filter((c) => c.id === state.activeChatId || (c.last && c.lastAt > (c.leftAt[me] || 0)))
    .filter((c) => !q || chatName(c).toLowerCase().includes(q))
    .sort((a, b) => b.lastAt - a.lastAt);
  $("#chatList").innerHTML = rows.map((c) => {
    const name = chatName(c);
    const other = person(c.otherUid);
    return `<li class="item ${c.id === state.activeChatId ? "is-active" : ""}" data-chat="${esc(c.id)}" tabindex="0" role="button">
      ${c.type === "group" ? avatarHTML(name, c.id) : personAvatar(other)}
      <div class="item-main">
        <div class="item-top"><span class="item-name">${esc(name)}</span><span class="item-time">${c.last ? fmtListTime(c.lastAt || Date.now()) : ""}</span></div>
        <div class="item-bottom"><span class="item-sub">${esc(c.last ? c.last.text : "새 채팅방이에요")}</span>${isUnread(c) ? `<span class="badge">새</span>` : ""}</div>
      </div></li>`;
  }).join("");
  setEmpty(rows.length ? "" : q ? "검색 결과가 없어요." : "아직 채팅방이 없어요.\n친구 탭에서 대화를 시작해 보세요.");
}

function renderFriends() {
  const q = state.search.trim().toLowerCase();
  const match = (u) => !q || u.name.toLowerCase().includes(q) || (u.displayId || "").toLowerCase().includes(q);
  const reqs = state.incoming.filter(match);
  const sent = state.outgoing.filter(match);
  const fr = state.friends.filter(match);

  $("#requestSection").hidden = reqs.length === 0;
  $("#requestCount").textContent = reqs.length;
  $("#requestList").innerHTML = reqs.map((u) => `<li class="item">
      ${personAvatar(u)}
      <div class="item-main"><div class="item-name">${esc(u.name)}</div><div class="item-sub">${esc(u.displayId)}</div></div>
      <div class="item-actions">
        <button class="btn btn-primary btn-sm" data-accept="${esc(u.reqId)}" data-from="${esc(u.uid)}" type="button">수락</button>
        <button class="btn btn-ghost btn-sm" data-decline="${esc(u.reqId)}" type="button">거절</button>
      </div></li>`).join("");

  $("#sentSection").hidden = sent.length === 0;
  $("#sentCount").textContent = sent.length;
  $("#sentList").innerHTML = sent.map((u) => `<li class="item">
      ${personAvatar(u)}
      <div class="item-main"><div class="item-name">${esc(u.name)}</div><div class="item-sub">${esc(u.displayId)} · 응답 대기 중</div></div>
      <div class="item-actions"><button class="btn btn-ghost btn-sm" data-cancel="${esc(u.reqId)}" type="button">취소</button></div></li>`).join("");

  $("#friendCount").textContent = fr.length;
  $("#friendList").innerHTML = fr.map((u) => `<li class="item" data-friend="${esc(u.uid)}" tabindex="0" role="button">
      ${personAvatar(u)}
      <div class="item-main"><div class="item-name">${esc(u.name)}</div><div class="item-sub">${esc(u.status || u.displayId)}</div></div>
      <div class="item-actions"><button class="btn btn-ghost btn-sm" data-remove="${esc(u.uid)}" type="button">삭제</button></div></li>`).join("");
  setEmpty(!reqs.length && !sent.length && !fr.length ? (q ? "검색 결과가 없어요." : "아직 친구가 없어요.\n+ 버튼으로 친구를 추가해 보세요.") : "");
}

function renderMe() {
  const me = state.me;
  $("#meView").innerHTML = `
    <div class="me-card">
      ${personAvatar(me, "lg")}
      <h3>${esc(me.name)}</h3>
      <div class="me-id">${esc(me.displayId)}</div>
      ${me.email ? `<div class="me-status">${esc(me.email)}</div>` : ""}
      <div class="me-status">${esc(me.status || "상태 메시지를 입력해 보세요")}</div>
    </div>
    <div class="me-actions">
      <button class="btn btn-ghost" id="editProfileBtn" type="button">프로필 편집</button>
      ${me.linkupId ? `<button class="btn btn-ghost" id="copyIdBtn" type="button">내 ID 복사</button>` : ""}
      <button class="btn btn-danger" id="logoutBtn" type="button">로그아웃</button>
    </div>`;
  setEmpty("");
}

/* ---------- 친구 동작 (5단계) ---------- */
function relationOf(uid) {
  if (state.friends.some((f) => f.uid === uid)) return { type: "friend" };
  const sent = state.outgoing.find((r) => r.uid === uid);
  if (sent) return { type: "sent", reqId: sent.reqId };
  const got = state.incoming.find((r) => r.uid === uid);
  if (got) return { type: "received", reqId: got.reqId };
  return { type: "none" };
}

function renderSearchResult() {
  const box = $("#friendResult");
  const u = state.searchResult;
  if (!u) { box.innerHTML = ""; return; }
  const rel = relationOf(u.uid);
  const action = {
    friend: `<button class="btn btn-ghost btn-sm" type="button" disabled>이미 친구</button>`,
    sent: `<button class="btn btn-ghost btn-sm" data-cancel="${esc(rel.reqId || "")}" type="button">요청 취소</button>`,
    received: `<button class="btn btn-primary btn-sm" data-accept="${esc(rel.reqId || "")}" data-from="${esc(u.uid)}" type="button">수락</button>`,
    none: `<button class="btn btn-primary btn-sm" data-send="${esc(u.uid)}" type="button">친구 요청</button>`
  }[rel.type];
  box.innerHTML = `<ul class="list"><li class="item">
      ${avatarHTML(u.displayName, u.uid, "", u.photoURL)}
      <div class="item-main"><div class="item-name">${esc(u.displayName)}</div><div class="item-sub">@${esc(u.linkupId)}${u.status ? " · " + esc(u.status) : ""}</div></div>
      <div class="item-actions">${action}</div></li></ul>`;
}

async function doAction(fn, okMsg) {
  try {
    await fn();
    if (okMsg) toast(okMsg);
  } catch (err) {
    console.error("[LinkUp]", err);
    toast(errText(err));
  }
}

async function onListClick(e) {
  const chat = e.target.closest("[data-chat]");
  if (chat) return openChat(chat.dataset.chat);

  const accept = e.target.closest("[data-accept]");
  if (accept) return doAction(() => acceptFriendRequest(accept.dataset.accept, accept.dataset.from, state.me.uid), "친구가 되었어요");

  const decline = e.target.closest("[data-decline]");
  if (decline) return doAction(() => cancelFriendRequest(decline.dataset.decline), "요청을 거절했어요");

  const cancel = e.target.closest("[data-cancel]");
  if (cancel) return doAction(() => cancelFriendRequest(cancel.dataset.cancel), "요청을 취소했어요");

  const send = e.target.closest("[data-send]");
  if (send) return doAction(() => sendFriendRequest(state.me.uid, send.dataset.send), "친구 요청을 보냈어요");

  const remove = e.target.closest("[data-remove]");
  if (remove) {
    const u = person(remove.dataset.remove);
    if (confirm(`${u.name}님을 친구에서 삭제할까요?`)) await doAction(() => removeFriend(state.me.uid, u.uid), "친구를 삭제했어요");
    return;
  }

  const friend = e.target.closest("[data-friend]");
  if (friend) openDirectChat(friend.dataset.friend);
}

/* ---------- 대화창 (6단계) ---------- */
async function openDirectChat(friendUid) {
  const me = state.me.uid;
  const id = "d_" + pairIdOf(me, friendUid);
  if (!getChat(id)) {
    try {
      await getOrCreateDirectChat(me, friendUid);
    } catch (err) {
      console.error("[LinkUp] 채팅방 만들기 실패:", err);
      return toast(errText(err));
    }
    if (!getChat(id)) {
      state.tempChat = { id, type: "direct", members: [me, friendUid].sort(), otherUid: friendUid, name: "", last: null, lastAt: 0, readAt: {}, leftAt: {} };
    }
  }
  state.tab = "chats";
  openChat(id);
}

function openChat(id) {
  const c = getChat(id);
  if (!c || !session) return;
  if (session.msgUnsub) session.msgUnsub();
  state.activeChatId = id;
  state.msgs = new Map();
  state.msgsLoaded = false;
  state.cursorDoc = null;
  state.cursorTs = null;
  state.hasMore = false;
  readKey = "";

  $("#app").dataset.view = "chat";
  $("#placeholder").hidden = true;
  $("#chat").hidden = false;
  closeMenu();
  renderChatHeader();
  renderMessages("bottom");
  renderPanel();

  let olderDone = false;
  session.msgUnsub = listenMessages(id, PAGE_SIZE, ({ items, cursorDoc, cursorTs, size }) => {
    if (state.activeChatId !== id) return;
    items.forEach((m) => state.msgs.set(m.id, m));
    // 더 오래된 쪽의 기준점만 갱신 (새 메시지가 와서 창이 밀려도 기준점은 유지)
    if (cursorDoc && (state.cursorTs === null || cursorTs < state.cursorTs)) { state.cursorDoc = cursorDoc; state.cursorTs = cursorTs; }
    state.hasMore = !olderDone && size >= PAGE_SIZE;
    const first = !state.msgsLoaded;
    state.msgsLoaded = true;
    renderMessages(first ? "bottom" : "auto");
    renderPanel();
    maybeMarkRead();
  }, (err) => { console.error("[LinkUp] 메시지 구독 실패:", err); toast(errText(err)); });

  session.markOlderDone = () => { olderDone = true; state.hasMore = false; };
  if (window.matchMedia("(min-width: 861px)").matches) $("#messageInput").focus();
}

function renderChatHeader() {
  const c = getChat(state.activeChatId);
  if (!c) return;
  const name = chatName(c);
  const other = person(c.otherUid);
  $("#chatAvatar").innerHTML = c.type === "group" ? avatarHTML(name, c.id, "sm") : personAvatar(other, "sm");
  $("#chatName").textContent = name;
  $("#chatSub").textContent = c.type === "group" ? `멤버 ${c.members.length}명` : (other.status || other.displayId);
}

function renderMessages(mode = "auto") {
  const c = getChat(state.activeChatId);
  if (!c) return;
  const me = state.me.uid;
  const box = $("#messages");
  const prevTop = box.scrollTop, prevH = box.scrollHeight;
  const wasNear = prevH - prevTop - box.clientHeight < 80;

  const leftAt = c.leftAt[me] || 0;
  const list = [...state.msgs.values()].filter((m) => m.ts > leftAt).sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  const otherRead = c.type === "direct" ? (c.readAt[c.otherUid] || 0) : 0;
  const canOlder = state.hasMore && (state.cursorTs === null || state.cursorTs > leftAt);

  let html = canOlder ? `<button class="load-older" id="loadOlder" type="button">이전 메시지 불러오기</button>` : "";
  if (state.msgsLoaded && !list.length) html += `<p class="empty">첫 메시지를 보내 대화를 시작해 보세요.</p>`;

  let prev = null;
  list.forEach((m, i) => {
    if (!prev || !sameDay(prev.ts, m.ts)) html += `<div class="date-divider">${fmtDate(m.ts)}</div>`;
    const mine = m.from === me;
    const next = list[i + 1];
    const first = !prev || prev.from !== m.from || !sameDay(prev.ts, m.ts);
    const showTime = !next || next.from !== m.from || fmtTime(next.ts) !== fmtTime(m.ts);
    const u = person(m.from);
    const isRead = otherRead >= m.ts;
    const readMark = mine && c.type === "direct" ? `<span class="${isRead ? "read" : ""}">${isRead ? "읽음" : "1"}</span>` : "";
    const meta = `<div class="meta">${readMark}${showTime ? `<span>${fmtTime(m.ts)}</span>` : ""}</div>`;
    const lead = mine ? "" : first ? personAvatar(u, "sm") : `<div class="avatar-spacer"></div>`;
    const nameLine = !mine && first && c.type === "group" ? `<span class="msg-name">${esc(u.name)}</span>` : "";
    html += `<div class="msg ${mine ? "mine" : "theirs"}">${lead}<div class="msg-col">${nameLine}<div class="bubble-row"><div class="bubble">${esc(m.text)}</div>${meta}</div></div></div>`;
    prev = m;
  });

  box.innerHTML = html;
  if (mode === "bottom") box.scrollTop = box.scrollHeight;
  else if (mode === "keep") box.scrollTop = box.scrollHeight - (prevH - prevTop);
  else box.scrollTop = wasNear ? box.scrollHeight : prevTop;
}

function closeChatView() {
  if (session && session.msgUnsub) { session.msgUnsub(); session.msgUnsub = null; }
  state.activeChatId = null;
  state.msgs = new Map();
  $("#chat").hidden = true;
  $("#placeholder").hidden = false;
  $("#app").dataset.view = "list";
  renderPanel();
}

// 상대 메시지가 있는 채팅방을 보고 있으면 '읽음'으로 표시합니다.
let readKey = "";
function maybeMarkRead() {
  const c = getChat(state.activeChatId);
  if (!c || !c.last || document.visibilityState !== "visible") return;
  const me = state.me.uid;
  if (c.last.from === me || (c.readAt[me] || 0) >= c.lastAt) return;
  const key = c.id + ":" + c.lastAt;
  if (key === readKey) return;
  readKey = key;
  markChatRead(c.id, me).catch((err) => console.error("[LinkUp] 읽음 처리 실패:", err));
}

async function loadOlder() {
  const c = getChat(state.activeChatId);
  if (!c || !state.cursorDoc) return;
  const btn = $("#loadOlder");
  if (btn) btn.disabled = true;
  try {
    const res = await loadOlderMessages(c.id, state.cursorDoc, PAGE_SIZE);
    res.items.forEach((m) => state.msgs.set(m.id, m));
    if (res.cursorDoc) { state.cursorDoc = res.cursorDoc; state.cursorTs = res.cursorTs; }
    if (res.size < PAGE_SIZE) session.markOlderDone();
    renderMessages("keep");
  } catch (err) {
    console.error("[LinkUp] 이전 메시지 실패:", err);
    toast(errText(err));
    if (btn) btn.disabled = false;
  }
}

async function sendMessage() {
  const c = getChat(state.activeChatId);
  const input = $("#messageInput");
  const text = input.value.trim();
  if (!c || !text) return;
  input.value = "";
  autoGrow();
  updateSendState();
  try {
    await sendChatMessage(c.id, state.me.uid, text);
    renderMessages("bottom");
  } catch (err) {
    console.error("[LinkUp] 전송 실패:", err);
    input.value = text; // 실패하면 입력 내용을 되돌려 놓습니다.
    autoGrow();
    updateSendState();
    toast(err.code === "permission-denied" ? "메시지를 보낼 수 없어요. 친구 관계를 확인해 주세요." : errText(err));
  }
}

function autoGrow() {
  const el = $("#messageInput");
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 140) + "px";
}
function updateSendState() {
  $("#sendBtn").disabled = !$("#messageInput").value.trim();
}

async function leaveChat() {
  const c = getChat(state.activeChatId);
  if (!c) return;
  if (!confirm(`'${chatName(c)}' 채팅방에서 나갈까요?\n이전 대화는 내 화면에서 사라져요.`)) return;
  try {
    await leaveChatRoom(c.id, state.me.uid);
    closeChatView();
    toast("채팅방에서 나갔어요");
  } catch (err) {
    console.error("[LinkUp] 나가기 실패:", err);
    toast(errText(err));
  }
}

/* ---------- 모달 ---------- */
function openModal(id) {
  const m = $(id);
  m.hidden = false;
  const first = $("input[type=text]", m);
  if (first) setTimeout(() => first.focus(), 30);
}
function closeModals() { $$(".modal").forEach((m) => (m.hidden = true)); }

function openFriendModal() {
  $("#friendIdInput").value = "";
  $("#friendError").textContent = "";
  state.searchResult = null;
  renderSearchResult();
  openModal("#friendModal");
}

function closeMenu() {
  $("#chatMenu").hidden = true;
  $("#chatMenuBtn").setAttribute("aria-expanded", "false");
}

/* ---------- 프로필 편집 (4단계) ---------- */
function renderProfilePhoto(img) {
  const me = state.me;
  $("#profilePhotoPreview").innerHTML = avatarHTML($("#profileNameInput").value || me.name, me.uid, "lg", img);
}

function openProfileModal() {
  const me = state.me;
  pendingPhoto = null;
  $("#profileNameInput").value = me.name;
  $("#profileStatusInput").value = me.status || "";
  $("#profileIdText").textContent = me.displayId;
  $("#profileError").textContent = "";
  renderProfilePhoto(me.photo || "");
  openModal("#profileModal");
}

// 선택한 사진을 정사각형 256px JPEG(용량 약 20~40KB)로 줄입니다.
function resizeToDataURL(file, size) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const side = Math.min(img.width, img.height);
      canvas.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("이미지를 읽을 수 없어요")); };
    img.src = url;
  });
}

async function saveProfile(e) {
  e.preventDefault();
  const name = $("#profileNameInput").value.trim();
  const status = $("#profileStatusInput").value.trim();
  const err = $("#profileError");
  if (!name) { err.textContent = "이름을 입력해 주세요."; return; }
  err.textContent = "";
  const btn = $("#profileSaveBtn");
  btn.disabled = true;
  try {
    const fields = { displayName: name.slice(0, 20), status: status.slice(0, 60) };
    if (pendingPhoto) fields.photoURL = pendingPhoto;
    await updateMyProfile(state.me.uid, fields);
    state.me.name = fields.displayName;
    state.me.status = fields.status;
    if (pendingPhoto) state.me.photo = pendingPhoto;
    closeModals();
    renderPanel();
    toast("프로필을 저장했어요");
  } catch (error) {
    console.error("[LinkUp] 프로필 저장 실패:", error);
    err.textContent = errText(error);
  } finally {
    btn.disabled = false;
  }
}

/* ---------- 이벤트 ---------- */
function bindEvents() {
  $("#googleLoginBtn").addEventListener("click", handleLoginClick);

  $$(".rail-btn").forEach((b) => b.addEventListener("click", () => {
    state.tab = b.dataset.tab;
    state.search = "";
    $("#searchInput").value = "";
    renderPanel();
  }));
  $("#searchInput").addEventListener("input", (e) => { state.search = e.target.value; renderPanel(); });
  $("#newGroupBtn").addEventListener("click", () => toast("그룹 채팅은 7단계에서 구현돼요"));
  $("#addFriendBtn").addEventListener("click", openFriendModal);

  $(".panel").addEventListener("click", onListClick);
  $(".panel").addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-chat],[data-friend]")) { e.preventDefault(); onListClick(e); }
  });

  // 내 정보
  $("#meView").addEventListener("click", async (e) => {
    if (e.target.id === "editProfileBtn") openProfileModal();
    if (e.target.id === "copyIdBtn") {
      try { await navigator.clipboard.writeText("@" + state.me.linkupId); toast("ID를 복사했어요"); }
      catch { toast("복사하지 못했어요. ID를 길게 눌러 직접 복사해 주세요."); }
    }
    if (e.target.id === "logoutBtn") {
      try { await logout(); } catch (err) { console.error(err); toast("로그아웃에 실패했어요. 다시 시도해 주세요."); }
    }
  });

  // 대화창
  $("#backBtn").addEventListener("click", closeChatView);
  $("#chatMenuBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = $("#chatMenu").hidden;
    $("#chatMenu").hidden = !open;
    e.currentTarget.setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", closeMenu);
  $("#leaveChatBtn").addEventListener("click", leaveChat);
  $("#messages").addEventListener("click", (e) => { if (e.target.id === "loadOlder") loadOlder(); });
  document.addEventListener("visibilitychange", maybeMarkRead);

  // 입력창
  const input = $("#messageInput");
  input.maxLength = 2000;
  input.addEventListener("input", () => { autoGrow(); updateSendState(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
  });
  $("#composer").addEventListener("submit", (e) => { e.preventDefault(); sendMessage(); });
  $("#imageBtn").addEventListener("click", () => toast("이미지 전송은 8단계에서 구현돼요"));

  // 모달
  $$(".modal").forEach((m) => m.addEventListener("click", (e) => {
    if (e.target === m || e.target.closest("[data-close]")) closeModals();
  }));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeModals(); closeMenu(); } });

  // 친구 검색 + 요청 버튼
  $("#friendResult").addEventListener("click", onListClick);
  $("#friendForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    let id = $("#friendIdInput").value.trim().toUpperCase();
    if (id && !id.startsWith("@")) id = "@" + id;
    const err = $("#friendError");
    state.searchResult = null;
    renderSearchResult();
    if (!/^@[A-Z]{2}\d{6}$/.test(id)) { err.textContent = "ID는 @AB123456 형식으로 입력해 주세요."; return; }
    if (id === "@" + state.me.linkupId) { err.textContent = "내 ID는 추가할 수 없어요."; return; }
    err.textContent = "";
    const btn = $("#friendForm button[type=submit]");
    btn.disabled = true;
    try {
      const u = await findUserByLinkupId(id);
      if (!u) { err.textContent = "해당 ID의 사용자를 찾을 수 없어요."; return; }
      state.searchResult = u;
      renderSearchResult();
    } catch (error) {
      console.error("[LinkUp] 사용자 검색 실패:", error);
      err.textContent = errText(error);
    } finally {
      btn.disabled = false;
    }
  });

  // 프로필 편집
  $("#profilePhotoBtn").addEventListener("click", () => $("#profilePhotoInput").click());
  $("#profilePhotoInput").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast("이미지 파일만 선택할 수 있어요");
    try {
      pendingPhoto = await resizeToDataURL(file, 256);
      renderProfilePhoto(pendingPhoto);
    } catch (error) {
      toast(error.message);
    }
  });
  $("#profileForm").addEventListener("submit", saveProfile);
}

/* ---------- 실시간 구독 시작/종료 ---------- */
function onListenError(err) {
  console.error("[LinkUp] 실시간 구독 오류:", err);
  toast(errText(err));
}

function startSession() {
  stopSession();
  const me = state.me.uid;
  const unsubs = [];
  session = { unsubs, msgUnsub: null, markOlderDone: () => {} };
  let seqF = 0, seqIn = 0, seqOut = 0, seqC = 0;

  unsubs.push(listenFriendships(me, async (list) => {
    const seq = ++seqF;
    await loadPeople(list.map((x) => x.uid), true);
    if (seq !== seqF || !session) return;
    state.friends = list.map((x) => person(x.uid)).sort((a, b) => a.name.localeCompare(b.name, "ko"));
    renderPanel();
    if (state.activeChatId) renderChatHeader();
  }, onListenError));

  unsubs.push(listenIncomingRequests(me, async (list) => {
    const seq = ++seqIn;
    await loadPeople(list.map((x) => x.from));
    if (seq !== seqIn || !session) return;
    state.incoming = list.map((r) => ({ ...person(r.from), reqId: r.id }));
    renderPanel();
    renderSearchResult();
  }, onListenError));

  unsubs.push(listenOutgoingRequests(me, async (list) => {
    const seq = ++seqOut;
    await loadPeople(list.map((x) => x.to));
    if (seq !== seqOut || !session) return;
    state.outgoing = list.map((r) => ({ ...person(r.to), reqId: r.id }));
    renderPanel();
    renderSearchResult();
  }, onListenError));

  unsubs.push(listenChats(me, async (list) => {
    const seq = ++seqC;
    const mapped = list.map((c) => ({ ...c, otherUid: c.type === "direct" ? c.members.find((u) => u !== me) : null }));
    await loadPeople(mapped.map((c) => c.otherUid).filter(Boolean));
    if (seq !== seqC || !session) return;
    state.chats = mapped;
    if (state.tempChat && mapped.some((c) => c.id === state.tempChat.id)) state.tempChat = null;
    renderPanel();
    if (state.activeChatId) { renderChatHeader(); renderMessages("auto"); maybeMarkRead(); }
  }, onListenError));
}

function stopSession() {
  if (!session) return;
  session.unsubs.forEach((u) => { try { u(); } catch { /* 무시 */ } });
  if (session.msgUnsub) { try { session.msgUnsub(); } catch { /* 무시 */ } }
  session = null;
}

/* ---------- 로그인 / 로그아웃 / 상태 유지 ---------- */
const LOGIN_ERRORS = {
  "auth/popup-closed-by-user": "로그인이 취소됐어요.",
  "auth/cancelled-popup-request": "로그인이 취소됐어요.",
  "auth/popup-blocked": "팝업이 차단됐어요. 브라우저에서 팝업을 허용한 뒤 다시 시도해 주세요.",
  "auth/unauthorized-domain": "승인되지 않은 도메인이에요. Firebase 콘솔 > Authentication > 설정 > 승인된 도메인에 현재 주소를 추가하세요.",
  "auth/operation-not-allowed": "Google 로그인이 꺼져 있어요. Firebase 콘솔 > Authentication > 로그인 방법에서 켜 주세요.",
  "auth/network-request-failed": "네트워크 오류예요. 인터넷 연결을 확인해 주세요."
};

async function handleLoginClick() {
  if (!firebaseReady) { toast("firebase.js에 Firebase 설정값을 먼저 넣어 주세요"); return; }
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
    if (!user) { stopSession(); return showLoggedOut(); }
    if (state.me && state.me.uid === user.uid && session) return;

    emptyState();
    state.me = {
      uid: user.uid, id: user.uid,
      name: user.displayName || "사용자",
      photo: user.photoURL || "",
      email: user.email || "",
      displayId: "ID 확인 중…",
      linkupId: "",
      status: ""
    };
    showApp();
    try {
      // 회원가입(프로필 문서 생성) + 고유 ID 발급/불러오기
      const { isNew, profile } = await saveUserProfile(user);
      if (!state.me || state.me.uid !== user.uid) return;
      state.me.name = profile.displayName;
      state.me.photo = profile.photoURL;
      state.me.status = profile.status;
      state.me.linkupId = profile.linkupId;
      state.me.displayId = "@" + profile.linkupId;
      startSession(); // 친구·요청·채팅 실시간 구독 시작
      renderPanel();
      toast(isNew ? `${state.me.name}님, 가입을 환영해요!` : `${state.me.name}님, 다시 만나서 반가워요`);
    } catch (err) {
      console.error("[LinkUp] 프로필/ID 준비 실패:", err);
      state.me.displayId = "ID를 불러오지 못했어요";
      renderPanel();
      toast(err.code === "permission-denied" ? "프로필 저장이 막혔어요. Firestore 규칙을 확인하세요." : `프로필 준비 실패 (${err.code || err.message})`);
    }
  });
}

function showApp() {
  $("#loginScreen").hidden = true;
  $("#app").hidden = false;
  renderPanel();
}

function showLoggedOut() {
  emptyState();
  state.me = null;
  $("#searchInput").value = "";
  $("#chat").hidden = true;
  $("#placeholder").hidden = false;
  $("#app").dataset.view = "list";
  $("#app").hidden = true;
  closeModals();
  $("#loginScreen").hidden = false;
}

// 로그인 화면 아래에 Firebase 연결 상태를 표시합니다.
async function showConnectionStatus() {
  const note = $("#demoNote");
  note.textContent = "Firebase 연결 확인 중…";
  const result = await checkConnection();
  note.textContent = result.message;
  note.style.color = result.ok ? "#2b9348" : "#e5484d";
}

bindEvents();
showConnectionStatus();
startAuth();
