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
            colorPrimary: '#0F4C5C',
            colorInfo: '#2563EB',
            colorSuccess: '#059669',
            colorWarning: '#D97706',
            colorError: '#E11D48',
            colorLink: '#0F4C5C',
            colorBgLayout: '#F3F5F8',
            colorBgContainer: '#FFFFFF',
            colorBgElevated: '#FFFFFF',
            colorBorder: '#E5EAF0',
            colorBorderSecondary: '#F1F5F9',
            colorText: '#0F172A',
            colorTextSecondary: '#475569',
            colorTextTertiary: '#64748B',
            fontSize: 14,
            fontSizeHeading2: 24,
            fontSizeHeading3: 20,
            fontSizeHeading4: 16,
            controlHeight: 38,
            controlHeightSM: 32,
            borderRadius: 10,
            borderRadiusSM: 8,
            borderRadiusLG: 16,
            borderRadiusOuter: 14,
            wireframe: false,
            boxShadow: '0 4px 16px rgba(15, 23, 42, 0.05)',
            boxShadowSecondary: '0 14px 36px rgba(15, 23, 42, 0.12)',
            fontFamily:
              '"Plus Jakarta Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
          },
          components: {
            Card: {
              borderRadiusLG: 16,
              paddingLG: 20,
              boxShadowTertiary: '0 2px 10px rgba(15, 23, 42, 0.04), 0 1px 2px rgba(15, 23, 42, 0.03)',
              headerBg: '#FFFFFF',
              headerFontSize: 15,
              headerFontSizeSM: 14,
            },
            Table: {
              headerBg: '#F8FAFC',
              headerColor: '#475569',
              rowHoverBg: '#F4F8FA',
              borderColor: '#F1F5F9',
              borderRadius: 12,
              cellPaddingBlock: 12,
              cellPaddingInline: 14,
              cellPaddingBlockSM: 9,
              cellPaddingInlineSM: 12,
            },
            Button: {
              borderRadius: 10,
              borderRadiusSM: 8,
              borderRadiusLG: 12,
              fontWeight: 600,
              primaryShadow: '0 2px 8px rgba(15, 76, 92, 0.22)',
              defaultShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
              defaultBorderColor: '#E2E8F0',
            },
            Input: {
              borderRadius: 10,
              borderRadiusSM: 8,
              activeShadow: '0 0 0 3px rgba(15, 76, 92, 0.12)',
            },
            Select: {
              borderRadius: 10,
              borderRadiusSM: 8,
            },
            Modal: {
              borderRadiusLG: 18,
              titleFontSize: 17,
              contentBg: '#FFFFFF',
              headerBg: '#FFFFFF',
            },
            Drawer: {
              colorBgElevated: '#FFFFFF',
            },
            Tag: {
              borderRadiusSM: 999,
            },
            Segmented: {
              borderRadius: 10,
              borderRadiusSM: 8,
              trackBg: '#EEF2F6',
              itemSelectedBg: '#FFFFFF',
              itemSelectedColor: '#0F4C5C',
            },
            Tabs: {
              inkBarColor: '#0F4C5C',
              itemActiveColor: '#0F4C5C',
              itemSelectedColor: '#0F4C5C',
              itemHoverColor: '#136074',
              titleFontSize: 14,
            },
            Menu: {
              itemBorderRadius: 10,
              itemSelectedBg: '#EAF3F5',
              itemSelectedColor: '#0F4C5C',
              itemHoverBg: '#F4F6F9',
              itemHoverColor: '#0F172A',
              itemHeight: 40,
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
