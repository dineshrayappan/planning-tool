import React, { useState } from 'react';
import { Card, Form, Input, Button, Typography, Space, Alert, Divider, Tag } from 'antd';
import { LockOutlined, MailOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const DEMO_USERS = [
  { role: 'Admin', email: 'admin@plantool.local' },
  { role: 'PPC Manager', email: 'manager@plantool.local' },
  { role: 'Planner', email: 'planner@plantool.local' },
  { role: 'Supervisor', email: 'supervisor@plantool.local' },
];

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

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
          <img
            src="/logo.jpg"
            alt="நூலர்ழி Logo"
            style={{
              width: '100%',
              maxWidth: 260,
              height: 'auto',
              objectFit: 'contain',
              display: 'block',
              margin: '0 auto 10px',
            }}
          />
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
      </Card>
    </div>
  );
};
