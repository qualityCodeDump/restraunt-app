/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { AppShell } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { signInWithGoogle, signOutUser, subscribeToAuth } from './lib/auth';
import { AdminPlaceholderPage } from './pages/AdminPlaceholderPage';
import { CustomerMenuPage } from './pages/CustomerMenuPage';
import { LandingPage } from './pages/LandingPage';
import { RestaurantPlaceholderPage } from './pages/RestaurantPlaceholderPage';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeToAuth((nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Google sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOutUser();
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Sign-out failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AppShell
          user={user}
          authReady={authReady}
          authBusy={authBusy}
          onSignIn={handleSignIn}
          onSignOut={handleSignOut}
        >
          <Routes>
            <Route
              path="/"
              element={<LandingPage user={user} authReady={authReady} authError={authError} />}
            />
            <Route path="/customer/:slug" element={<CustomerMenuPage />} />
            <Route path="/restaurant" element={<RestaurantPlaceholderPage />} />
            <Route path="/admin" element={<AdminPlaceholderPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AppShell>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
