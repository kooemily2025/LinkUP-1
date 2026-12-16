// ===== LinkUp — firebase.js =====
// Firebase 초기화 및 연결 파일입니다.
// 2단계: 연결 / 3단계: 구글 로그인·회원가입 / 4단계: 고유 ID·프로필 / 5단계: 친구 / 6단계: 1:1 채팅
// Firebase 설정은 이 파일에서만 관리합니다.
//
// ▼ 사용법: Firebase 콘솔 > 프로젝트 설정 > 내 앱(웹) 에서 복사한 값을
//   아래 firebaseConfig 의 "여기에 붙여넣기" 자리에 그대로 넣으세요.
//   (2단계에서 이미 넣었다면, 아래 6줄만 기존 값으로 바꿔 주세요.)

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut,
  onAuthStateChanged, setPersistence, browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, deleteField, runTransaction, serverTimestamp,
  collection, query, where, orderBy, limit, startAfter, onSnapshot, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

export const firebaseConfig = {
  apiKey: "AIzaSyDDdEJ7sP2TyXUz8iSS6F3pugrYzP5tseI",
  authDomain: "linkup-1-6a098.firebaseapp.com",
  projectId: "linkup-1-6a098",
  storageBucket: "linkup-1-6a098.firebasestorage.app",
  messagingSenderId: "27293311140",
  appId: "1:27293311140:web:2fd85cc5bdd25900700631"
};

// 필수 값(apiKey, authDomain, projectId, appId)이 채워졌는지 확인합니다.
// storageBucket 은 8단계(이미지 전송)에서 필요하므로 비어 있어도 괜찮습니다.
const isFilled = (v) => typeof v === "string" && v.trim() !== "" && !v.includes("붙여넣기");
export const firebaseReady = ["apiKey", "authDomain", "projectId", "appId"].every((k) => isFilled(firebaseConfig[k]));

let app = null;
let auth = null;
let db = null;
let storage = null;

if (firebaseReady) {
  try {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    if (isFilled(firebaseConfig.storageBucket)) storage = getStorage(app);
  } catch (error) {
    console.error("[LinkUp] Firebase 초기화 실패:", error);
  }
}

export { app, auth, db, storage };

/* ---------- 2단계: 연결 확인 ---------- */
// Firestore 서버에 읽기 요청을 보내 응답이 오는지 확인합니다.
// '권한 없음(permission-denied)'도 서버와 통신이 된 것이므로 연결 성공으로 봅니다.
export async function checkConnection() {
  if (!firebaseReady) return { ok: false, message: "설정값이 비어 있어요. firebase.js를 확인하세요." };
  if (!db) return { ok: false, message: "Firebase 초기화에 실패했어요. 콘솔(F12)의 오류를 확인하세요." };
  try {
    await getDoc(doc(db, "_health", "ping"));
    return { ok: true, message: "Firebase 연결 성공 ✓" };
  } catch (error) {
    if (error.code === "permission-denied") return { ok: true, message: "Firebase 연결 성공 ✓ (보안 규칙 적용 중)" };
    if (error.code === "unavailable") return { ok: false, message: "Firebase 서버에 닿지 않아요. 인터넷과 Firestore 생성 여부를 확인하세요." };
    if (error.code === "failed-precondition" || error.code === "not-found") return { ok: false, message: "Firestore 데이터베이스가 아직 없어요. 콘솔에서 만들어 주세요." };
    return { ok: false, message: `연결 오류: ${error.code || error.message}` };
  }
}

/* ---------- 3단계: 구글 로그인 / 로그아웃 / 로그인 상태 유지 ---------- */

// 구글 계정 팝업 로그인. 로그인 상태는 브라우저에 저장되어 새로고침해도 유지됩니다.
export async function loginWithGoogle() {
  if (!auth) throw Object.assign(new Error("Firebase가 준비되지 않았어요."), { code: "app/not-ready" });
  await setPersistence(auth, browserLocalPersistence);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function logout() {
  if (auth) await signOut(auth);
}

// 로그인 상태가 바뀔 때마다 callback(user | null) 호출. 앱을 열 때 저장된 로그인도 여기서 복원됩니다.
export function watchAuth(callback) {
  if (!auth) { callback(null); return () => {}; }
  return onAuthStateChanged(auth, callback);
}

/* ---------- 3·4단계: 회원가입(프로필 문서 생성) + 고유 ID 발급 ---------- */
// users/{uid} 문서가 없으면 새로 만들고(회원가입), 있으면 마지막 로그인 시간만 갱신합니다.
// 그 뒤 LinkUp ID가 없으면 발급합니다. (이메일은 개인정보라 users 문서에 저장하지 않습니다.)
// 반환값: { isNew, profile: { uid, displayName, photoURL, status, linkupId } }
export async function saveUserProfile(user) {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  let isNew = false;

  if (snap.exists()) {
    const old = snap.data();
    const patch = { lastLoginAt: serverTimestamp() };
    if ("email" in old) patch.email = deleteField();                       // 3단계에서 저장한 이메일 제거
    if (typeof old.displayName === "string" && old.displayName.length > 20) patch.displayName = old.displayName.slice(0, 20);
    await setDoc(ref, patch, { merge: true });
  } else {
    isNew = true;
    await setDoc(ref, {
      uid: user.uid,
      displayName: (user.displayName || "사용자").slice(0, 20),
      photoURL: user.photoURL || "",
      status: "",
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp()
    });
  }

  const linkupId = await ensureLinkupId(user.uid);
  const data = (await getDoc(ref)).data();
  return {
    isNew,
    profile: {
      uid: user.uid,
      displayName: data.displayName,
      photoURL: data.photoURL || "",
      status: data.status || "",
      linkupId
    }
  };
}

// 고유 ID 형식: 영문 대문자 2자 + 숫자 6자 (예: AB123456). 화면에는 앞에 @를 붙여 보여줍니다.
function randomLinkupId() {
  const rnd = new Uint32Array(8);
  crypto.getRandomValues(rnd);
  const letters = [0, 1].map((i) => String.fromCharCode(65 + (rnd[i] % 26))).join("");
  const digits = [2, 3, 4, 5, 6, 7].map((i) => rnd[i] % 10).join("");
  return letters + digits;
}

// 이미 ID가 있으면 그대로 반환, 없으면 중복 없이 새로 발급합니다.
// userIds/{ID} 문서를 '새로 만들기'로 선점하는 트랜잭션이라, 같은 ID가 두 명에게 발급될 수 없습니다.
export async function ensureLinkupId(uid) {
  const userRef = doc(db, "users", uid);
  const first = (await getDoc(userRef)).data();
  if (first && first.linkupId) return first.linkupId;

  for (let attempt = 0; attempt < 10; attempt++) {
    const id = randomLinkupId();
    let result = null;
    try {
      await runTransaction(db, async (tx) => {
        const userSnap = await tx.get(userRef);
        const existing = userSnap.data() && userSnap.data().linkupId;
        if (existing) { result = existing; return; }          // 다른 탭에서 이미 발급됨
        const idRef = doc(db, "userIds", id);
        if ((await tx.get(idRef)).exists()) throw Object.assign(new Error("id-taken"), { code: "linkup/id-taken" });
        tx.set(idRef, { uid, createdAt: serverTimestamp() });
        tx.set(userRef, { linkupId: id }, { merge: true });
        result = id;
      });
      return result;
    } catch (error) {
      if (error.code !== "linkup/id-taken") throw error;       // 중복이면 다른 ID로 다시 시도
    }
  }
  throw new Error("LinkUp ID 발급에 실패했어요. 다시 시도해 주세요.");
}

/* ---------- 4단계: 프로필 수정 / 사용자 검색 ---------- */
// fields: { displayName, status, photoURL } 중 바꿀 값만 전달
export async function updateMyProfile(uid, fields) {
  await updateDoc(doc(db, "users", uid), fields);
}

// LinkUp ID(@AB123456 또는 AB123456)로 사용자 한 명을 찾습니다. 없으면 null.
export async function findUserByLinkupId(input) {
  const id = String(input).trim().replace(/^@/, "").toUpperCase();
  if (!/^[A-Z]{2}[0-9]{6}$/.test(id)) return null;
  const idSnap = await getDoc(doc(db, "userIds", id));
  if (!idSnap.exists()) return null;
  const uid = idSnap.data().uid;
  const userSnap = await getDoc(doc(db, "users", uid));
  if (!userSnap.exists()) return null;
  const d = userSnap.data();
  return { uid, linkupId: id, displayName: d.displayName, status: d.status || "", photoURL: d.photoURL || "" };
}

/* ================================================================
   5단계: 친구 시스템
   - friendRequests/{보낸사람uid}_{받는사람uid}  : 친구 요청 (같은 방향 중복 요청 불가)
   - friendships/{작은uid}_{큰uid}              : 친구 관계 (두 사람당 문서 1개)
   ================================================================ */

// 두 사람의 uid를 정렬해 항상 같은 문서 ID를 만듭니다. (중복 친구/채팅방 방지)
export const pairIdOf = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);

const toMs = (v) => (v && typeof v.toMillis === "function" ? v.toMillis() : 0);
const mapMs = (obj) => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [k, toMs(v)]));

// 다른 사용자의 공개 프로필 (없으면 null)
export async function getUserProfile(uid) {
  const snap = await getDoc(doc(db, "users", uid));
  if (!snap.exists()) return null;
  const d = snap.data();
  return { displayName: d.displayName || "사용자", status: d.status || "", photoURL: d.photoURL || "", linkupId: d.linkupId || "" };
}

// 내 친구 목록 실시간 구독 → callback([{ pairId, uid }])
export function listenFriendships(uid, callback, onError) {
  const q = query(collection(db, "friendships"), where("users", "array-contains", uid));
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map((d) => {
      const users = d.data().users;
      return { pairId: d.id, uid: users[0] === uid ? users[1] : users[0] };
    }));
  }, onError);
}

// 내가 받은 친구 요청 → callback([{ id, from }])
export function listenIncomingRequests(uid, callback, onError) {
  const q = query(collection(db, "friendRequests"), where("to", "==", uid));
  return onSnapshot(q, (snap) => callback(snap.docs.map((d) => ({ id: d.id, from: d.data().from }))), onError);
}

// 내가 보낸 친구 요청 → callback([{ id, to }])
export function listenOutgoingRequests(uid, callback, onError) {
  const q = query(collection(db, "friendRequests"), where("from", "==", uid));
  return onSnapshot(q, (snap) => callback(snap.docs.map((d) => ({ id: d.id, to: d.data().to }))), onError);
}

export async function sendFriendRequest(fromUid, toUid) {
  await setDoc(doc(db, "friendRequests", `${fromUid}_${toUid}`), { from: fromUid, to: toUid, createdAt: serverTimestamp() });
}

// 보낸 요청 취소 / 받은 요청 거절 (둘 다 요청 문서 삭제)
export async function cancelFriendRequest(requestId) {
  await deleteDoc(doc(db, "friendRequests", requestId));
}

// 요청 수락: 친구 관계 문서를 만들고 요청 문서를 지웁니다. (한 번에 처리)
export async function acceptFriendRequest(requestId, fromUid, myUid) {
  const batch = writeBatch(db);
  const [a, b] = [fromUid, myUid].sort();
  batch.set(doc(db, "friendships", pairIdOf(fromUid, myUid)), { users: [a, b], createdAt: serverTimestamp() });
  batch.delete(doc(db, "friendRequests", requestId));
  await batch.commit();
}

export async function removeFriend(myUid, otherUid) {
  await deleteDoc(doc(db, "friendships", pairIdOf(myUid, otherUid)));
}

/* ================================================================
   6단계: 1:1 채팅
   - chats/{d_작은uid_큰uid}                : 채팅방 (두 사람당 1개, 중복 생성 불가)
   - chats/{chatId}/messages/{자동ID}        : 메시지
   - chats 문서의 readAt / leftAt            : 사용자별 마지막 읽은 시각 / 나간 시각
   ================================================================ */

export const PAGE_SIZE = 30;

// 내가 속한 채팅방 실시간 구독
export function listenChats(uid, callback, onError) {
  const q = query(collection(db, "chats"), where("members", "array-contains", uid));
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map((d) => {
      const x = d.data({ serverTimestamps: "estimate" });
      return {
        id: d.id,
        type: x.type,
        members: x.members || [],
        name: x.name || "",
        last: x.lastMessage ? { from: x.lastMessage.from, text: x.lastMessage.text } : null,
        lastAt: toMs(x.lastMessageAt),
        readAt: mapMs(x.readAt),
        leftAt: mapMs(x.leftAt)
      };
    }));
  }, onError);
}

// 친구와의 1:1 채팅방 ID를 돌려줍니다. 없으면 새로 만듭니다.
export async function getOrCreateDirectChat(myUid, otherUid) {
  const pairId = pairIdOf(myUid, otherUid);
  const id = `d_${pairId}`;
  const ref = doc(db, "chats", id);
  if ((await getDoc(ref)).exists()) return id;
  await setDoc(ref, {
    type: "direct",
    pairId,
    members: [myUid, otherUid].sort(),
    createdAt: serverTimestamp(),
    readAt: {},
    leftAt: {}
  });
  return id;
}

const toMessage = (d) => {
  const x = d.data({ serverTimestamps: "estimate" });
  return { id: d.id, from: x.from, text: x.text, ts: toMs(x.createdAt) || Date.now() };
};

// 최신 메시지 count개를 실시간 구독 → callback({ items(오래된 순), cursorDoc, cursorTs, size })
export function listenMessages(chatId, count, callback, onError) {
  const q = query(collection(db, "chats", chatId, "messages"), orderBy("createdAt", "desc"), limit(count));
  return onSnapshot(q, (snap) => {
    const last = snap.docs[snap.docs.length - 1] || null;
    callback({
      items: snap.docs.map(toMessage).reverse(),
      cursorDoc: last,
      cursorTs: last ? toMessage(last).ts : null,
      size: snap.size
    });
  }, onError);
}

// 이전 메시지 불러오기 (cursorDoc 보다 오래된 count개)
export async function loadOlderMessages(chatId, cursorDoc, count) {
  const q = query(collection(db, "chats", chatId, "messages"), orderBy("createdAt", "desc"), startAfter(cursorDoc), limit(count));
  const snap = await getDocs(q);
  const last = snap.docs[snap.docs.length - 1] || null;
  return {
    items: snap.docs.map(toMessage).reverse(),
    cursorDoc: last,
    cursorTs: last ? toMessage(last).ts : null,
    size: snap.size
  };
}

// 메시지 보내기: 메시지 문서 추가 + 채팅방의 마지막 메시지/내 읽음 시각 갱신 (한 번에 처리)
export async function sendChatMessage(chatId, myUid, text) {
  const batch = writeBatch(db);
  batch.set(doc(collection(db, "chats", chatId, "messages")), { from: myUid, text, createdAt: serverTimestamp() });
  batch.update(doc(db, "chats", chatId), {
    lastMessage: { from: myUid, text: text.slice(0, 200) },
    lastMessageAt: serverTimestamp(),
    [`readAt.${myUid}`]: serverTimestamp()
  });
  await batch.commit();
}

// 내가 이 채팅방을 읽었다고 표시 (상대방 화면의 '읽음' 표시에 사용)
export async function markChatRead(chatId, myUid) {
  await updateDoc(doc(db, "chats", chatId), { [`readAt.${myUid}`]: serverTimestamp() });
}

// 채팅방 나가기: 나에게서만 이전 대화를 숨깁니다. 새 메시지가 오면 다시 나타납니다.
export async function leaveChatRoom(chatId, myUid) {
  await updateDoc(doc(db, "chats", chatId), { [`leftAt.${myUid}`]: serverTimestamp() });
}
