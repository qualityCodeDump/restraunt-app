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
import {
  testConnection,
  writeAndReadHealthcheck,
  type HealthcheckRecord,
} from './lib/firestore';
import { AdminPlaceholderPage } from './pages/AdminPlaceholderPage';
import { CustomerPlaceholderPage } from './pages/CustomerPlaceholderPage';
import { LandingPage } from './pages/LandingPage';
import { RestaurantPlaceholderPage } from './pages/RestaurantPlaceholderPage';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);

  const [startupCheck, setStartupCheck] = useState<{
    done: boolean;
    reachable: boolean;
    error?: string;
  }>({ done: false, reachable: false });

  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<HealthcheckRecord | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeToAuth((nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let active = true;
    testConnection().then((result) => {
      if (!active) return;
      setStartupCheck({
        done: true,
        reachable: result.reachable,
        error: result.error,
      });
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSignIn = async () => {
    setAuthBusy(true);
    setTestError(null);
    try {
      await signInWithGoogle();
    } catch (error) {
      setTestError(error instanceof Error ? error.message : 'Google sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    setTestError(null);
    try {
      await signOutUser();
      setTestResult(null);
    } catch (error) {
      setTestError(error instanceof Error ? error.message : 'Sign-out failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRunConnectionTest = async () => {
    setTestBusy(true);
    setTestError(null);
    setTestResult(null);
    try {
      if (!user) {
        await signInWithGoogle();
      }
      const record = await writeAndReadHealthcheck();
      setTestResult(record);
    } catch (error) {
      setTestError(error instanceof Error ? error.message : 'Connection test failed.');
    } finally {
      setTestBusy(false);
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
              element={
                <LandingPage
                  user={user}
                  authReady={authReady}
                  startupCheck={startupCheck}
                  testBusy={testBusy}
                  testResult={testResult}
                  testError={testError}
                  onRunConnectionTest={handleRunConnectionTest}
                />
              }
            />
            <Route path="/customer/:slug" element={<CustomerPlaceholderPage />} />
            <Route path="/restaurant" element={<RestaurantPlaceholderPage />} />
            <Route path="/admin" element={<AdminPlaceholderPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AppShell>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
