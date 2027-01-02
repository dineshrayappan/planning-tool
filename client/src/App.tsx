import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { AppLayout } from './components/AppLayout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { OrdersPage } from './pages/OrdersPage';
import { MastersPage } from './pages/MastersPage';
import { ReadinessPage } from './pages/ReadinessPage';
import { CuttingPage } from './pages/CuttingPage';
import { SewingPage } from './pages/SewingPage';
import { TACalendarPage } from './pages/TACalendarPage';
import { GanttPage } from './pages/GanttPage';
import { ActualsPage } from './pages/ActualsPage';
import { HistoryPage } from './pages/HistoryPage';
import { ReportsPage } from './pages/ReportsPage';
import { PlanningManagementPage } from './pages/PlanningManagementPage';
import { ProductionPage } from './pages/ProductionPage';
import { CuttingBoardPage } from './pages/CuttingBoardPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ApprovalsPage } from './pages/ApprovalsPage';

const Protected: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { token } = useAuth();
  if (!token) return <Navigate to="/login" replace />;
  return <AppLayout>{children}</AppLayout>;
};

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<Protected><DashboardPage /></Protected>} />
      <Route path="/orders" element={<Protected><OrdersPage /></Protected>} />
      <Route path="/planning-management" element={<Protected><PlanningManagementPage /></Protected>} />
      <Route path="/production" element={<Protected><ProductionPage /></Protected>} />
      <Route path="/cutting-board" element={<Protected><CuttingBoardPage /></Protected>} />
      <Route path="/masters" element={<Protected><MastersPage /></Protected>} />
      <Route path="/readiness" element={<Protected><ReadinessPage /></Protected>} />
      <Route path="/cutting" element={<Protected><CuttingPage /></Protected>} />
      <Route path="/sewing" element={<Protected><SewingPage /></Protected>} />
      <Route path="/ta-calendar" element={<Protected><TACalendarPage /></Protected>} />
      <Route path="/gantt" element={<Protected><GanttPage /></Protected>} />
      <Route path="/actuals" element={<Protected><ActualsPage /></Protected>} />
      <Route path="/alerts" element={<Protected><NotificationsPage /></Protected>} />
      <Route path="/approvals" element={<Protected><ApprovalsPage /></Protected>} />
      <Route path="/history" element={<Protected><HistoryPage /></Protected>} />
      <Route path="/reports" element={<Protected><ReportsPage /></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
