import {
  doc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';

const HEALTHCHECK_COLLECTION = 'healthcheck';

export interface HealthcheckRecord {
  docId: string;
  status: string;
  message: string;
  uid: string;
  source: string;
  createdAtUtc: string;
  createdAtIst: string;
}

const istFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'medium',
  timeStyle: 'medium',
});

function formatTimestamps(value: Timestamp | null | undefined): { utc: string; ist: string } {
  if (!value || typeof value.toDate !== 'function') {
    return { utc: 'Unavailable', ist: 'Unavailable' };
  }
  const date = value.toDate();
  return {
    utc: date.toISOString(),
    ist: `${istFormatter.format(date)} IST`,
  };
}

/**
 * Lightweight startup connectivity check against the temporary M0 healthcheck path.
 * Uses getDocFromServer once (no onSnapshot listeners).
 */
export async function testConnection(): Promise<{ reachable: boolean; error?: string }> {
  try {
    await getDocFromServer(doc(db, HEALTHCHECK_COLLECTION, 'ping'));
    return { reachable: true };
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes('client is offline')) {
      return {
        reachable: false,
        error: 'Firestore reports the client is offline. Verify your Firebase configuration and network.',
      };
    }
    return {
      reachable: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Writes a single non-PII verification document to `healthcheck/{docId}`
 * and reads it back from the server to confirm end-to-end Firestore access.
 *
 * TEMPORARY M0 verification helper — remove or tighten in Milestone M1.
 */
export async function writeAndReadHealthcheck(): Promise<HealthcheckRecord> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required before writing to healthcheck.');
  }

  const safeUidPrefix = user.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'user';
  const docId = `hc_${safeUidPrefix}_${Date.now()}`;
  const docPath = `${HEALTHCHECK_COLLECTION}/${docId}`;
  const docRef = doc(db, HEALTHCHECK_COLLECTION, docId);

  const payload = {
    status: 'ok' as const,
    message: 'M0 Firestore write and server read-back succeeded.',
    uid: user.uid,
    source: 'm0-landing' as const,
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(docRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }

  let snapshot;
  try {
    snapshot = await getDocFromServer(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }

  if (!snapshot.exists()) {
    throw new Error(`Healthcheck document was written but not returned by server: ${docPath}`);
  }

  const data = snapshot.data();
  const formatted = formatTimestamps(data.createdAt as Timestamp | undefined);

  return {
    docId,
    status: String(data.status ?? ''),
    message: String(data.message ?? ''),
    uid: String(data.uid ?? ''),
    source: String(data.source ?? ''),
    createdAtUtc: formatted.utc,
    createdAtIst: formatted.ist,
  };
}
