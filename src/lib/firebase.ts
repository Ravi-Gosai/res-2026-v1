import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getDatabase, type Database } from 'firebase/database';

interface FirebaseEnvConfig {
  apiKey: string;
  authDomain: string;
  databaseURL: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId?: string;
}

function readEnv(key: string): string {
  const metaEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as Record<string, string | undefined>)
      : {};
  const fromVite = metaEnv[key];
  if (typeof fromVite === 'string' && fromVite.trim()) {
    return fromVite.trim();
  }
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string') {
    return process.env[key]!.trim();
  }
  return '';
}

const measurementId = readEnv('VITE_FIREBASE_MEASUREMENT_ID');

export const firebaseConfig: FirebaseEnvConfig = {
  apiKey: readEnv('VITE_FIREBASE_API_KEY'),
  authDomain: readEnv('VITE_FIREBASE_AUTH_DOMAIN'),
  databaseURL: readEnv('VITE_FIREBASE_DATABASE_URL'),
  projectId: readEnv('VITE_FIREBASE_PROJECT_ID'),
  storageBucket: readEnv('VITE_FIREBASE_STORAGE_BUCKET'),
  messagingSenderId: readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID'),
  appId: readEnv('VITE_FIREBASE_APP_ID'),
  ...(measurementId ? { measurementId } : {}),
};

const REQUIRED_FIREBASE_ENV_VARS: Array<{ envKey: string; value: string }> = [
  { envKey: 'VITE_FIREBASE_API_KEY', value: firebaseConfig.apiKey },
  { envKey: 'VITE_FIREBASE_AUTH_DOMAIN', value: firebaseConfig.authDomain },
  { envKey: 'VITE_FIREBASE_DATABASE_URL', value: firebaseConfig.databaseURL },
  { envKey: 'VITE_FIREBASE_PROJECT_ID', value: firebaseConfig.projectId },
  { envKey: 'VITE_FIREBASE_APP_ID', value: firebaseConfig.appId },
];

export function getMissingFirebaseEnvVars(): string[] {
  return REQUIRED_FIREBASE_ENV_VARS.filter((entry) => !entry.value).map((entry) => entry.envKey);
}

function hasValidFirebaseConfig(): boolean {
  if (getMissingFirebaseEnvVars().length > 0) return false;
  if (!/^https?:\/\//i.test(firebaseConfig.databaseURL)) return false;
  if (firebaseConfig.apiKey.length < 10) return false;
  return true;
}

export const isFirebaseConfigured = hasValidFirebaseConfig();

let cachedApp: FirebaseApp | null = null;
let cachedDb: Database | null = null;
let cachedAuth: Auth | null = null;

if (isFirebaseConfigured) {
  try {
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    cachedDb = getDatabase(cachedApp);
    cachedAuth = getAuth(cachedApp);
  } catch {
    cachedApp = null;
    cachedDb = null;
    cachedAuth = null;
  }
}

export const firebaseApp: FirebaseApp | null = cachedApp;
export const realtimeDb: Database | null = cachedDb;
export const firebaseAuth: Auth | null = cachedAuth;

export function getRealtimeDb(): Database {
  if (!cachedDb) {
    const missing = getMissingFirebaseEnvVars();
    throw new Error(
      `Firebase Realtime Database is not configured. Missing environment variables: ${missing.join(', ')}`
    );
  }
  return cachedDb;
}

export function getFirebaseAuth(): Auth {
  if (!cachedAuth) {
    const missing = getMissingFirebaseEnvVars();
    throw new Error(
      `Firebase Authentication is not configured. Missing environment variables: ${missing.join(', ')}`
    );
  }
  return cachedAuth;
}
