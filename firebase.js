// ===== LinkUp — firebase.js =====
// Firebase 초기화 및 연결 파일입니다. (2단계)
// Firebase 설정은 이 파일에서만 관리합니다.
//
// ▼ 사용법: Firebase 콘솔 > 프로젝트 설정 > 내 앱(웹) 에서 복사한 값을
//   아래 firebaseConfig 의 "여기에 붙여넣기" 자리에 그대로 넣으세요.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

export const firebaseConfig = {
  apiKey: "AIzaSyDDdEJ7sP2TyXUz8iSS6F3pugrYzP5tseI",
  authDomain: "linkup-1-6a098.firebaseapp.com",
  projectId: "linkup-1-6a098",
  storageBucket: "linkup-1-6a098.firebasestorage.app",
  messagingSenderId: "27293311140",
  appId:"1:27293311140:web:2fd85cc5bdd25900700631"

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

// Firebase 연결 확인용 함수 (2단계 테스트)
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
