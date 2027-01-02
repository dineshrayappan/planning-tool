import React, { useEffect, useState } from 'react';
import { Layout, Menu, Select, Space, Typography, Button, Tag, Avatar, Tooltip, Badge, Drawer, Empty } from 'antd';
import {
  DashboardOutlined,
  ShoppingOutlined,
  DatabaseOutlined,
  SafetyCertificateOutlined,
  ScissorOutlined,
  CalendarOutlined,
  BarChartOutlined,
  LineChartOutlined,
  HistoryOutlined,
  LogoutOutlined,
  UserOutlined,
  CheckSquareOutlined,
  SolutionOutlined,
  ScheduleOutlined,
  BellOutlined,
} from '@ant-design/icons';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { MobileExecutivePage } from '../pages/MobileExecutivePage';

const { Header, Sider, Content } = Layout;

export const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout, selectedFactoryId, setSelectedFactoryId } = useAuth();
  const [bellOpen, setBellOpen] = useState(false);
  const [navHovered, setNavHovered] = useState(false);
  const [isMobileScreen, setIsMobileScreen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 768 : false
  );
  const [forceDesktop, setForceDesktop] = useState(false);

  useEffect(() => {
    const onResize = () => setIsMobileScreen(window.innerWidth <= 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const { data: factories = [] } = useQuery({
    queryKey: ['factories-selector'],
    queryFn: async () => (await api.get('/masters/factories')).data,
  });

  const { data: notifDigest } = useQuery({
    queryKey: ['notifications-digest'],
    queryFn: async () => (await api.get('/notifications/digest')).data,
    staleTime: 60 * 1000,
  });
  const unreadCritical = Number(notifDigest?.kpis?.unreadCriticalCount) || 0;
  const unreadTotal = Number(notifDigest?.kpis?.unreadCount) || 0;

  const { data: extPending } = useQuery({
    queryKey: ['extensions-pending-count'],
    queryFn: async () => (await api.get('/extensions/pending-count')).data,
    staleTime: 30 * 1000,
  });
  const { data: otPending } = useQuery({
    queryKey: ['overtime-pending-count'],
    queryFn: async () => (await api.get('/overtime/pending-count')).data,
    staleTime: 30 * 1000,
  });
  const pendingApprovalsCount = (Number(extPending?.count) || 0) + (Number(otPending?.count) || 0);

  if (isMobileScreen && !forceDesktop) {
    return <MobileExecutivePage onSwitchToDesktop={() => setForceDesktop(true)} />;
  }

  const menuItems = [
    { key: '/', icon: <DashboardOutlined />, label: 'Dashboard' },
    { key: '/orders', icon: <ShoppingOutlined />, label: 'Orders' },
    { key: '/planning-management', icon: <SolutionOutlined />, label: 'Planning Mgmt' },
    { key: '/production', icon: <ScheduleOutlined />, label: 'Production' },
    { key: '/cutting-board', icon: <ScissorOutlined />, label: 'Cutting Board' },
    { key: '/masters', icon: <DatabaseOutlined />, label: 'Masters' },
    { key: '/readiness', icon: <SafetyCertificateOutlined />, label: '3M Check' },
    { key: '/ta-calendar', icon: <CalendarOutlined />, label: 'T&A' },
    { key: '/gantt', icon: <BarChartOutlined />, label: 'Planner Studio' },
    { key: '/actuals', icon: <CheckSquareOutlined />, label: 'Actuals' },
    { key: '/alerts', icon: <BellOutlined />, label: 'Alerts' },
    {
      key: '/approvals',
      icon: (
        <Badge count={pendingApprovalsCount} size="small" offset={[4, 0]}>
          <CheckSquareOutlined />
        </Badge>
      ),
      label: pendingApprovalsCount > 0 ? `Approvals (${pendingApprovalsCount})` : 'Approvals',
    },
    { key: '/history', icon: <HistoryOutlined />, label: 'History' },
    { key: '/reports', icon: <LineChartOutlined />, label: 'Reports' },
  ];

  return (
    <Layout style={{ minHeight: '100vh', background: '#F3F5F8' }}>
      {/* Clean Hover-Expand Left Sidebar (closed by default, opens on mouse hover) */}
      <Sider
        width={236}
        collapsedWidth={68}
        collapsed={!navHovered}
        trigger={null}
        onMouseEnter={() => setNavHovered(true)}
        onMouseLeave={() => setNavHovered(false)}
        style={{
          background: '#FFFFFF',
          borderRight: 0,
          boxShadow: '2px 0 16px rgba(15, 23, 42, 0.04)',
          position: 'sticky',
          top: 0,
          height: '100vh',
          overflowY: 'auto',
          overflowX: 'hidden',
          transition: 'all 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
          zIndex: 60,
        }}
      >
        <div
          onClick={() => navigate('/')}
          style={{
            padding: '16px 16px',
            borderBottom: '1px solid #F1F5F9',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            cursor: 'pointer',
          }}
        >
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 11,
              background: 'linear-gradient(135deg, #0F4C5C 0%, #197187 100%)',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: 13.5,
              flexShrink: 0,
              letterSpacing: '0.02em',
              boxShadow: '0 4px 10px rgba(15, 76, 92, 0.25)',
            }}
          >
            SP
          </div>
          {navHovered && (
            <div style={{ lineHeight: 1.2, overflow: 'hidden' }}>
              <Typography.Text
                strong
                style={{
                  fontSize: 14,
                  color: '#0F172A',
                  display: 'block',
                  whiteSpace: 'nowrap',
                  letterSpacing: '-0.01em',
                }}
              >
                Smart Planning
              </Typography.Text>
              <Typography.Text style={{ fontSize: 12, color: '#64748B', whiteSpace: 'nowrap' }}>
                Garment PPC Tool
              </Typography.Text>
            </div>
          )}
        </div>

        <Menu
          className="scandi-side-menu"
          mode="inline"
          selectedKeys={[location.pathname]}
          onClick={({ key }) => navigate(key)}
          items={menuItems}
          style={{ borderRight: 0, paddingTop: 10, paddingInline: 8, fontSize: 13 }}
        />
      </Sider>

      <Layout style={{ background: '#F3F5F8' }}>
        <Header
          style={{
            background: 'rgba(255, 255, 255, 0.92)',
            backdropFilter: 'blur(10px)',
            borderBottom: 0,
            boxShadow: '0 2px 14px rgba(15, 23, 42, 0.04)',
            padding: '0 24px',
            height: 64,
            lineHeight: '64px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            position: 'sticky',
            top: 0,
            zIndex: 50,
          }}
        >
          <Space size={10}>
            <Typography.Text style={{ fontSize: 13, color: '#64748B' }}>
              Factory
            </Typography.Text>
            <Select
              allowClear
              placeholder="All Factories"
              value={selectedFactoryId || undefined}
              onChange={(val) => setSelectedFactoryId(val || '')}
              style={{ width: 224 }}
              size="middle"
              options={factories.map((f: any) => ({
                value: f._id,
                label: `${f.code} — ${f.name}`,
              }))}
            />
          </Space>

          <Space size={14}>
            <Tooltip title={unreadCritical > 0 ? `${unreadCritical} critical alert(s)` : `${unreadTotal} unread alert(s)`}>
              <Badge count={unreadTotal} size="small" color={unreadCritical > 0 ? '#DC2626' : '#475569'}>
                <Button
                  icon={<BellOutlined />}
                  onClick={() => setBellOpen(true)}
                  aria-label="Open alerts and executive digest"
                />
              </Badge>
            </Tooltip>

            <Space size={8}>
              <Avatar
                size="small"
                icon={<UserOutlined />}
                style={{
                  backgroundColor: '#EFF6FF',
                  color: '#3B82F6',
                  border: '1px solid #BFDBFE',
                }}
              />
              <Typography.Text strong style={{ fontSize: 13, color: '#0F172A' }}>
                {user?.name}
              </Typography.Text>
              <Tag
                style={{
                  marginRight: 0,
                  background: '#F1F5F9',
                  borderColor: '#E2E8F0',
                  color: '#475569',
                  fontSize: 12,
                  borderRadius: 999,
                  paddingInline: 9,
                }}
              >
                {user?.role}
              </Tag>
            </Space>

            <Tooltip title="Sign out">
              <Button icon={<LogoutOutlined />} onClick={logout} size="middle" style={{ color: '#475569' }}>
                Logout
              </Button>
            </Tooltip>
          </Space>
        </Header>

        <Content style={{ padding: '16px 18px 24px', maxWidth: '100%', width: '100%', margin: '0 auto' }}>
          {children}
        </Content>
      </Layout>

      <Drawer
        open={bellOpen}
        onClose={() => setBellOpen(false)}
        width={420}
        title={`Alerts & Digest (${unreadTotal} unread)`}
        extra={
          <Button
            type="primary"
            size="small"
            onClick={() => {
              setBellOpen(false);
              navigate('/alerts');
            }}
          >
            Open Full Screen
          </Button>
        }
      >
        {(notifDigest?.alerts || []).length === 0 ? (
          <Empty description="No active alerts right now." />
        ) : (
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            {(notifDigest?.alerts || []).slice(0, 12).map((a: any) => (
              <div
                key={a.alertKey}
                onClick={() => {
                  setBellOpen(false);
                  navigate(a.modulePath || '/alerts');
                }}
                style={{
                  border: `1px solid ${a.severity === 'critical' ? '#FCA5A5' : '#CBD5E1'}`,
                  background: a.severity === 'critical' ? '#FEF2F2' : '#FFFFFF',
                  padding: '8px 10px',
                  cursor: 'pointer',
                  opacity: a.isRead ? 0.65 : 1,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 2 }}>
                  <strong style={{ color: a.severity === 'critical' ? '#991B1B' : '#111827' }}>{a.title}</strong>
                  <span style={{ color: '#64748B' }}>{a.moduleLabel}</span>
                </div>
                <div style={{ fontSize: 12, color: '#334155' }}>{a.message}</div>
              </div>
            ))}
          </Space>
        )}
      </Drawer>
    </Layout>
  );
};
