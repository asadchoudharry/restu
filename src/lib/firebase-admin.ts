import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const resolvedProjectId =
  (process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '').trim() ||
  firebaseConfig.projectId;

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: resolvedProjectId,
    });

export const adminAuth = getAuth(adminApp);
