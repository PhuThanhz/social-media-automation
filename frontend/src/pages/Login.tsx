import { useState } from 'react';
import { Button, Checkbox, Flex, Form, Input, Modal, message } from 'antd';
import { KeyOutlined, LockOutlined, MailOutlined } from '@ant-design/icons';
import api from '../config/axios';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { authService } from '../services/auth.service';
import { useAuthStore } from '../store/authStore';
import type { LoginRequest } from '../types/auth';
import AuthLayout from '../components/layout/AuthLayout';
import { isTauri } from '../services/license.service';

// Bản Desktop đăng nhập bằng tên đăng nhập do chủ tài khoản cấp, không có đăng ký
const desktop = isTauri();

type LoginFormValues = LoginRequest & { remember: boolean };
type RecoverValues = { licenseKey: string; newPassword: string; confirm: string };

const Login = () => {
  const navigate = useNavigate();
  const setLogin = useAuthStore((state) => state.login);

  const loginMutation = useMutation({
    mutationFn: (data: LoginRequest) => authService.login(data),
    onSuccess: (data) => {
      setLogin(data.accessToken);
      message.success('Đăng nhập thành công!');
      navigate('/dashboard');
    },
    onError: () => message.error(desktop ? 'Tên đăng nhập hoặc mật khẩu chưa đúng, hoặc tài khoản đã bị khóa.' : 'Email hoặc mật khẩu chưa đúng. Vui lòng thử lại.'),
  });

  const [recoverOpen, setRecoverOpen] = useState(false);
  const [recoverForm] = Form.useForm<RecoverValues>();

  // Chủ quên mật khẩu: xác minh bằng License Key đang kích hoạt trên máy
  const recoverMutation = useMutation({
    mutationFn: async (v: RecoverValues) =>
      (await api.post<{ login: string; accessToken: string }>('/desktop/recover-owner', {
        licenseKey: v.licenseKey,
        newPassword: v.newPassword,
      })).data,
    onSuccess: (data) => {
      setLogin(data.accessToken);
      setRecoverOpen(false);
      message.success(`Đã đặt lại mật khẩu. Tên đăng nhập của bạn: ${data.login}`, 6);
      navigate('/dashboard');
    },
    onError: (e: { response?: { data?: { message?: string } } }) =>
      message.error(e.response?.data?.message || 'Không đặt lại được mật khẩu'),
  });

  const onFinish = (values: LoginFormValues) => {
    loginMutation.mutate({ email: values.email, password: values.password });
  };

  return (
    <AuthLayout
      title={desktop ? "Đăng nhập PhuSocial Pro" : "Đăng nhập"}
    >
      <Form<LoginFormValues>
        name="login_form"
        initialValues={{ remember: true }}
        onFinish={onFinish}
        size="large"
        layout="vertical"
        requiredMark={false}
        className="auth-simple-form"
      >
        <Form.Item
          label={<span className="auth-simple-label">{desktop ? 'Tên đăng nhập' : 'Email'}</span>}
          name="email"
          rules={desktop
            ? [{ required: true, message: 'Vui lòng nhập tên đăng nhập.' }]
            : [
              { required: true, message: 'Vui lòng nhập email.' },
              { type: 'email', message: 'Email chưa đúng định dạng.' },
            ]}
          style={{ marginBottom: 16 }}
        >
          <Input
            prefix={<MailOutlined className="auth-simple-input-icon" />}
            placeholder={desktop ? 'Tên đăng nhập' : 'name@company.com'}
            autoComplete={desktop ? 'username' : 'email'}
            className="auth-simple-input"
          />
        </Form.Item>

        <Form.Item
          label={<span className="auth-simple-label">Mật khẩu</span>}
          name="password"
          rules={[{ required: true, message: 'Vui lòng nhập mật khẩu.' }]}
          style={{ marginBottom: 16 }}
        >
          <Input.Password
            prefix={<LockOutlined className="auth-simple-input-icon" />}
            placeholder="Nhập mật khẩu"
            autoComplete="current-password"
            className="auth-simple-input"
          />
        </Form.Item>

        <Flex align="center" justify="space-between" className="auth-simple-row">
          <Form.Item name="remember" valuePropName="checked" noStyle>
            <Checkbox className="auth-simple-check">Ghi nhớ đăng nhập</Checkbox>
          </Form.Item>
          <a className="auth-simple-link" onClick={() => setRecoverOpen(true)}>
            Quên mật khẩu?
          </a>
        </Flex>

        <Form.Item style={{ marginBottom: 8, paddingTop: 8 }}>
          <Button
            type="primary"
            htmlType="submit"
            loading={loginMutation.isPending}
            block
            className="auth-simple-submit"
          >
            Đăng nhập
          </Button>
        </Form.Item>

        {!desktop && <div className="auth-simple-switch">
          Chưa có tài khoản?{' '}
          <Link to="/register" className="auth-simple-switch-link">
            Đăng ký ngay
          </Link>
        </div>}
      </Form>

      <Modal
        title="Quên mật khẩu"
        open={recoverOpen}
        onCancel={() => setRecoverOpen(false)}
        onOk={() => (desktop ? recoverForm.submit() : setRecoverOpen(false))}
        okText={desktop ? 'Đặt lại mật khẩu' : 'Đã hiểu'}
        cancelText="Huỷ"
        cancelButtonProps={desktop ? undefined : { style: { display: 'none' } }}
        confirmLoading={recoverMutation.isPending}
        destroyOnHidden
      >
        {!desktop ? (
          <p style={{ margin: '8px 0 4px', opacity: 0.8, lineHeight: 1.6 }}>
            Liên hệ quản trị viên PhuSocial để được đặt lại mật khẩu cho email của bạn.
          </p>
        ) : (<>
        <p style={{ marginBottom: 16, opacity: 0.8 }}>
          Chủ tài khoản: nhập License Key đang dùng trên máy này để đặt mật khẩu mới.
          Thành viên quên mật khẩu thì nhờ chủ tài khoản đặt lại trong mục Người dùng.
        </p>
        <Form<RecoverValues> form={recoverForm} layout="vertical" requiredMark={false} onFinish={(v) => recoverMutation.mutate(v)}>
          <Form.Item name="licenseKey" label="License Key" rules={[{ required: true, message: 'Vui lòng nhập License Key.' }]}>
            <Input prefix={<KeyOutlined />} placeholder="XXXX-XXXX-XXXX-XXXX" autoComplete="off" />
          </Form.Item>
          <Form.Item name="newPassword" label="Mật khẩu mới" rules={[{ required: true, min: 6, message: 'Mật khẩu tối thiểu 6 ký tự.' }]}>
            <Input.Password prefix={<LockOutlined />} autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            name="confirm"
            label="Nhập lại mật khẩu mới"
            dependencies={['newPassword']}
            rules={[
              { required: true, message: 'Vui lòng nhập lại mật khẩu.' },
              ({ getFieldValue }) => ({
                validator: (_, v) => (!v || v === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error('Mật khẩu nhập lại không khớp.'))),
              }),
            ]}
          >
            <Input.Password prefix={<LockOutlined />} autoComplete="new-password" />
          </Form.Item>
        </Form>
        </>)}
      </Modal>
    </AuthLayout>
  );
};

export default Login;
