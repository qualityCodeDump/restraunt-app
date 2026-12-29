import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import {
  fetchIdTokenResult,
  formatAuthError,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  subscribeToAuth,
} from '../lib/auth';
import { db } from '../lib/firebase';
import { COLLECTION_PATHS } from '../lib/models';
import { OperationType } from '../lib/firestoreErrors';
import { buildClaimsState, EMPTY_CLAIMS_STATE, type AuthClaimsState } from '../lib/roles';

interface AuthContextValue {
  user: User | null;
  /** True once Firebase Auth resolved initial session AND initial claims/profile check finished. */
  authReady: boolean;
  claimsLoading: boolean;
  authBusy: boolean;
  authError: string | null;
  profileError: string | null;
  claims: AuthClaimsState;
  lastTokenRefreshAt: Date | null;
  signInGoogle: () => Promise<User | null>;
  signInEmail: (email: string, password: string) => Promise<User | null>;
  signOut: () => Promise<void>;
  refreshToken: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function readOwnUserActiveFlag(uid: string): Promise<{
  active: boolean | null;
  error: string | null;
}> {
  const path = `${COLLECTION_PATHS.users}/${uid}`;
  try {
    const snap = await getDoc(doc(db, COLLECTION_PATHS.users, uid));
    if (!snap.exists()) {
      return { active: null, error: null };
    }
    const data = snap.data();
    return {
      active: typeof data.active === 'boolean' ? data.active : null,
      error: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      'Firestore Error:',
      JSON.stringify({
        error: message,
        operationType: OperationType.GET,
        path,
        authInfo: { userId: uid },
      })
    );
    return {
      active: null,
      error: 'Could not verify profile active status in Firestore.',
    };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [claimsLoading, setClaimsLoading] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [claims, setClaims] = useState<AuthClaimsState>(EMPTY_CLAIMS_STATE);
  const [lastTokenRefreshAt, setLastTokenRefreshAt] = useState<Date | null>(null);

  const loadClaimsAndProfile = useCallback(async (targetUser: User, forceRefresh: boolean) => {
    setClaimsLoading(true);
    setProfileError(null);
    try {
      const [tokenResult, profileResult] = await Promise.all([
        fetchIdTokenResult(targetUser, forceRefresh),
        readOwnUserActiveFlag(targetUser.uid),
      ]);
      setClaims(buildClaimsState(tokenResult.claims, profileResult.active));
      setProfileError(profileResult.error);
      setLastTokenRefreshAt(new Date());
    } catch (error) {
      setClaims(EMPTY_CLAIMS_STATE);
      setAuthError(formatAuthError(error));
    } finally {
      setClaimsLoading(false);
      setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeToAuth((nextUser) => {
      if (!active) return;
      setUser(nextUser);
      if (!nextUser) {
        setClaims(EMPTY_CLAIMS_STATE);
        setProfileError(null);
        setLastTokenRefreshAt(null);
        setClaimsLoading(false);
        setAuthReady(true);
        return;
      }
      void loadClaimsAndProfile(nextUser, false);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadClaimsAndProfile]);

  const handleSignInGoogle = useCallback(async (): Promise<User | null> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const signedInUser = await signInWithGoogle();
      await loadClaimsAndProfile(signedInUser, false);
      return signedInUser;
    } catch (error) {
      setAuthError(formatAuthError(error));
      return null;
    } finally {
      setAuthBusy(false);
    }
  }, [loadClaimsAndProfile]);

  const handleSignInEmail = useCallback(
    async (email: string, password: string): Promise<User | null> => {
      setAuthBusy(true);
      setAuthError(null);
      try {
        const signedInUser = await signInWithEmail(email, password);
        await loadClaimsAndProfile(signedInUser, false);
        return signedInUser;
      } catch (error) {
        setAuthError(formatAuthError(error));
        return null;
      } finally {
        setAuthBusy(false);
      }
    },
    [loadClaimsAndProfile]
  );

  const handleSignOut = useCallback(async (): Promise<void> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOutUser();
    } catch (error) {
      setAuthError(formatAuthError(error));
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleRefreshToken = useCallback(async (): Promise<void> => {
    if (!user) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      await loadClaimsAndProfile(user, true);
    } finally {
      setAuthBusy(false);
    }
  }, [loadClaimsAndProfile, user]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      authReady,
      claimsLoading,
      authBusy,
      authError,
      profileError,
      claims,
      lastTokenRefreshAt,
      signInGoogle: handleSignInGoogle,
      signInEmail: handleSignInEmail,
      signOut: handleSignOut,
      refreshToken: handleRefreshToken,
      clearAuthError,
    }),
    [
      user,
      authReady,
      claimsLoading,
      authBusy,
      authError,
      profileError,
      claims,
      lastTokenRefreshAt,
      handleSignInGoogle,
      handleSignInEmail,
      handleSignOut,
      handleRefreshToken,
      clearAuthError,
    ]
  );

  return createElement(AuthContext.Provider, { value }, children);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>.');
  }
  return ctx;
}
