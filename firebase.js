// ===== LinkUp — firebase.js =====
// Firebase 초기화 및 연결 파일입니다.
// 1단계에서는 아직 Firebase에 연결하지 않습니다. (뼈대만 준비)
// 2단계에서 아래 firebaseConfig 값을 채우고 SDK 연결 코드를 활성화합니다.

// Firebase 콘솔 > 프로젝트 설정 > 내 앱(웹)에서 복사한 값을 2단계에서 넣습니다.
export const firebaseConfig = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: ""
};

// 설정값이 모두 채워졌는지 확인합니다. (1단계에서는 항상 false)
export const firebaseReady = Object.values(firebaseConfig).every((v) => v !== "");

// 2단계에서 아래 값들이 실제 Firebase 객체로 바뀝니다.
export const app = null;
export const auth = null;
export const db = null;
export const storage = null;
