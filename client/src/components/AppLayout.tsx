import React from 'react';
import { Layout, Menu, Select, Space, Typography, Button, Tag, Avatar, Tooltip } from 'antd';
import {
  DashboardOutlined,
  ShoppingOutlined,
  DatabaseOutlined,
  SafetyCertificateOutlined,
  ScissorOutlined,
  AppstoreOutlined,
  CalendarOutlined,
  BarChartOutlined,
  LineChartOutlined,
  HistoryOutlined,
  HeatMapOutlined,
  LogoutOutlined,
  UserOutlined,
  CheckSquareOutlined,
  SolutionOutlined,
  ScheduleOutlined,
  FileExcelOutlined,
} from '@ant-design/icons';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

const { Header, Sider, Content } = Layout;

export const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout, selectedFactoryId, setSelectedFactoryId } = useAuth();

  const { data: factories = [] } = useQuery({
    queryKey: ['factories-selector'],
    queryFn: async () => (await api.get('/masters/factories')).data,
  });

  const menuItems = [
    { key: '/', icon: <DashboardOutlined />, label: 'Dashboard' },
    { key: '/orders', icon: <ShoppingOutlined />, label: 'Orders' },
    { key: '/planning-management', icon: <SolutionOutlined />, label: 'Planning Mgmt' },
    { key: '/production', icon: <ScheduleOutlined />, label: 'Production' },
    { key: '/cutting-board', icon: <ScissorOutlined />, label: 'Cutting Board' },
    { key: '/excel-sheet', icon: <FileExcelOutlined />, label: 'Excel Sheet' },
    { key: '/masters', icon: <DatabaseOutlined />, label: 'Masters' },
    { key: '/readiness', icon: <SafetyCertificateOutlined />, label: '4M Check' },
    { key: '/cutting', icon: <ScissorOutlined />, label: 'Cutting' },
    { key: '/sewing', icon: <AppstoreOutlined />, label: 'Sewing' },
    { key: '/ta-calendar', icon: <CalendarOutlined />, label: 'T&A' },
    { key: '/gantt', icon: <BarChartOutlined />, label: 'Planner Studio' },
    { key: '/heatmap', icon: <HeatMapOutlined />, label: 'Heatmap' },
    { key: '/actuals', icon: <CheckSquareOutlined />, label: 'Actuals' },
    { key: '/history', icon: <HistoryOutlined />, label: 'History' },
    { key: '/reports', icon: <LineChartOutlined />, label: 'Reports' },
  ];

  return (
    <Layout style={{ minHeight: '100vh', background: '#F8FAFC' }}>
      {/* Clean Minimal Scandinavian Left Sidebar */}
      <Sider
        width={228}
        breakpoint="lg"
        collapsedWidth="64"
        style={{
          background: '#FFFFFF',
          borderRight: '1px solid #E2E8F0',
          position: 'sticky',
          top: 0,
          height: '100vh',
          overflowY: 'auto',
        }}
      >
        <div
          onClick={() => navigate('/')}
          style={{
            padding: '18px 16px',
            borderBottom: '1px solid #EDF2F7',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            cursor: 'pointer',
          }}
        >
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 9,
              background: '#3B82F6',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 600,
              fontSize: 14,
              flexShrink: 0,
              letterSpacing: '0.02em',
            }}
          >
            SP
          </div>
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

      <Layout style={{ background: '#F8FAFC' }}>
        <Header
          style={{
            background: '#FFFFFF',
            borderBottom: '1px solid #E2E8F0',
            padding: '0 24px',
            height: 60,
            lineHeight: '60px',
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

        <Content style={{ padding: '24px 28px 40px', maxWidth: 1480, width: '100%', margin: '0 auto' }}>
          {children}
        </Content>
      </Layout>
    </Layout>
  );
};
