import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider, message } from 'antd';
import { AuthProvider } from './context/AuthContext';
import App from './App';
import './index.css';

message.config({
  duration: 2.8,
  maxCount: 3,
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 60 * 1000, // Serve cached page data instantly for 60s on tab/page switches
      gcTime: 10 * 60 * 1000, // Keep cache warm in memory for 10 min
    },
  },
});

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; errorMsg: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMsg: '' };
  }
  static getDerivedStateFromError(err: Error) {
    return { hasError: true, errorMsg: err?.message || 'Unexpected error' };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 24, fontFamily: 'sans-serif', textAlign: 'center' }}>
          <h3 style={{ color: '#991B1B' }}>Something went wrong</h3>
          <p style={{ color: '#475569', fontSize: 13 }}>{this.state.errorMsg}</p>
          <button
            onClick={() => window.location.reload()}
            style={{ background: '#0F4C5C', color: '#fff', border: 0, borderRadius: 8, padding: '8px 18px', fontWeight: 600 }}
          >
            Reload App
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
      <ConfigProvider
        theme={{
          token: {
            colorPrimary: '#3B82F6',
            colorInfo: '#3B82F6',
            colorSuccess: '#16A34A',
            colorWarning: '#D97706',
            colorError: '#E11D48',
            colorBgLayout: '#F8FAFC',
            colorBgContainer: '#FFFFFF',
            colorBorder: '#E2E8F0',
            colorBorderSecondary: '#EDF2F7',
            colorText: '#0F172A',
            colorTextSecondary: '#64748B',
            fontSize: 14,
            borderRadius: 10,
            fontFamily:
              'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
          },
          components: {
            Card: {
              boxShadowTertiary: 'none',
              headerBg: '#FFFFFF',
            },
            Table: {
              headerBg: '#F8FAFC',
              headerColor: '#475569',
              rowHoverBg: '#F8FAFC',
              borderColor: '#EDF2F7',
            },
            Button: {
              primaryShadow: 'none',
              defaultShadow: 'none',
            },
            Menu: {
              horizontalItemSelectedColor: '#3B82F6',
              itemHoverColor: '#3B82F6',
            },
          },
        }}
      >
        <HashRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </HashRouter>
      </ConfigProvider>
    </QueryClientProvider>
    </AppErrorBoundary>
  </React.StrictMode>
);
