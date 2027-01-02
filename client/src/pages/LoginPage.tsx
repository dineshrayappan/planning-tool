import React, { useState } from 'react';
import { Card, Form, Input, Button, Typography, Space, Alert, Divider, Tag } from 'antd';
import { LockOutlined, MailOutlined, SettingOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../api';

const DEMO_USERS = [
  { role: 'Admin', email: 'admin@plantool.local' },
  { role: 'PPC Manager', email: 'manager@plantool.local' },
  { role: 'Planner', email: 'planner@plantool.local' },
  { role: 'Supervisor', email: 'supervisor@plantool.local' },
  { role: 'IE', email: 'ie@plantool.local' },
];

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showServerCfg, setShowServerCfg] = useState(false);
  const [serverUrl, setServerUrl] = useState(API_BASE_URL === '/api' ? '' : API_BASE_URL);

  const saveServerUrl = () => {
    const cleaned = serverUrl.trim().replace(/\/+$/, '');
    if (!cleaned) {
      window.localStorage.removeItem('spt_api_base');
    } else {
      const normalized = cleaned.endsWith('/api') ? cleaned : `${cleaned}/api`;
      window.localStorage.setItem('spt_api_base', normalized);
    }
    window.location.reload();
  };

  const onFinish = async (values: { email: string; password: string }) => {
    setError('');
    setSubmitting(true);
    try {
      await login(values.email, values.password);
      navigate('/');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not sign in. Please check your credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#F8FAFC',
        padding: 16,
      }}
    >
      <Card style={{ width: '100%', maxWidth: 420, borderRadius: 14, border: '1px solid #E2E8F0', boxShadow: '0 2px 12px rgba(15,23,42,0.03)' }}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 12,
              background: '#3B82F6',
              color: '#fff',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 20,
              fontWeight: 700,
              marginBottom: 12,
            }}
          >
            SP
          </div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            Smart Production Planning Tool
          </Typography.Title>
          <Typography.Text type="secondary">
            Garment Manufacturing PPC System — Sign in to continue
          </Typography.Text>
        </div>

        {error && <Alert type="error" message={error} showIcon style={{ marginBottom: 16 }} />}

        <Form form={form} layout="vertical" onFinish={onFinish} size="large">
          <Form.Item
            label="Email"
            name="email"
            rules={[{ required: true, message: 'Enter your email address' }]}
          >
            <Input prefix={<MailOutlined />} placeholder="manager@plantool.local" />
          </Form.Item>
          <Form.Item
            label="Password"
            name="password"
            rules={[{ required: true, message: 'Enter your password' }]}
          >
            <Input.Password prefix={<LockOutlined />} placeholder="Enter password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={submitting}>
            Sign In
          </Button>
        </Form>

        <Divider style={{ margin: '20px 0 12px' }}>Demo Accounts (password: password123)</Divider>
        <Space wrap style={{ width: '100%', justifyContent: 'center' }}>
          {DEMO_USERS.map((u) => (
            <Tag
              key={u.email}
              color="blue"
              style={{ cursor: 'pointer', padding: '4px 10px', fontSize: 13 }}
              onClick={() => form.setFieldsValue({ email: u.email, password: 'password123' })}
            >
              {u.role}
            </Tag>
          ))}
        </Space>

        <div style={{ textAlign: 'center', marginTop: 14 }}>
          <Button
            type="link"
            size="small"
            icon={<SettingOutlined />}
            style={{ color: '#64748B', fontSize: 12 }}
            onClick={() => setShowServerCfg((v) => !v)}
          >
            Server URL ({API_BASE_URL})
          </Button>
          {showServerCfg && (
            <div style={{ marginTop: 8, textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <Input
                size="small"
                placeholder="https://your-app.vercel.app/api"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
              />
              <Button size="small" type="primary" block onClick={saveServerUrl}>
                Save &amp; Connect
              </Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
};
