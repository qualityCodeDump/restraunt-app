/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RequireRole } from './components/RequireRole';
import { AuthProvider } from './hooks/useAuth';
import { UserRole } from './lib/models';
import { AdminPlaceholderPage } from './pages/AdminPlaceholderPage';
import { CustomerCheckoutPage } from './pages/CustomerCheckoutPage';
import { CustomerMenuPage } from './pages/CustomerMenuPage';
import { CustomerOrderConfirmPage } from './pages/CustomerOrderConfirmPage';
import { CustomerOrderHistoryPage } from './pages/CustomerOrderHistoryPage';
import { LandingPage } from './pages/LandingPage';
import { RestaurantDashboardPage } from './pages/RestaurantDashboardPage';
import { RestaurantHistoryPage } from './pages/RestaurantHistoryPage';
import { RestaurantMenuPage } from './pages/RestaurantMenuPage';
import { SignInPage } from './pages/SignInPage';

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <AppShell>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/customer/:slug" element={<CustomerMenuPage />} />
              <Route path="/customer/:slug/checkout" element={<CustomerCheckoutPage />} />
              <Route path="/customer/:slug/orders" element={<CustomerOrderHistoryPage />} />
              <Route
                path="/customer/:slug/orders/:orderId"
                element={<CustomerOrderConfirmPage />}
              />
              <Route path="/signin" element={<SignInPage />} />
              <Route
                path="/restaurant"
                element={
                  <RequireRole
                    allowedRoles={[UserRole.OWNER, UserRole.STAFF]}
                    requireRestaurantId
                  >
                    <RestaurantDashboardPage />
                  </RequireRole>
                }
              />
              <Route
                path="/restaurant/history"
                element={
                  <RequireRole
                    allowedRoles={[UserRole.OWNER, UserRole.STAFF]}
                    requireRestaurantId
                  >
                    <RestaurantHistoryPage />
                  </RequireRole>
                }
              />
              <Route
                path="/restaurant/menu"
                element={
                  <RequireRole
                    allowedRoles={[UserRole.OWNER, UserRole.STAFF]}
                    requireRestaurantId
                  >
                    <RestaurantMenuPage />
                  </RequireRole>
                }
              />
              <Route
                path="/admin"
                element={
                  <RequireRole allowedRoles={[UserRole.ADMIN]}>
                    <AdminPlaceholderPage />
                  </RequireRole>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AppShell>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}
