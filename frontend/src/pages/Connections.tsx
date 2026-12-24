import { useState, useMemo, useCallback } from 'react';
import {
  Button,
  Dropdown,
  Table,
  Typography,
  Tag,
  Modal,
  Drawer,
  Form,
  Input,
  Select,
  App,
  InputNumber,
  Tooltip,
  Badge,
  Segmented,
  Divider,
  Flex,
  Collapse,
  Switch,
  Alert,
} from 'antd';
import {
  PlusOutlined,
  DeleteOutlined,
  FacebookOutlined,
  CheckCircleOutlined,
  WarningOutlined,
  EditOutlined,
  EyeOutlined,
  CopyOutlined,
  SyncOutlined,
  LinkOutlined,
  UserOutlined,
  SearchOutlined,
  SettingOutlined,
  ThunderboltOutlined,
  SafetyCertificateOutlined,
  LoginOutlined,
  MoreOutlined,
  FacebookFilled,
  DownOutlined,
  ApiOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../config/axios';
import TelegramBotPanel from '../components/connections/TelegramBotPanel';
import { useNavigate, useSearchParams } from 'react-router-dom';
import QuickUpdateCookieModal from '../components/modals/QuickUpdateCookieModal';
import FacebookBrowserLoginModal from '../components/modals/FacebookBrowserLoginModal';
import PageAvatarModal from '../components/modals/PageAvatarModal';
import PagePasteModal from '../components/modals/PagePasteModal';
import GraphPageImportModal from '../components/modals/GraphPageImportModal';
import Groups from './Groups';
import {
  FacebookCookies,
  INITIAL_FACEBOOK_COOKIES,
  parseAllFacebookCookies,
  buildCookieString,
  countCookies,
} from '@/utils/cookieHelper';
import AppTabs from '../components/common/AppTabs';

const { Text } = Typography;
const { Option } = Select;

export interface SocialAccount {
  id: number;
  platform: string;
  platformAccountId: string;
  pageName?: string;
  accountType?: string;
  createdAt: string;
  tokenStatus?: 'OK' | 'EXPIRING_SOON' | 'EXPIRED' | 'UNKNOWN';
  tokenExpiresAt?: string;
  tokenCheckedAt?: string;
  maxPostsPerDay?: number;
  accessToken?: string;
  backupAccountId?: number;
  groupHealthStatus?: string;
  fallbackGroupId?: number;
  proxyUrl?: string;
  userAgent?: string;
  postingIdentityAccountId?: number;
  paused?: boolean | null;
  graphPosting?: boolean | null;
  graphPageId?: string | null;
}

export interface FacebookPageAccess {
  id?: number;
  personalProfileId: string;
  profileName?: string;
  pageId: string;
  pageName: string;
  pageUrl?: string;
  avatarUrl?: string;
  verificationStatus: 'VERIFIED' | 'DISCOVERED' | 'NO_ACCESS' | 'SESSION_INVALID' | 'NOT_SEEN';
  verificationMessage?: string;
  active: boolean;
  firstSeenAt?: string;
  lastSeenAt?: string;
  lastVerifiedAt?: string;
  lastScanAt?: string;
  sources?: string[];
}

export interface FacebookPageScanResult {
  success: boolean;
  personalProfileId: string;
  profileName?: string;
  totalFound: number;
  verifiedCount: number;
  scanComplete: boolean;
  scannedAt: string;
  attemptedSources: string[];
  completedSources: string[];
  pages: FacebookPageAccess[];
}

const isPersonalCookieType = (accountType?: string) =>
  !accountType || accountType === 'PERSONAL_COOKIE' || accountType === 'PERSONAL_PROFILE_COOKIE';

// Tự động trích xuất đầy đủ tất cả các cột Cookie Facebook (c_user, xs, datr, sb, fr, wd, locale, vpd...)
export const smartExtractCookie = (rawInput?: string, defaultCUser: string = '') => {
  const parsed = parseAllFacebookCookies(rawInput || '', defaultCUser);
  return {
    cUser: parsed.cookies.cUser,
    xs: parsed.cookies.xs,
    sb: parsed.cookies.sb,
    datr: parsed.cookies.datr,
    fr: parsed.cookies.fr,
    wd: parsed.cookies.wd,
    cookies: parsed.cookies,
    isValid: parsed.isValid,
    normalized: parsed.fullCookie,
    fullCookie: parsed.fullCookie,
    hasDatrOrSb: parsed.hasSecuritySuite,
    count: parsed.count,
  };
};

// Tự động phân giải URL Facebook thành Page ID hoặc Vanity username
export const extractFacebookPageIdentifier = (input?: string): string => {
  if (!input) return '';
  const text = input.trim();
  const profileMatch = text.match(/profile\.php\?id=(\d+)/i);
  if (profileMatch) return profileMatch[1];
  const directIdMatch = text.match(/facebook\.com\/(\d+)(?:\/|\?|$)/i);
  if (directIdMatch) return directIdMatch[1];
  const vanityMatch = text.match(/facebook\.com\/([a-zA-Z0-9.]+)(?:\/|\?|$)/i);
  if (vanityMatch && !['groups', 'watch', 'reel', 'stories', 'photo', 'share', 'events'].includes(vanityMatch[1])) {
    return vanityMatch[1];
  }
  return text;
};

// Phân tách đầy đủ các cookie từ chuỗi accessToken
const parseCookieString = (accessToken?: string) => {
  if (!accessToken) return { cUser: '', xs: '', datr: '', sb: '', fr: '', wd: '', cookies: { ...INITIAL_FACEBOOK_COOKIES } };
  const extracted = smartExtractCookie(accessToken);
  return {
    cUser: extracted.cUser,
    xs: extracted.xs,
    datr: extracted.datr,
    sb: extracted.sb,
    fr: extracted.fr,
    wd: extracted.wd,
    cookies: extracted.cookies,
  };
};

const Connections = () => {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Search & Filter state
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OK' | 'CHECK' | 'EXPIRED' | 'PAUSED'>('ALL');
  const [cfgFilter, setCfgFilter] = useState<'ALL' | 'PROXY' | 'LIMIT' | 'BACKUP' | 'DEFAULT'>('ALL');
  const [sortBy, setSortBy] = useState<'ISSUE' | 'NAME' | 'NEWEST' | 'CHECKED'>('ISSUE');
  const [tablePage, setTablePage] = useState(1);
  const [tablePageSize, setTablePageSize] = useState(20);
  const [viaFilter, setViaFilter] = useState<string>('ALL');

  // Modals & Drawers state
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [quickCookieModalOpen, setQuickCookieModalOpen] = useState(false);
  const [quickCookieTargetId, setQuickCookieTargetId] = useState<number | undefined>(undefined);
  const [configDrawerAccount, setConfigDrawerAccount] = useState<SocialAccount | null>(null);
  const [viewingAccount, setViewingAccount] = useState<SocialAccount | null>(null);
  const [personalViaModalOpen, setPersonalViaModalOpen] = useState(false);
  const [rawCookieVia, setRawCookieVia] = useState('');
  const [isManualViaMode, setIsManualViaMode] = useState(false);
  // login = mở Chrome đăng nhập; audit / scanOnlyAccount = dùng cookie hiện tại để kiểm kê Page ngay.
  const [fbLoginModal, setFbLoginModal] = useState<{ account?: SocialAccount; scanOnlyAccount?: SocialAccount; mode?: 'login' | 'audit' } | null>(null);
  const [extensionModalOpen, setExtensionModalOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [graphImportOpen, setGraphImportOpen] = useState(false);

  const [checkingHealthId, setCheckingHealthId] = useState<number | null>(null);

  // Forms
  const [form] = Form.useForm();
  const [configForm] = Form.useForm();
  const [personalViaForm] = Form.useForm();

  // State & Watchers cho Modal Thêm Via phân tầng
  const [viaInputMode, setViaInputMode] = useState<'structured' | 'quick'>('quick');
  const watchedViaCUser = Form.useWatch('cUser', personalViaForm) || '';
  const watchedViaXs = Form.useWatch('xs', personalViaForm) || '';
  const watchedViaSecurity = Form.useWatch('securityCookies', personalViaForm) || '';

  const hasViaCUser = Boolean(watchedViaCUser && watchedViaCUser.trim().length >= 5);
  const hasViaXs = Boolean(watchedViaXs && watchedViaXs.trim().length >= 8);
  const hasViaSecurity = Boolean(
    (watchedViaSecurity && (watchedViaSecurity.includes('sb=') || watchedViaSecurity.includes('datr='))) ||
    (rawCookieVia && (rawCookieVia.includes('sb=') || rawCookieVia.includes('datr=')))
  );
  const viaCompletenessScore = (hasViaCUser ? 1 : 0) + (hasViaXs ? 1 : 0) + (hasViaSecurity ? 1 : 0);

  const tabParam = searchParams.get('tab');
  const activeTab = tabParam === 'groups' || tabParam === 'telegram' ? tabParam : 'accounts';

  // 1. Fetch danh sách tài khoản
  const { data: accounts, isLoading, isError, refetch: refetchAccounts } = useQuery({
    queryKey: ['socialAccounts'],
    queryFn: async () => {
      const response = await api.get('/connections');
      return response.data as SocialAccount[];
    },
  });

  // 2. Danh sách Nick Via cá nhân (Chỉ lọc tài khoản profile thật, loại bỏ Fanpage và Group)
  const personalVias = useMemo(() => {
    const uniqueVias = new Map<string, SocialAccount>();
    const isProfile = (a: SocialAccount) => a.platform === 'FACEBOOK_PROFILE' || a.accountType === 'PERSONAL_PROFILE_COOKIE';
    for (const account of accounts || []) {
      if (!isProfile(account) || account.platform === 'FACEBOOK_GROUP') continue;
      // UID thật của via = platformAccountId; cookie có thể bị ghi nhầm của nick khác → không gom 2 via làm 1
      const { cUser } = parseCookieString(account.accessToken);
      const uid = (account.platformAccountId?.match(/^\d+$/) ? account.platformAccountId : '') || cUser;
      if (!uid) continue;
      const existing = uniqueVias.get(uid);
      const shouldReplace = !existing || (existing.tokenStatus !== 'OK' && account.tokenStatus === 'OK') || (account.id > existing.id);
      if (shouldReplace) {
        uniqueVias.set(uid, account);
      }
    }
    return Array.from(uniqueVias.entries()).map(([cUser, account]) => ({ cUser, account }));
  }, [accounts]);

  // Via đang mang cookie của nick khác (c_user ≠ UID via) → mọi Page của via đó thực ra đăng bằng nick kia
  const mismatchedVias = useMemo(
    () => personalVias.filter(({ cUser, account }) => {
      const c = parseCookieString(account.accessToken).cUser;
      return !!c && c !== cUser;
    }).map(({ account }) => {
      const c = parseCookieString(account.accessToken).cUser;
      const owner = personalVias.find((v) => v.cUser === c)?.account.pageName;
      return { account, cookieOwner: owner || `UID ${c}` };
    }),
    [personalVias]
  );

  // Lookup map theo c_user để lấy tên hiển thị của via (O(1))
  const viaNameMap = useMemo(() => {
    const map = new Map<string, string>();
    personalVias.forEach(({ cUser, account }) => {
      const name = account.pageName?.trim();
      map.set(cUser, name && !name.toLowerCase().startsWith('via facebook #') ? name : `Via #${cUser}`);
    });
    return map;
  }, [personalVias]);

  // 3. Map chính xác từng Fanpage/kết nối con với Nick Via quản trị mẹ (ưu tiên postingIdentityAccountId tường minh)
  const followedViaById = useMemo(() => {
    const list = accounts || [];
    const isProfile = (a: SocialAccount) => a.platform === 'FACEBOOK_PROFILE' || a.accountType === 'PERSONAL_PROFILE_COOKIE';
    const byId = new Map(list.map((a) => [a.id, a]));
    const viaByCUser = new Map<string, SocialAccount>();
    personalVias.forEach(({ cUser, account }) => viaByCUser.set(cUser, account));

    const map = new Map<number, SocialAccount>();
    for (const acc of list) {
      if (isProfile(acc) || acc.platform === 'FACEBOOK_GROUP') continue;
      // Ưu tiên 1: postingIdentityAccountId tường minh
      if (acc.postingIdentityAccountId && byId.has(acc.postingIdentityAccountId)) {
        const parent = byId.get(acc.postingIdentityAccountId);
        if (parent && isProfile(parent)) {
          map.set(acc.id, parent);
          continue;
        }
      }
      // Ưu tiên 2: Khớp theo c_user của Via
      const ownCUser = parseCookieString(acc.accessToken).cUser;
      if (ownCUser && viaByCUser.has(ownCUser)) {
        map.set(acc.id, viaByCUser.get(ownCUser)!);
      }
    }
    return map;
  }, [accounts, personalVias]);

  // c_user của Via mà kết nối này thực sự đi theo
  const viaCUserOf = useCallback(
    (acc: SocialAccount) => {
      const via = followedViaById.get(acc.id);
      if (via) {
        const viaCUser = (via.platformAccountId?.match(/^\d+$/) ? via.platformAccountId : '') || parseCookieString(via.accessToken).cUser;
        if (viaCUser) return viaCUser;
      }
      return parseCookieString(acc.accessToken).cUser;
    },
    [followedViaById]
  );

  // Trạng thái hiển thị: Page đi theo Via thì sống/chết đồng bộ theo Via
  const withEffectiveStatus = useCallback(
    (acc: SocialAccount): SocialAccount => {
      const via = followedViaById.get(acc.id);
      if (via && (via.tokenStatus === 'EXPIRED' || acc.tokenStatus === 'EXPIRED')) {
        return { ...acc, tokenStatus: 'EXPIRED' };
      }
      if (via && via.tokenStatus === 'OK') {
        return { ...acc, tokenStatus: 'OK' };
      }
      return acc;
    },
    [followedViaById]
  );

  // Danh sách Fanpage / Trang (loại bỏ Profile cá nhân và Group)
  const publishableAccounts = useMemo(
    () => (accounts || []).filter((a) => a.platform !== 'FACEBOOK_PROFILE' && a.platform !== 'FACEBOOK_GROUP').map(withEffectiveStatus),
    [accounts, withEffectiveStatus]
  );

  const groupCount = useMemo(
    () => (accounts || []).filter((a) => a.platform === 'FACEBOOK_GROUP').length,
    [accounts]
  );

  // Danh sách các tài khoản hết hạn cookie (chỉ tính Fanpage và Via cá nhân, Group không có cookie)
  const expiredAccounts = useMemo(
    () =>
      (accounts || [])
        .map(withEffectiveStatus)
        .filter(
          (a) =>
            a.platform !== 'FACEBOOK_GROUP' &&
            isPersonalCookieType(a.accountType) &&
            a.tokenStatus === 'EXPIRED'
        ),
    [accounts, withEffectiveStatus]
  );

  // GOM NHÓM: Phân chia chính xác Fanpage nào thuộc Via nào
  const viaGroupedData = useMemo(() => {
    const map = new Map<string, SocialAccount[]>();
    const independent: SocialAccount[] = [];

    personalVias.forEach(({ cUser }) => {
      map.set(cUser, []);
    });

    for (const acc of publishableAccounts) {
      const cUser = viaCUserOf(acc);
      if (cUser && map.has(cUser)) {
        map.get(cUser)!.push(acc);
      } else {
        independent.push(acc);
      }
    }

    return {
      viaGroups: personalVias.map(({ cUser, account }) => ({
        cUser,
        viaAccount: account,
        viaName: viaNameMap.get(cUser) || `Via #${cUser}`,
        pages: map.get(cUser) || [],
      })),
      independentPages: independent,
    };
  }, [personalVias, publishableAccounts, viaNameMap, viaCUserOf]);

  // Mutations
  const addPersonalViaMutation = useMutation({
    mutationFn: async (values: { profileLabel?: string; cUser: string; xs: string; fullCookie?: string; proxyUrl?: string }) => {
      const cUser = values.cUser.trim();
      const accessToken = (values.fullCookie && values.fullCookie.includes(';'))
        ? values.fullCookie.trim()
        : `c_user=${cUser}; xs=${values.xs.trim()}`;
      const response = await api.post('/connections', {
        platform: 'FACEBOOK_PROFILE',
        platformAccountId: cUser,
        pageName: values.profileLabel?.trim() || `Via Facebook #${cUser}`,
        accountType: 'PERSONAL_PROFILE_COOKIE',
        accessToken,
        proxyUrl: values.proxyUrl?.trim() || undefined,
        tokenStatus: 'OK',
        tokenCheckedAt: new Date().toISOString(),
      });
      return response.data as SocialAccount;
    },
    onSuccess: (via) => {
      message.success('Đã lưu VIA. Đang mở kiểm kê Page.');
      personalViaForm.resetFields();
      setPersonalViaModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ['socialAccounts'] });
      setFbLoginModal({ account: via, mode: 'audit' });
    },
    onError: (error: any) => {
      const detail = error?.response?.data?.detail || error?.response?.data?.message || error?.message;
      message.error(detail || 'Không thể lưu Via cá nhân.');
    },
  });

  const addMutation = useMutation({
    mutationFn: async (values: any) => {
      const response = await api.post('/connections', values);
      return response.data;
    },
    onSuccess: () => {
      message.success('Thêm Fanpage kết nối thành công!');
      setIsModalVisible(false);
      form.resetFields();
      queryClient.invalidateQueries({ queryKey: ['socialAccounts'] });
    },
    onError: () => {
      message.error('Lỗi khi thêm kết nối Fanpage!');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/connections/${id}`);
    },
    onSuccess: () => {
      message.success('Đã xóa kết nối thành công!');
      queryClient.invalidateQueries({ queryKey: ['socialAccounts'] });
    },
    onError: (err: any) => {
      message.error(err?.response?.data?.message || 'Không thể xóa kết nối này! Vui lòng thử lại.');
    },
  });

  // Mutation lưu cấu hình tài khoản từ Drawer
  const saveConfigMutation = useMutation({
    mutationFn: async ({ id, payload }: { id: number; payload: Partial<SocialAccount> }) => {
      const response = await api.put(`/connections/${id}`, payload);
      return response.data;
    },
    onSuccess: () => {
      message.success('Đã lưu cấu hình tài khoản thành công!');
      setConfigDrawerAccount(null);
      configForm.resetFields();
      queryClient.invalidateQueries({ queryKey: ['socialAccounts'] });
    },
    onError: (err: any) => {
      message.error(err?.response?.data?.message || 'Lỗi khi lưu cấu hình');
    },
  });

  // Tạm dừng / chạy lại cả nick (mọi kết nối cùng c_user) — scheduler bỏ qua bài của nick đang dừng
  const pauseMutation = useMutation({
    mutationFn: async ({ id, paused }: { id: number; paused: boolean }) =>
      (await api.put(`/connections/${id}/pause`, { paused, wholeNick: true })).data as { accounts: string[]; paused: boolean },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['socialAccounts'] });
      message.success(`${data.paused ? 'Đã tạm dừng' : 'Đã chạy lại'} ${data.accounts?.length || 0} kết nối`);
    },
    onError: (err: any) => {
      message.error(err?.response?.data?.message || 'Không đổi được trạng thái nick');
    },
  });

  // Bật/tắt đăng tường page qua Graph API (token cùng page) cho kết nối cookie — nhóm vẫn đăng bằng cookie
  const graphPostingMutation = useMutation({
    mutationFn: async ({ id, enabled }: { id: number; enabled: boolean }) =>
      (await api.put(`/connections/${id}/graph-posting`, { enabled })).data as { graphPosting: boolean },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['socialAccounts'] });
      message.success(data.graphPosting ? 'Tường page sẽ đăng qua Graph API' : 'Tường page quay về đăng bằng cookie');
    },
    onError: (err: any) => {
      message.error(err?.response?.data?.message || 'Không đổi được cách đăng');
    },
  });

  // Page ID → kết nối PAGE_TOKEN còn dùng được (để hiện công tắc Graph API trên dòng cookie cùng page)
  const graphTokenByPageId = useMemo(() => {
    const m = new Map<string, SocialAccount>();
    (accounts as SocialAccount[] | undefined)?.forEach((a) => {
      if (a.accountType === 'PAGE_TOKEN' && a.tokenStatus !== 'EXPIRED') m.set(a.platformAccountId, a);
    });
    return m;
  }, [accounts]);

  // Mutation kiểm tra trạng thái Cookie trực tiếp (Live Health Check)
  const checkHealthMutation = useMutation({
    mutationFn: async (accountId: number) => {
      setCheckingHealthId(accountId);
      const res = await api.post(`/connections/${accountId}/check-cookie-health`);
      return res.data;
    },
    onSuccess: (data) => {
      setCheckingHealthId(null);
      queryClient.invalidateQueries({ queryKey: ['socialAccounts'] });
      if (data?.status === 'OK') {
        message.success(data?.message || 'Cookie đang hoạt động rất tốt!');
      } else {
        message.warning(data?.message || 'Cookie hết hạn hoặc không hợp lệ!');
      }
    },
    onError: (err: any) => {
      setCheckingHealthId(null);
      message.error(err?.response?.data?.message || 'Không thể kiểm tra cookie lúc này.');
    },
  });

  const openConfigDrawer = (record: SocialAccount) => {
    setConfigDrawerAccount(record);
    const parsed = parseCookieString(record.accessToken);
    configForm.setFieldsValue({
      pageName: record.pageName || '',
      platformAccountId: record.platformAccountId || '',
      cUser: parsed.cUser,
      xs: parsed.xs,
      datr: parsed.datr,
      sb: parsed.sb,
      fr: parsed.fr,
      wd: parsed.wd,
      locale: parsed.cookies.locale,
      vpd: parsed.cookies.vpd,
      dpr: parsed.cookies.dpr,
      extraCookies: buildCookieString({
        ...parsed.cookies,
        cUser: '',
        xs: '',
        datr: '',
        sb: '',
        fr: '',
        wd: '',
        locale: '',
        vpd: '',
        dpr: '',
      }),
      accessToken: record.accessToken || '',
      maxPostsPerDay: record.maxPostsPerDay ?? null,
      backupAccountId: record.backupAccountId || undefined,
      postingIdentityAccountId: record.postingIdentityAccountId || undefined,
      proxyUrl: record.proxyUrl || '',
    });
  };

  // Options tài khoản dự phòng
  const backupOptions = useMemo(() => {
    return publishableAccounts.map((a) => ({
      value: a.id,
      label: `${a.pageName || a.platformAccountId} (${a.platformAccountId})`,
    }));
  }, [publishableAccounts]);

  const hasMixedMethods = publishableAccounts.some((a) => !isPersonalCookieType(a.accountType));

  const tabsBar = (
    <AppTabs<'accounts' | 'groups' | 'telegram'>
      className="conn-seg"
      ariaLabel="Loại kết nối"
      value={activeTab}
      onChange={(key) => setSearchParams(key === 'accounts' ? {} : { tab: key })}
      items={[
        { value: 'accounts', label: 'Via & Fanpage', count: publishableAccounts.length },
        { value: 'groups', label: 'Nhóm Facebook', count: groupCount },
        { value: 'telegram', label: 'Telegram bot' },
      ]}
    />
  );

  if (activeTab === 'telegram') {
    return (
      <div className="app-page space-y-4">
        {tabsBar}
        <TelegramBotPanel />
      </div>
    );
  }

  if (activeTab === 'groups') {
    return (
      <div className="app-page space-y-4">
        {tabsBar}
        <Groups />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="app-page space-y-4">
        {tabsBar}
        <Alert
          type="error"
          showIcon
          message="Không tải được danh sách kết nối"
          description="Phiên đăng nhập có thể đã hết hạn hoặc backend chưa sẵn sàng. Dữ liệu kết nối không bị xóa."
          action={<Button onClick={() => refetchAccounts()}>Thử lại</Button>}
        />
      </div>
    );
  }

  return (
    <div className="app-page space-y-4">
      {tabsBar}

      {(() => {
        const q = searchText.trim().toLowerCase();
        const baseRows = publishableAccounts.filter((acc) => {
          const cUser = viaCUserOf(acc);
          if (viaFilter === 'NONE' && cUser) return false;
          if (viaFilter !== 'ALL' && viaFilter !== 'NONE' && cUser !== viaFilter) return false;
          if (cfgFilter === 'PROXY' && !acc.proxyUrl) return false;
          if (cfgFilter === 'LIMIT' && !acc.maxPostsPerDay) return false;
          if (cfgFilter === 'BACKUP' && !acc.backupAccountId) return false;
          if (cfgFilter === 'DEFAULT' && (acc.proxyUrl || acc.maxPostsPerDay || acc.backupAccountId)) return false;
          if (!q) return true;
          return (
            (acc.pageName || '').toLowerCase().includes(q) ||
            (acc.platformAccountId || '').toLowerCase().includes(q) ||
            (!!cUser && cUser.includes(q)) ||
            !!viaNameMap.get(cUser)?.toLowerCase().includes(q)
          );
        });
        const staleCheck = (a: SocialAccount) =>
          !a.tokenCheckedAt || Date.now() - new Date(a.tokenCheckedAt).getTime() > 24 * 3600 * 1000;
        const needsCheck = (a: SocialAccount) =>
          a.tokenStatus === 'EXPIRING_SOON' || a.tokenStatus === 'UNKNOWN' || !a.tokenStatus || (a.tokenStatus === 'OK' && staleCheck(a));
        const statusCounts = {
          ALL: baseRows.length,
          OK: baseRows.filter((a) => a.tokenStatus === 'OK' && !a.paused).length,
          CHECK: baseRows.filter(needsCheck).length,
          EXPIRED: baseRows.filter((a) => a.tokenStatus === 'EXPIRED').length,
          PAUSED: baseRows.filter((a) => !!a.paused).length,
        };
        const issueRank = (a: SocialAccount) =>
          a.tokenStatus === 'EXPIRED' ? 0 : a.paused ? 1 : needsCheck(a) ? 2 : 3;
        const rows = baseRows
          .filter((a) =>
            statusFilter === 'ALL'
              ? true
              : statusFilter === 'OK'
              ? a.tokenStatus === 'OK' && !a.paused
              : statusFilter === 'CHECK'
              ? needsCheck(a)
              : statusFilter === 'EXPIRED'
              ? a.tokenStatus === 'EXPIRED'
              : !!a.paused,
          )
          .slice()
          .sort((a, b) => {
            const byName = (a.pageName || a.platformAccountId).localeCompare(b.pageName || b.platformAccountId, 'vi');
            if (sortBy === 'NAME') return byName;
            if (sortBy === 'NEWEST') return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
            if (sortBy === 'CHECKED') {
              const ta = a.tokenCheckedAt ? new Date(a.tokenCheckedAt).getTime() : 0;
              const tb = b.tokenCheckedAt ? new Date(b.tokenCheckedAt).getTime() : 0;
              return ta - tb;
            }
            return issueRank(a) - issueRank(b) || byName;
          });
        const filtersActive =
          !!q || viaFilter !== 'ALL' || statusFilter !== 'ALL' || cfgFilter !== 'ALL' || sortBy !== 'ISSUE';
        const selectedVia = viaGroupedData.viaGroups.find((g) => g.cUser === viaFilter);
        // Cookie thuộc về Via: báo một dòng cho mỗi Via, không lặp lại ở từng page
        const expiredViaGroups = viaGroupedData.viaGroups.filter((g) => g.viaAccount.tokenStatus === 'EXPIRED');
        const expiredCUsers = new Set(expiredViaGroups.map((g) => g.cUser));
        const coveredByVia = (a: SocialAccount) =>
          expiredCUsers.has(viaCUserOf(a) || '') || expiredViaGroups.some((g) => g.viaAccount.id === a.id);
        const otherExpired = expiredAccounts.filter((a) => !coveredByVia(a)).length;
        // Page còn đường đăng = còn một via khác sống. Via hết cookie mà page nào cũng còn đường khác thì khỏi báo.
        const alivePages = new Set(publishableAccounts.filter((a) => a.tokenStatus === 'OK' && !a.paused).map((a) => a.platformAccountId));
        const cookieAlerts = expiredViaGroups
          .map((g) => ({ ...g, stuck: g.pages.filter((x) => !alivePages.has(x.platformAccountId)) }))
          .filter((g) => g.stuck.length > 0);
        const openQuickCookie = (id: number) => {
          setQuickCookieTargetId(id);
          setQuickCookieModalOpen(true);
        };
        const confirmDelete = (acc: SocialAccount, isVia = false) =>
          Modal.confirm({
            title: isVia ? 'Xóa Via này?' : 'Xóa Fanpage này?',
            content: isVia
              ? `Xóa Via "${viaNameMap.get(viaFilter) || acc.platformAccountId}"? Các Page thuộc Via vẫn giữ nguyên.`
              : `Xóa "${acc.pageName || acc.platformAccountId}"?`,
            okText: 'Xóa',
            okButtonProps: { danger: true },
            cancelText: 'Hủy',
            onOk: () => {
              deleteMutation.mutate(acc.id);
              if (isVia) setViaFilter('ALL');
            },
          });

        const statusCell = (acc: SocialAccount) => {
          const st = acc.tokenStatus || 'UNKNOWN';
          const label =
            st === 'OK' ? 'Hoạt động' : st === 'EXPIRED' ? 'Hết cookie' : st === 'EXPIRING_SOON' ? 'Sắp hết hạn' : 'Chưa kiểm tra';
          return (
            <div className="cb-status-cell">
              <span className={`cb-status cb-status-${st.toLowerCase()}`}>
                <span className="cb-dot" />
                {label}
              </span>
              {acc.paused && <span className="cb-status cb-status-paused"><span className="cb-dot" />Tạm dừng</span>}
              {acc.accountType === 'PERSONAL_COOKIE' && acc.platform === 'FACEBOOK_PAGE'
                && (graphTokenByPageId.has(acc.graphPageId || acc.platformAccountId) || acc.graphPosting) && (
                <Tooltip title="Bật: bài lên tường page đi qua Graph API (không mở trình duyệt, token lỗi thì tự quay về cookie). Đăng nhóm vẫn bằng cookie.">
                  <label className="cb-graph-toggle">
                    <Switch
                      size="small"
                      checked={!!acc.graphPosting}
                      loading={graphPostingMutation.isPending && graphPostingMutation.variables?.id === acc.id}
                      onChange={(enabled) => graphPostingMutation.mutate({ id: acc.id, enabled })}
                    />
                    <span>Graph API</span>
                  </label>
                </Tooltip>
              )}
              {st === 'EXPIRED' && isPersonalCookieType(acc.accountType) && !coveredByVia(acc) && (
                <Button type="link" size="small" onClick={() => openQuickCookie(followedViaById.get(acc.id)?.id ?? acc.id)}>
                  Đổi cookie
                </Button>
              )}
            </div>
          );
        };

        const columns = [
          {
            title: 'Fanpage / Kênh',
            key: 'page',
            render: (_: unknown, acc: SocialAccount) => (
              <div className="cb-page">
                <span className={`cb-page-ic ${acc.platform === 'THREADS' ? 'is-threads' : ''}`}>
                  {acc.platform === 'THREADS' ? '@' : <FacebookFilled />}
                </span>
                <div className="cb-page-main">
                  <div className="cb-page-name">
                    <span title={acc.pageName || acc.platformAccountId}>{acc.pageName || acc.platformAccountId}</span>
                    {(acc.platform === 'FACEBOOK_PAGE' || acc.platform === 'FACEBOOK') && (
                      <a href={`https://facebook.com/${acc.platformAccountId}`} target="_blank" rel="noreferrer" title="Mở trên Facebook">
                        <LinkOutlined />
                      </a>
                    )}
                  </div>
                  <button
                    type="button"
                    className="cb-page-id"
                    title="Sao chép ID"
                    onClick={() => {
                      navigator.clipboard.writeText(acc.platformAccountId);
                      message.success('Đã sao chép ID');
                    }}
                  >
                    {acc.platformAccountId} <CopyOutlined />
                  </button>
                </div>
              </div>
            ),
          },
          {
            title: 'Thuộc Via',
            key: 'via',
            width: 210,
            render: (_: unknown, acc: SocialAccount) => {
              const cUser = viaCUserOf(acc);
              if (!cUser) return <span className="cb-muted">Không thuộc Via</span>;
              return (
                <button type="button" className="cb-via-link" title="Lọc theo Via này" onClick={() => setViaFilter(cUser)}>
                  {viaNameMap.get(cUser) || `Via #${cUser}`}
                </button>
              );
            },
          },
          {
            title: 'Trạng thái',
            key: 'status',
            width: 190,
            render: (_: unknown, acc: SocialAccount) => statusCell(acc),
          },
          {
            title: 'Tùy chỉnh',
            key: 'custom',
            width: 220,
            render: (_: unknown, acc: SocialAccount) => {
              const backupAcc = publishableAccounts.find((a) => a.id === acc.backupAccountId);
              const parts: string[] = [];
              if (acc.maxPostsPerDay) parts.push(`${acc.maxPostsPerDay} bài/ngày`);
              if (backupAcc) parts.push(`Dự phòng: ${backupAcc.pageName || backupAcc.platformAccountId}`);
              if (acc.proxyUrl) parts.push(`Proxy: ${acc.proxyUrl}`);
              return parts.length ? (
                <div className="cb-custom">{parts.map((p) => <span key={p} title={p}>{p}</span>)}</div>
              ) : (
                <span className="cb-muted">Mặc định</span>
              );
            },
          },
          {
            title: '',
            key: 'actions',
            width: 150,
            align: 'right' as const,
            render: (_: unknown, acc: SocialAccount) => (
              <div className="cb-actions">
                {isPersonalCookieType(acc.accountType) && (
                  <Tooltip title="Kiểm tra cookie">
                    <Button icon={checkingHealthId === acc.id ? <SyncOutlined spin /> : <SafetyCertificateOutlined />} disabled={checkingHealthId === acc.id} onClick={() => checkHealthMutation.mutate(acc.id)} />
                  </Tooltip>
                )}
                <Tooltip title="Cấu hình">
                  <Button icon={<SettingOutlined />} onClick={() => openConfigDrawer(acc)} />
                </Tooltip>
                <Tooltip title="Xem cookie / token">
                  <Button icon={<EyeOutlined />} onClick={() => setViewingAccount(acc)} />
                </Tooltip>
                <Tooltip title="Xóa kết nối">
                  <Button danger icon={<DeleteOutlined />} onClick={() => confirmDelete(acc)} />
                </Tooltip>
              </div>
            ),
          },
        ];

        return (
          <div className="cb-board">
            {(cookieAlerts.length > 0 || otherExpired > 0) && (
              <div className="cb-cookie">
                {cookieAlerts.map((g) => (
                    <div key={g.cUser} className="cb-cookie-row">
                      <i />
                      <span><b>{g.viaName}</b> hết cookie, {g.stuck.length === 1 ? `${g.stuck[0].pageName || '1 page'} chưa đăng được` : `${g.stuck.length} page chưa đăng được`}</span>
                      <Button type="text" size="small" onClick={() => { setViaFilter(g.cUser); setTablePage(1); }}>Xem page</Button>
                      <Button size="small" onClick={() => openQuickCookie(g.viaAccount.id)}>Cập nhật</Button>
                    </div>
                ))}
                {otherExpired > 0 && (
                  <div className="cb-cookie-row">
                    <i />
                    <span>{otherExpired} kết nối khác hết cookie</span>
                    <Button size="small" onClick={() => { setStatusFilter('EXPIRED'); setTablePage(1); }}>Xem</Button>
                  </div>
                )}
              </div>
            )}

            {mismatchedVias.map(({ account, cookieOwner }) => (
              <div key={account.id} className="cb-alert">
                <span className="cb-dot" />
                <span className="cb-alert-text">
                  <b>Via {account.pageName} đang mang cookie của nick {cookieOwner}</b> — các Page của {account.pageName} đang đăng bằng nick {cookieOwner}.
                  Mở trình duyệt đăng nhập đúng nick {account.pageName}, bấm extension ToolZutter → Đồng bộ nick này để khôi phục.
                </span>
                <Button onClick={() => setFbLoginModal({})}>Đồng bộ lại</Button>
              </div>
            ))}

            <div className="cb-head">
              <div>
                <div className="cb-eyebrow">Via & Fanpage</div>
                <div className="cb-title">
                  {personalVias.length} Via · {publishableAccounts.length} Fanpage
                </div>
              </div>
              <div className="cb-head-actions">
                <Dropdown
                  trigger={['click']}
                  placement="bottomRight"
                  menu={{
                    items: [
                      { key: 'ext', icon: <ThunderboltOutlined />, label: 'Đồng bộ 1-Chạm (Extension)', onClick: () => setExtensionModalOpen(true) },
                      { key: 'via', icon: <UserOutlined />, label: 'Thêm Via cá nhân (dán cookie)', onClick: () => setPersonalViaModalOpen(true) },
                      { key: 'graph', icon: <ApiOutlined />, label: 'Kết nối hàng loạt Fanpage (Graph API)', onClick: () => setGraphImportOpen(true) },
                      { key: 'avatar', icon: <ApiOutlined />, label: 'Đổi avatar Fanpage (Graph API)', onClick: () => setAvatarOpen(true) },
                      { key: 'pastePages', icon: <PlusOutlined />, label: 'Dán nhanh Fanpage hàng loạt (Từ Excel)', onClick: () => setPasteOpen(true) },
                      { key: 'page', icon: <PlusOutlined />, label: 'Thêm Fanpage thủ công (Page ID / Link)', onClick: () => setIsModalVisible(true) },
                    ],
                  }}
                >
                  <Button>
                    Thêm khác <DownOutlined />
                  </Button>
                </Dropdown>
                <Button type="primary" onClick={() => setFbLoginModal({})}>
                  <PlusOutlined /> Thêm nick Facebook
                </Button>
              </div>
            </div>

            <div className="cb-toolbar">
              <Input
                prefix={<SearchOutlined />}
                placeholder="Tìm tên Page, ID, UID hoặc tên Via…"
                value={searchText}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  setTablePage(1);
                }}
                allowClear
                className="cb-search"
              />
              <Select
                value={viaFilter}
                onChange={(v) => {
                  setViaFilter(v);
                  setTablePage(1);
                }}
                className="cb-via-select"
                popupMatchSelectWidth={false}
                showSearch
                optionFilterProp="label"
                options={[
                  { value: 'ALL', label: `Tất cả Via (${publishableAccounts.length} Page)` },
                  ...viaGroupedData.viaGroups.map((g) => ({
                    value: g.cUser,
                    label: `${g.viaName} · ${g.pages.length} Page${g.viaAccount.tokenStatus === 'EXPIRED' ? ' · hết hạn' : ''}`,
                  })),
                  ...(viaGroupedData.independentPages.length > 0
                    ? [{ value: 'NONE', label: `Không thuộc Via (${viaGroupedData.independentPages.length})` }]
                    : []),
                ]}
              />
              <Select
                value={cfgFilter}
                onChange={(v) => {
                  setCfgFilter(v);
                  setTablePage(1);
                }}
                className="cb-filter"
                popupMatchSelectWidth={false}
                options={[
                  { value: 'ALL', label: 'Mọi cấu hình' },
                  { value: 'PROXY', label: 'Có proxy riêng' },
                  { value: 'LIMIT', label: 'Có giới hạn bài/ngày' },
                  { value: 'BACKUP', label: 'Có Page dự phòng' },
                  { value: 'DEFAULT', label: 'Cấu hình mặc định' },
                ]}
              />
              <Select
                value={sortBy}
                onChange={setSortBy}
                className="cb-filter"
                popupMatchSelectWidth={false}
                prefix={<span className="cb-filter-prefix">Sắp xếp</span>}
                options={[
                  { value: 'ISSUE', label: 'Lỗi lên trước' },
                  { value: 'NAME', label: 'Tên A–Z' },
                  { value: 'NEWEST', label: 'Mới thêm' },
                  { value: 'CHECKED', label: 'Lâu chưa kiểm tra' },
                ]}
              />
              {filtersActive && (
                <Button type="link" size="small" onClick={() => {
 setSearchText('');
 setViaFilter('ALL');
 setStatusFilter('ALL');
 setCfgFilter('ALL');
 setSortBy('ISSUE');
 setTablePage(1);
 }}>
                  Xóa lọc
                </Button>
              )}
              <AppTabs<typeof statusFilter>
                className="cb-tabs"
                ariaLabel="Lọc theo trạng thái"
                value={statusFilter}
                onChange={(key) => {
                  setStatusFilter(key);
                  setTablePage(1);
                }}
                items={[
                  { value: 'ALL', label: 'Tất cả', count: statusCounts.ALL },
                  { value: 'OK', label: 'Hoạt động', count: statusCounts.OK },
                  { value: 'CHECK', label: 'Cần kiểm tra', count: statusCounts.CHECK },
                  { value: 'EXPIRED', label: 'Hết hạn', count: statusCounts.EXPIRED, tone: statusCounts.EXPIRED > 0 ? 'error' : 'default' },
                  { value: 'PAUSED', label: 'Tạm dừng', count: statusCounts.PAUSED },
                ]}
              />
            </div>

            {selectedVia && (
              <div className={`cb-via-bar ${selectedVia.viaAccount.tokenStatus === 'EXPIRED' ? 'is-expired' : ''}`}>
                <div className="cb-via-info">
                  <span className="cb-via-avatar"><UserOutlined /></span>
                  <div>
                    <div className="cb-via-name">
                      {selectedVia.viaName}
                      {statusCell(selectedVia.viaAccount)}
                    </div>
                    <div className="cb-via-meta">
                      UID {selectedVia.cUser} · {selectedVia.pages.length} Page
                      {selectedVia.viaAccount.tokenCheckedAt &&
                        ` · kiểm tra lúc ${new Date(selectedVia.viaAccount.tokenCheckedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`}
                      {selectedVia.viaAccount.proxyUrl && ` · Proxy ${selectedVia.viaAccount.proxyUrl}`}
                    </div>
                  </div>
                </div>
                <div className="cb-via-actions">
                  <Button onClick={() => navigate(`/dashboard/playwright?tab=calendar&via=${selectedVia.viaAccount.id}`)}>
                    Xem lịch
                  </Button>
                  <Button onClick={() => setFbLoginModal({ account: selectedVia.viaAccount, mode: 'audit' })}>
                    Kiểm kê Page
                  </Button>
                  <Button type={selectedVia.viaAccount.tokenStatus === 'EXPIRED' ? 'primary' : 'default'} onClick={() => openQuickCookie(selectedVia.viaAccount.id)}>
                    Cập nhật cookie
                  </Button>
                  <Button disabled={pauseMutation.isPending && pauseMutation.variables?.id === selectedVia.viaAccount.id}
 onClick={() => pauseMutation.mutate({ id: selectedVia.viaAccount.id, paused: !selectedVia.viaAccount.paused })}>
                    {selectedVia.viaAccount.paused ? 'Chạy lại' : 'Tạm dừng'}
                  </Button>
                  <Dropdown
                    trigger={['click']}
                    placement="bottomRight"
                    menu={{
                      items: [
                        { key: 'scan', icon: <PlusOutlined />, label: 'Quét & thêm Page tự động' },
                        { key: 'login', icon: <LoginOutlined />, label: 'Đăng nhập lại (lấy cookie mới)' },
                        { key: 'add', icon: <EditOutlined />, label: 'Nhập Page thủ công' },
                        { key: 'check', icon: <SafetyCertificateOutlined />, label: 'Kiểm tra cookie ngay' },
                        { key: 'config', icon: <SettingOutlined />, label: 'Cấu hình Via' },
                        { type: 'divider' as const },
                        { key: 'delete', icon: <DeleteOutlined />, label: 'Xóa Via', danger: true },
                      ],
                      onClick: ({ key }) => {
                        const via = selectedVia.viaAccount;
                        if (key === 'scan') setFbLoginModal({ scanOnlyAccount: via });
                        else if (key === 'login') setFbLoginModal({ account: via });
                        else if (key === 'check') checkHealthMutation.mutate(via.id);
                        else if (key === 'config') openConfigDrawer(via);
                        else if (key === 'delete') confirmDelete(via, true);
                        else if (key === 'add') {
                          form.setFieldsValue({
                            platform: 'FACEBOOK_PAGE',
                            accountType: 'PERSONAL_COOKIE',
                            accessToken: via.accessToken,
                            postingIdentityAccountId: via.id,
                          });
                          setIsModalVisible(true);
                        }
                      },
                    }}
                  >
                    <Button icon={<MoreOutlined />} aria-label="Thêm thao tác cho Via" />
                  </Dropdown>
                </div>
              </div>
            )}

            <Table<SocialAccount>
              className="cb-table"
              columns={columns}
              dataSource={rows}
              rowKey="id"
              loading={isLoading}
              size="middle"
              scroll={{ x: 980 }}
              rowClassName={(acc) => (acc.tokenStatus === 'EXPIRED' ? 'is-expired' : '')}
              locale={{
                emptyText:
                  publishableAccounts.length === 0 ? (
                    <div className="cb-empty">
                      Chưa có Fanpage nào.
                      <Button type="primary" onClick={() => setFbLoginModal({})}>
                        <PlusOutlined /> Thêm nick Facebook
                      </Button>
                    </div>
                  ) : selectedVia && selectedVia.pages.length === 0 ? (
                    <div className="cb-empty">
                      Via này chưa có Fanpage nào.
                      <Button type="primary" onClick={() => setFbLoginModal({ scanOnlyAccount: selectedVia.viaAccount })}>
                        Quét & thêm Page
                      </Button>
                    </div>
                  ) : (
                    <div className="cb-empty">Không có Fanpage nào khớp bộ lọc.</div>
                  ),
              }}
              pagination={{
                current: tablePage,
                pageSize: tablePageSize,
                showSizeChanger: true,
                pageSizeOptions: [10, 20, 50, 100],
                onChange: (p, s) => {
                  setTablePage(s !== tablePageSize ? 1 : p);
                  setTablePageSize(s);
                },
                showTotal: (total, [from, to]) => `${from}–${to} / ${total} Page`,
                hideOnSinglePage: false,
              }}
            />
          </div>
        );
      })()}

      {/* DRAWER: Cấu hình chi tiết tài khoản */}
      <Drawer
        title={
          <div className="flex items-center gap-2 text-slate-100">
            <SettingOutlined className="text-blue-500" />
            <span className="font-semibold text-base">
              Cấu hình tài khoản: {configDrawerAccount?.pageName || configDrawerAccount?.platformAccountId}
            </span>
          </div>
        }
        open={!!configDrawerAccount}
        onClose={() => setConfigDrawerAccount(null)}
        width={500}
        destroyOnHidden
        styles={{
          header: { borderBottom: '0.5px solid rgba(255, 255, 255, 0.11)' },
          body: { backgroundColor: 'transparent', color: '#e2e8f0' },
        }}
        footer={
          <div className="flex justify-end gap-2.5 py-1">
            <Button onClick={() => setConfigDrawerAccount(null)} className="rounded-xl">
              Hủy
            </Button>
            <Button
              type="primary"
              loading={saveConfigMutation.isPending}
              onClick={() => {
                configForm.validateFields().then((values) => {
                  if (!configDrawerAccount) return;
                  const isToken = configDrawerAccount.accountType === 'PAGE_TOKEN';
                  let accessToken = isToken ? values.accessToken : undefined;
                  if (!isToken && values.cUser && values.xs) {
                    const extra = values.extraCookies ? parseAllFacebookCookies(values.extraCookies).cookies : {};
                    accessToken = buildCookieString({
                      ...extra,
                      cUser: values.cUser?.trim(),
                      xs: values.xs?.trim(),
                      datr: values.datr?.trim() || undefined,
                      sb: values.sb?.trim() || undefined,
                      fr: values.fr?.trim() || undefined,
                      wd: values.wd?.trim() || undefined,
                      locale: values.locale?.trim() || undefined,
                      vpd: values.vpd?.trim() || undefined,
                      dpr: values.dpr?.trim() || undefined,
                    });
                  }

                  saveConfigMutation.mutate({
                    id: configDrawerAccount.id,
                    payload: {
                      pageName: values.pageName?.trim(),
                      platformAccountId: values.platformAccountId?.trim(),
                      accessToken,
                      maxPostsPerDay: values.maxPostsPerDay ?? null,
                      backupAccountId: values.backupAccountId ?? 0,
                      postingIdentityAccountId: values.postingIdentityAccountId !== undefined ? values.postingIdentityAccountId : 0,
                      proxyUrl: values.proxyUrl ? values.proxyUrl.trim() : null,
                    },
                  });
                });
              }}
              className="rounded-xl bg-blue-600 font-semibold"
            >
              Lưu thay đổi
            </Button>
          </div>
        }
      >
        <Form form={configForm} layout="vertical" className="space-y-3">
          <Form.Item
            name="pageName"
            label={<span className="font-medium text-slate-300">Tên Fanpage / Hiển thị</span>}
            rules={[{ required: true, message: 'Vui lòng nhập tên!' }]}
          >
            <Input className="rounded-xl" />
          </Form.Item>

          <Form.Item
            name="platformAccountId"
            label={<span className="font-medium text-slate-300">ID Fanpage / Account</span>}
            rules={[{ required: true, message: 'Vui lòng nhập ID!' }]}
          >
            <Input className="rounded-xl font-mono" />
          </Form.Item>

          <Divider className="border-slate-800 my-2" />

          {configDrawerAccount?.accountType === 'PAGE_TOKEN' ? (
            <Form.Item
              name="accessToken"
              label={<span className="font-medium text-slate-300">Page Access Token</span>}
              rules={[{ required: true }]}
            >
              <Input.Password className="rounded-xl font-mono" />
            </Form.Item>
          ) : (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                  <SafetyCertificateOutlined className="text-emerald-400" /> Toàn bộ Cookie Facebook (Kháng Checkpoint)
                </span>
                <Button
                  size="small"
                  type="dashed"
                  onClick={async () => {
                    try {
                      const text = await navigator.clipboard.readText();
                      if (text) {
                        const parsed = parseAllFacebookCookies(text);
                        configForm.setFieldsValue({
                          cUser: parsed.cookies.cUser,
                          xs: parsed.cookies.xs,
                          datr: parsed.cookies.datr,
                          sb: parsed.cookies.sb,
                          fr: parsed.cookies.fr,
                          wd: parsed.cookies.wd,
                          locale: parsed.cookies.locale,
                          vpd: parsed.cookies.vpd,
                          dpr: parsed.cookies.dpr,
                        });
                        message.success(`Đã tự động phân tách và điền ${parsed.count} cookie vào các ô!`);
                      }
                    } catch {
                      message.error('Không thể đọc Clipboard!');
                    }
                  }}
                  className="text-xs"
                >
                  Dán tự động điền các ô
                </Button>
              </div>

              {/* Tầng 1 */}
              <div className="p-3 rounded-xl border border-blue-500/30 bg-blue-950/20 space-y-2">
                <div className="text-xs font-semibold text-blue-300">TẦNG 1: BẮT BUỘC</div>
                <div className="grid grid-cols-2 gap-2">
                  <Form.Item
                    name="cUser"
                    label={<span className="text-xs text-slate-300">c_user (UID)</span>}
                    rules={[{ required: true, message: 'Nhập c_user' }]}
                    className="!mb-0"
                  >
                    <Input className="rounded-lg font-mono text-xs bg-slate-900 border-slate-700" placeholder="100023403136194" />
                  </Form.Item>
                  <Form.Item
                    name="xs"
                    label={<span className="text-xs text-slate-300">xs (Session token)</span>}
                    rules={[{ required: true, message: 'Nhập xs' }]}
                    className="!mb-0"
                  >
                    <Input.Password className="rounded-lg font-mono text-xs bg-slate-900 border-slate-700" placeholder="49%3A..." />
                  </Form.Item>
                </div>
              </div>

              {/* Tầng 2 */}
              <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-950/20 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-emerald-300">
                  <span>TẦNG 2: BẢO MẬT THIẾT BỊ (KHÁNG CHECKPOINT)</span>
                  <Tag color="green" className="text-[10px] m-0">Khuyên dùng</Tag>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Form.Item
                    name="datr"
                    label={<span className="text-xs text-slate-300">datr (Thẻ thiết bị)</span>}
                    className="!mb-0"
                  >
                    <Input className="rounded-lg font-mono text-xs bg-slate-900 border-slate-700" placeholder="VD: imv2alUXVRr_..." />
                  </Form.Item>
                  <Form.Item
                    name="sb"
                    label={<span className="text-xs text-slate-300">sb (Khóa phiên máy)</span>}
                    className="!mb-0"
                  >
                    <Input className="rounded-lg font-mono text-xs bg-slate-900 border-slate-700" placeholder="VD: f1kNaidy..." />
                  </Form.Item>
                  <Form.Item
                    name="fr"
                    label={<span className="text-xs text-slate-300">fr (Token phiên)</span>}
                    className="!mb-0"
                  >
                    <Input.Password className="rounded-lg font-mono text-xs bg-slate-900 border-slate-700" placeholder="VD: 1MB8n..." />
                  </Form.Item>
                  <Form.Item
                    name="wd"
                    label={<span className="text-xs text-slate-300">wd (Màn hình)</span>}
                    className="!mb-0"
                  >
                    <Input className="rounded-lg font-mono text-xs bg-slate-900 border-slate-700" placeholder="VD: 440x956" />
                  </Form.Item>
                </div>
              </div>

              {/* Tầng 3 */}
              <Collapse
                ghost
                size="small"
                className="border border-slate-800 rounded-xl bg-slate-900/40"
                items={[
                  {
                    key: 'extra',
                    label: <span className="text-xs text-slate-300 font-semibold">Thông số phụ (locale, vpd, dpr, khác...)</span>,
                    children: (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <Form.Item name="locale" label={<span className="text-xs text-slate-400">locale</span>} className="!mb-1">
                          <Input className="rounded-lg font-mono text-xs bg-slate-900 border-slate-700" placeholder="vi_VN" />
                        </Form.Item>
                        <Form.Item name="vpd" label={<span className="text-xs text-slate-400">vpd</span>} className="!mb-1">
                          <Input className="rounded-lg font-mono text-xs bg-slate-900 border-slate-700" placeholder="v1%3B956x440x3" />
                        </Form.Item>
                        <Form.Item name="dpr" label={<span className="text-xs text-slate-400">dpr</span>} className="!mb-1">
                          <Input className="rounded-lg font-mono text-xs bg-slate-900 border-slate-700" placeholder="2" />
                        </Form.Item>
                        <Form.Item name="extraCookies" label={<span className="text-xs text-slate-400">Cookie khác</span>} className="!mb-1">
                          <Input className="rounded-lg font-mono text-xs bg-slate-900 border-slate-700" placeholder="pas=...; wl_cbv=..." />
                        </Form.Item>
                      </div>
                    ),
                  },
                ]}
              />
            </div>
          )}

          <Divider className="border-slate-800 my-2" />

          <Form.Item
            name="maxPostsPerDay"
            label={<span className="font-medium text-slate-300">Giới hạn số bài đăng / ngày</span>}
            extra={<span className="text-xs text-slate-500">Để trống nếu không muốn giới hạn số bài</span>}
          >
            <InputNumber min={0} placeholder="Không giới hạn" className="w-full rounded-xl" />
          </Form.Item>

          <Form.Item
            name="backupAccountId"
            label={<span className="font-medium text-slate-300">Tài khoản dự phòng (Failover)</span>}
            extra={<span className="text-xs text-slate-500">Tự động chuyển bài sang tài khoản này nếu tài khoản chính lỗi</span>}
          >
            <Select
              allowClear
              placeholder="Chọn tài khoản dự phòng..."
              options={backupOptions.filter((o) => o.value !== configDrawerAccount?.id)}
              className="rounded-xl"
            />
          </Form.Item>

          {configDrawerAccount?.platform !== 'FACEBOOK_PROFILE' && (
            <Form.Item
              name="postingIdentityAccountId"
              label={<span className="font-medium text-slate-300">Nick Via quản trị (Sở hữu)</span>}
              extra={<span className="text-xs text-slate-500">Gán Page vào Via để tự động đồng bộ Cookie tức thì khi Via đổi cookie hoặc hết hạn.</span>}
            >
              <Select
                allowClear
                placeholder="Chọn Nick Via sở hữu..."
                options={[
                  { value: 0, label: '— Không gắn Via nào (Kênh độc lập) —' },
                  ...personalVias.map(({ cUser, account }) => ({
                    value: account.id,
                    label: `${viaNameMap.get(cUser) || `Via #${cUser}`} (UID: ${cUser})`,
                  })),
                ]}
                className="rounded-xl"
              />
            </Form.Item>
          )}

          <Form.Item
            name="proxyUrl"
            label={<span className="font-medium text-slate-300">Proxy riêng (IPv4)</span>}
            extra={<span className="text-xs text-slate-500">Định dạng: http://user:pass@ip:port để giữ IP cố định</span>}
          >
            <Input placeholder="http://username:password@103.123.45.67:8080" className="rounded-xl font-mono text-xs" />
          </Form.Item>
        </Form>
      </Drawer>

      {/* MODAL: Thêm Fanpage mới */}
      <Modal
        title={
          <div className="flex items-center gap-2 text-slate-100 pb-2 border-b border-slate-800">
            <FacebookOutlined className="text-blue-500 text-lg" />
            <span className="font-semibold text-base">Kết Nối Fanpage Mới</span>
          </div>
        }
        open={isModalVisible}
        onCancel={() => setIsModalVisible(false)}
        footer={null}
        width={540}
        centered
        className="dark-modal"
      >
        {personalVias.length > 0 && (
          <div className="mt-3 p-3 rounded-xl border border-emerald-500/30 bg-emerald-950/20 flex items-center justify-between gap-3">
            <div className="text-xs text-emerald-200">
              <b>Không muốn tìm Page ID / i_user?</b> Chọn Via có sẵn để tự quét toàn bộ Fanpage chỉ với 1 bấm:
            </div>
            <Button
              size="small"
              type="primary"
              className="!bg-emerald-600 font-semibold shrink-0"
              onClick={() => {
                const chosenViaId = form.getFieldValue('postingIdentityAccountId') || personalVias[0]?.account?.id;
                const targetVia = personalVias.find((v) => v.account.id === chosenViaId)?.account || personalVias[0]?.account;
                if (targetVia) {
                  setIsModalVisible(false);
                  setFbLoginModal({ scanOnlyAccount: targetVia });
                }
              }}
            >
              Quét Page tự động
            </Button>
          </div>
        )}

        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => addMutation.mutate(values)}
          initialValues={{
            platform: 'FACEBOOK_PAGE',
            accountType: 'PERSONAL_COOKIE',
          }}
          className="mt-4 space-y-3"
        >
          <Form.Item name="platform" label={<span className="font-medium text-slate-300">Nền tảng xuất bản</span>} rules={[{ required: true }]}>
            <Select
              className="rounded-xl"
              onChange={(val) => {
                if (val === 'TIKTOK') form.setFieldsValue({ accountType: 'TIKTOK_COOKIE' });
                else if (val === 'THREADS') form.setFieldsValue({ accountType: 'THREADS_COOKIE' });
                else if (val === 'FACEBOOK_PAGE') form.setFieldsValue({ accountType: 'PERSONAL_COOKIE' });
              }}
            >
              <Option value="FACEBOOK_PAGE">Facebook Fanpage</Option>
              <Option value="THREADS">Threads</Option>
              <Option value="TIKTOK">TikTok Channel</Option>
              <Option value="WORDPRESS">WordPress Site</Option>
              <Option value="TWITTER">Twitter (X)</Option>
            </Select>
          </Form.Item>

          <Form.Item
            noStyle
            shouldUpdate={(prev, cur) => prev.platform !== cur.platform}
          >
            {({ getFieldValue }) => {
              const platformVal = getFieldValue('platform');
              const isThreads = platformVal === 'THREADS';
              const isTikTok = platformVal === 'TIKTOK';

              const pageNameLabel = isThreads ? 'Tên nick Threads' : isTikTok ? 'Tên kênh TikTok' : 'Tên Fanpage Facebook';
              const accountIdLabel = isThreads ? 'Username Threads' : isTikTok ? 'ID / Username TikTok' : 'Facebook Page ID';

              return (
                <>
                  <Form.Item
                    name="pageName"
                    label={<span className="font-medium text-slate-300">{pageNameLabel}</span>}
                    rules={[{ required: true, message: `Vui lòng nhập ${pageNameLabel}!` }]}
                  >
                    <Input placeholder={isThreads ? 'Ví dụ: Tin Tức Threads' : 'Ví dụ: Tin Tức Công Nghệ 24/7'} className="rounded-xl" />
                  </Form.Item>

                  <Form.Item
                    name="platformAccountId"
                    label={<span className="font-medium text-slate-300">{accountIdLabel}</span>}
                    extra={!isThreads && !isTikTok && (
                      <span className="text-xs text-slate-500">
                        Hỗ trợ dán thẳng link Fanpage (vd: <code>https://facebook.com/...</code>) hoặc Page ID dạng số.
                      </span>
                    )}
                    rules={[{ required: true, message: `Vui lòng nhập ${accountIdLabel}!` }]}
                  >
                    <Input
                      placeholder={isThreads ? 'lamsen.official' : 'Dán ID hoặc link Fanpage (vd: 61584834510803 hoặc link Page)'}
                      className="rounded-xl font-mono"
                      onChange={(e) => {
                        if (!isThreads && !isTikTok) {
                          const val = e.target.value;
                          const cleaned = extractFacebookPageIdentifier(val);
                          if (cleaned && cleaned !== val) {
                            form.setFieldValue('platformAccountId', cleaned);
                          }
                        }
                      }}
                    />
                  </Form.Item>

                  {!isTikTok && !isThreads && (
                    <Form.Item
                      name="accountType"
                      label={<span className="font-medium text-slate-300">Phương thức đăng bài</span>}
                      rules={[{ required: true }]}
                    >
                      <Select className="rounded-xl">
                        <Option value="PERSONAL_COOKIE">Facebook Cookie (Khuyên dùng — Đăng giả lập, hỗ trợ Video Reels & Nhóm)</Option>
                        <Option value="PAGE_TOKEN">Page Access Token (Graph API chính thức — Chỉ đăng Fanpage thường)</Option>
                      </Select>
                    </Form.Item>
                  )}

                  {!isTikTok && !isThreads && personalVias.length > 0 && (
                    <Form.Item
                      noStyle
                      shouldUpdate={(prev, cur) => prev.accountType !== cur.accountType}
                    >
                      {({ getFieldValue: getFV3 }) => {
                        if (getFV3('accountType') !== 'PERSONAL_COOKIE') return null;
                        return (
                          <Form.Item
                            name="postingIdentityAccountId"
                            label={<span className="font-medium text-slate-300">Gắn vào Via cá nhân sở hữu</span>}
                            extra={<span className="text-xs text-slate-400">Chọn Via có sẵn để tự động kế thừa Cookie, khi Via đổi cookie thì Page này cũng tự cập nhật.</span>}
                          >
                            <Select
                              placeholder="Chọn Via sở hữu..."
                              allowClear
                              className="rounded-xl"
                              onChange={(viaAccountId) => {
                                const targetVia = personalVias.find((v) => v.account.id === viaAccountId);
                                if (targetVia) {
                                  form.setFieldValue('accessToken', targetVia.account.accessToken);
                                  message.success(`Đã tự động lấy Cookie của Via ${viaNameMap.get(targetVia.cUser) || targetVia.cUser}`);
                                }
                              }}
                            >
                              {personalVias.map(({ cUser, account }) => (
                                <Option key={account.id} value={account.id}>
                                  {viaNameMap.get(cUser) || `Via #${cUser}`} (UID: {cUser})
                                </Option>
                              ))}
                            </Select>
                          </Form.Item>
                        );
                      }}
                    </Form.Item>
                  )}

                  <Form.Item
                    noStyle
                    shouldUpdate={(prev, cur) => prev.accountType !== cur.accountType || prev.platform !== cur.platform}
                  >
                    {({ getFieldValue: getFV2 }) => {
                      const isGraphApi = getFV2('accountType') === 'PAGE_TOKEN';
                      const isThreadsConn = getFV2('platform') === 'THREADS';

                      return (
                        <Form.Item
                          name="accessToken"
                          label={
                            <span className="font-medium text-slate-300">
                              {isGraphApi ? 'Page Access Token' : isThreadsConn ? 'Cookie chuỗi Threads' : 'Chuỗi Cookie (Dán toàn bộ hoặc c_user=...; xs=...)'}
                            </span>
                          }
                          rules={[{ required: true, message: 'Vui lòng cung cấp Cookie hoặc Token!' }]}
                        >
                          <div className="flex gap-2">
                            <Input.Password
                              placeholder={isGraphApi ? 'Dán Access Token vào đây' : 'Dán chuỗi Cookie vào đây (tự động chuẩn hóa)'}
                              className="rounded-xl flex-1 font-mono"
                              onChange={(e) => {
                                if (!isGraphApi && !isThreadsConn) {
                                  const text = e.target.value;
                                  const parsed = smartExtractCookie(text);
                                  if (parsed.isValid && parsed.normalized !== text) {
                                    form.setFieldValue('accessToken', parsed.normalized);
                                  }
                                }
                              }}
                            />
                            <Button
                              icon={<CopyOutlined />}
                              onClick={async () => {
                                try {
                                  const text = await navigator.clipboard.readText();
                                  if (text) {
                                    const parsed = smartExtractCookie(text);
                                    if (parsed.isValid && !isGraphApi && !isThreadsConn) {
                                      form.setFieldValue('accessToken', parsed.normalized);
                                      message.success('Đã nhận diện và dán Cookie hợp lệ!');
                                    } else {
                                      form.setFieldValue('accessToken', text.trim());
                                    }
                                  }
                                } catch {
                                  // ignore
                                }
                              }}
                              className="shrink-0 rounded-xl"
                            >
                              Dán
                            </Button>
                          </div>
                        </Form.Item>
                      );
                    }}
                  </Form.Item>
                </>
              );
            }}
          </Form.Item>

          <div className="pt-3 flex justify-end gap-2.5 border-t border-slate-800">
            <Button onClick={() => setIsModalVisible(false)} className="rounded-xl">
              Hủy
            </Button>
            <Button type="primary" htmlType="submit" loading={addMutation.isPending} className="bg-blue-600 font-semibold rounded-xl">
              Lưu kết nối
            </Button>
          </div>
        </Form>
      </Modal>

      {/* MODAL: Thêm nick cá nhân / Via mới */}
      <Modal
        title={
          <div className="flex items-center gap-2 text-slate-100 pb-2 border-b border-slate-800">
            <UserOutlined className="text-blue-500 text-lg" />
            <span className="font-semibold text-base">Thêm Via cá nhân</span>
          </div>
        }
        open={personalViaModalOpen}
        onCancel={() => {
          if (!addPersonalViaMutation.isPending) {
            setPersonalViaModalOpen(false);
            personalViaForm.resetFields();
            setRawCookieVia('');
            setViaInputMode('quick');
          }
        }}
        footer={null}
        width={880}
        centered
        className="dark-modal"
      >
        <Form
          form={personalViaForm}
          layout="vertical"
          onFinish={(values) => {
            let cUser = values.cUser?.trim() || '';
            let xs = values.xs?.trim() || '';
            let fullCookie = '';

            if (viaInputMode === 'quick') {
              const parsed = smartExtractCookie(rawCookieVia);
              cUser = parsed.cUser;
              xs = parsed.xs;
              fullCookie = parsed.fullCookie;
            } else {
              const extra = values.extraCookies ? parseAllFacebookCookies(values.extraCookies).cookies : {};
              fullCookie = buildCookieString({
                ...extra,
                cUser,
                xs,
                datr: values.datr?.trim() || undefined,
                sb: values.sb?.trim() || undefined,
                fr: values.fr?.trim() || undefined,
                wd: values.wd?.trim() || undefined,
                locale: values.locale?.trim() || undefined,
                vpd: values.vpd?.trim() || undefined,
                dpr: values.dpr?.trim() || undefined,
              });
            }

            if (!cUser || !xs) {
              message.error('Vui lòng cung cấp ít nhất UID Facebook (c_user) và Mã phiên (xs) hợp lệ!');
              return;
            }

            addPersonalViaMutation.mutate({
              profileLabel: values.profileLabel?.trim(),
              cUser,
              xs,
              fullCookie,
              proxyUrl: values.proxyUrl?.trim(),
            });
          }}
          className="mt-3 space-y-3.5"
        >
          {/* Thanh đăng nhập tự động Chrome */}
          <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-blue-500/40 bg-blue-950/25">
            <div className="text-xs text-blue-200">
              <div className="font-semibold text-blue-100">Cách dễ nhất (Không cần F12 hay lấy c_user / i_user)</div>
              <div className="text-blue-300/80">Mở Chrome đăng nhập Facebook bình thường — hệ thống tự lấy cookie và quét hết Page.</div>
            </div>
            <Button
              size="middle"
              type="primary"
              icon={<LoginOutlined />}
              onClick={() => {
                setPersonalViaModalOpen(false);
                personalViaForm.resetFields();
                setRawCookieVia('');
                setFbLoginModal({});
              }}
              className="shrink-0 bg-blue-600 font-semibold rounded-lg"
            >
              Đăng nhập Facebook
            </Button>
          </div>

          {/* Segmented Switcher */}
          <div className="flex justify-center">
            <Segmented
              value={viaInputMode}
              onChange={(val) => setViaInputMode(val as 'structured' | 'quick')}
              options={[
                {
                  value: 'quick',
                  label: (
                    <span className="px-2 text-xs font-semibold">Dán chuỗi</span>
                  ),
                },
                {
                  value: 'structured',
                  label: (
                    <span className="px-2 text-xs font-semibold">Từng ô</span>
                  ),
                },
              ]}
              className="bg-slate-900 border border-slate-800 p-1 rounded-xl"
            />
          </div>

          {/* CHẾ ĐỘ 1: NHẬP TỪNG Ô PHÂN TẦNG */}
          {viaInputMode === 'structured' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <Button
                  size="small"
                  type="dashed"
                  icon={<CopyOutlined />}
                  onClick={async () => {
                    try {
                      const text = await navigator.clipboard.readText();
                      if (text) {
                        const parsed = parseAllFacebookCookies(text);
                        personalViaForm.setFieldsValue({
                          cUser: parsed.cookies.cUser,
                          xs: parsed.cookies.xs,
                          datr: parsed.cookies.datr,
                          sb: parsed.cookies.sb,
                          fr: parsed.cookies.fr,
                          wd: parsed.cookies.wd,
                          locale: parsed.cookies.locale,
                          vpd: parsed.cookies.vpd,
                          dpr: parsed.cookies.dpr,
                        });
                        message.success(`Đã điền ${parsed.count} cookie`);
                      }
                    } catch {
                      message.error('Không thể đọc Clipboard!');
                    }
                  }}
                  className="text-xs"
                >
                  Dán tự động
                </Button>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <Form.Item
                  name="profileLabel"
                  label={<span className="text-xs text-slate-300">Tên gợi nhớ</span>}
                  rules={[{ required: true, message: 'Nhập tên gợi nhớ' }]}
                  className="!mb-0"
                >
                  <Input placeholder="Nick chính 01" className="rounded-lg bg-slate-900/90 border-slate-700" />
                </Form.Item>
                <Form.Item
                  name="cUser"
                  label={<Tooltip title="UID Facebook cá nhân"><code>c_user</code></Tooltip>}
                  rules={[
                    { required: true, message: 'Nhập c_user' },
                    { pattern: /^\d{5,}$/, message: 'c_user phải là dãy số' },
                  ]}
                  className="!mb-0"
                >
                  <Input placeholder="100023403136194" className="rounded-lg font-mono text-xs bg-slate-900/90 border-slate-700" />
                </Form.Item>
                <Form.Item
                  name="xs"
                  label={<Tooltip title="Mã phiên đăng nhập"><code>xs</code></Tooltip>}
                  rules={[{ required: true, message: 'Nhập xs' }]}
                  className="!mb-0"
                >
                  <Input.Password placeholder="49%3A8J7w..." className="rounded-lg font-mono text-xs bg-slate-900/90 border-slate-700" />
                </Form.Item>
              </div>


              <div className="pt-1">
                <div className="text-xs text-emerald-300 mb-2">Chống checkpoint (nên có)</div>
                <div className="grid grid-cols-4 gap-3">
                  <Form.Item name="datr" label={<Tooltip title="Nhận diện thiết bị quen thuộc"><code>datr</code></Tooltip>} className="!mb-0">
                    <Input placeholder="imv2alUXVRr_..." className="rounded-lg font-mono text-xs bg-slate-900/90 border-slate-700" />
                  </Form.Item>
                  <Form.Item name="sb" label={<Tooltip title="Ràng buộc phiên với trình duyệt"><code>sb</code></Tooltip>} className="!mb-0">
                    <Input placeholder="f1kNaidy..." className="rounded-lg font-mono text-xs bg-slate-900/90 border-slate-700" />
                  </Form.Item>
                  <Form.Item name="fr" label={<Tooltip title="Mã bảo mật phiên"><code>fr</code></Tooltip>} className="!mb-0">
                    <Input.Password placeholder="1MB8n..." className="rounded-lg font-mono text-xs bg-slate-900/90 border-slate-700" />
                  </Form.Item>
                  <Form.Item name="wd" label={<Tooltip title="Kích thước màn hình"><code>wd</code></Tooltip>} className="!mb-0">
                    <Input placeholder="1920x1080" className="rounded-lg font-mono text-xs bg-slate-900/90 border-slate-700" />
                  </Form.Item>
                </div>
              </div>

              <Collapse
                ghost
                size="small"
                items={[
                  {
                    key: 'extra',
                    label: <span className="text-xs text-slate-400">Thêm: locale, vpd, dpr, proxy · không bắt buộc</span>,
                    children: (
                      <div className="grid grid-cols-2 gap-3">
                        <Form.Item name="locale" label={<span className="text-xs text-slate-300">locale</span>} className="!mb-0">
                          <Input className="rounded-lg font-mono text-xs bg-slate-900/90 border-slate-700" placeholder="vi_VN" />
                        </Form.Item>
                        <Form.Item name="vpd" label={<span className="text-xs text-slate-300">vpd</span>} className="!mb-0">
                          <Input className="rounded-lg font-mono text-xs bg-slate-900/90 border-slate-700" placeholder="v1%3B956x440x3" />
                        </Form.Item>
                        <Form.Item name="dpr" label={<span className="text-xs text-slate-300">dpr</span>} className="!mb-0">
                          <Input className="rounded-lg font-mono text-xs bg-slate-900/90 border-slate-700" placeholder="2" />
                        </Form.Item>
                        <Form.Item name="extraCookies" label={<span className="text-xs text-slate-300">Cookie khác</span>} className="!mb-0">
                          <Input className="rounded-lg font-mono text-xs bg-slate-900/90 border-slate-700" placeholder="pas=...; wl_cbv=..." />
                        </Form.Item>
                        <Form.Item name="proxyUrl" label={<Tooltip title="IP riêng cho nick, bỏ trống để dùng IP máy"><span className="text-xs text-slate-300">Proxy riêng</span></Tooltip>} className="!mb-0 col-span-2">
                          <Input className="rounded-lg font-mono text-xs bg-slate-900/90 border-slate-700" placeholder="http://user:pass@103.152.x.x:8080" />
                        </Form.Item>
                      </div>
                    ),
                  },
                ]}
              />
            </div>
          )}

          {/* CHẾ ĐỘ 2: DÁN NHANH COOKIE */}
          {viaInputMode === 'quick' && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl border border-blue-500/30 bg-blue-950/20 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-blue-300 flex items-center gap-1.5">
                    Chuỗi cookie hoặc JSON (J2Team, Cookie-Editor)
                  </span>
                  <Button
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={async () => {
                      try {
                        const text = await navigator.clipboard.readText();
                        if (text) {
                          const trimmed = text.trim();
                          setRawCookieVia(trimmed);
                          const parsed = smartExtractCookie(trimmed);
                          if (parsed.isValid) {
                            personalViaForm.setFieldsValue({
                              cUser: parsed.cUser,
                              xs: parsed.xs,
                              securityCookies: parsed.fullCookie || trimmed,
                            });
                            if (!personalViaForm.getFieldValue('profileLabel')) {
                              personalViaForm.setFieldValue('profileLabel', `Via Facebook #${parsed.cUser}`);
                            }
                            message.success(`Đã tự động nhận diện và phân tầng cho UID: ${parsed.cUser}`);
                          } else {
                            message.warning('Đã dán nhưng chưa tìm thấy c_user hoặc xs. Hãy kiểm tra lại chuỗi cookie.');
                          }
                        }
                      } catch {
                        message.info('Vui lòng dán trực tiếp (Ctrl+V) vào ô bên dưới');
                      }
                    }}
                    className="text-xs !h-7 px-2.5 rounded-lg bg-blue-600/30 border-blue-500/40 text-blue-200 hover:bg-blue-600 hover:text-white"
                  >
                    Dán từ Clipboard
                  </Button>
                </div>

                <Input.TextArea
                  rows={4}
                  value={rawCookieVia}
                  placeholder="sb=...; c_user=1000...; xs=..."
                  className="rounded-xl font-mono text-[13px] bg-slate-900/90 border-slate-700/80"
                  onChange={(e) => {
                    const text = e.target.value;
                    setRawCookieVia(text);
                    const parsed = smartExtractCookie(text);
                    if (parsed.isValid) {
                      personalViaForm.setFieldsValue({
                        cUser: parsed.cUser,
                        xs: parsed.xs,
                        securityCookies: parsed.fullCookie || text,
                      });
                      if (!personalViaForm.getFieldValue('profileLabel')) {
                        personalViaForm.setFieldValue('profileLabel', `Via Facebook #${parsed.cUser}`);
                      }
                    }
                  }}
                />

                {/* Kết quả bóc tách nhanh */}
                {(() => {
                  const parsed = smartExtractCookie(rawCookieVia);
                  if (parsed.isValid) {
                    return (
                      <div className="space-y-1.5 p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[13px]">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 font-semibold">
                            <CheckCircleOutlined className="text-emerald-400" />
                            Đã nhận UID <span className="font-mono text-white">{parsed.cUser}</span>
                          </span>
                        </div>
                        <div className="text-xs text-emerald-200/90 flex items-center justify-between pt-1 border-t border-emerald-500/20">
                          <span>{parsed.hasDatrOrSb ? 'Có datr/sb' : 'Thiếu datr/sb, nên dán đủ cookie'}</span>
                          <Button
                            type="link"
                            size="small"
                            onClick={() => setViaInputMode('structured')}
                            className="text-xs text-emerald-300 hover:text-white p-0 h-auto"
                          >
                            Xem từng ô
                          </Button>
                        </div>
                      </div>
                    );
                  }
                  if (rawCookieVia.trim()) {
                    return (
                      <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[13px] flex items-center gap-1.5">
                        <WarningOutlined className="text-amber-400" />
                        Chưa tìm thấy cặp <code className="bg-amber-950/40 px-1 rounded font-mono">c_user</code> và <code className="bg-amber-950/40 px-1 rounded font-mono">xs</code> hợp lệ. Hãy kiểm tra lại chuỗi copy.
                      </div>
                    );
                  }
                  return (
                    <div className="text-xs text-slate-300 flex items-center gap-1">
                      <span>Nhận chuỗi cookie thô hoặc JSON</span>
                    </div>
                  );
                })()}
              </div>

              <Form.Item
                name="profileLabel"
                label={<span className="text-xs text-slate-300">Tên gợi nhớ</span>}
              >
                <Input placeholder="Ví dụ: Nick Chính 01" className="rounded-xl" />
              </Form.Item>
            </div>
          )}

          {/* Tình trạng thông số Via */}
          <div className="flex flex-wrap items-center gap-1.5">
            <Tag color={hasViaCUser ? 'blue' : 'default'} className="font-mono text-xs m-0">c_user {hasViaCUser ? 'OK' : 'thiếu'}</Tag>
            <Tag color={hasViaXs ? 'blue' : 'default'} className="font-mono text-xs m-0">xs {hasViaXs ? 'OK' : 'thiếu'}</Tag>
            <Tag color={hasViaSecurity ? 'green' : 'default'} className="font-mono text-xs m-0">datr/sb {hasViaSecurity ? 'OK' : 'nên có'}</Tag>
            <span className={`ml-auto text-xs ${viaCompletenessScore === 3 ? 'text-emerald-300' : viaCompletenessScore === 2 ? 'text-amber-300' : 'text-slate-400'}`}>
              {viaCompletenessScore === 3 ? 'Đủ chống checkpoint' : viaCompletenessScore === 2 ? 'Đủ để đăng' : 'Cần tên, c_user và xs'}
            </span>
          </div>

          <div className="pt-3 flex justify-end gap-2.5 border-t border-slate-800">
            <Button
              onClick={() => {
                setPersonalViaModalOpen(false);
                personalViaForm.resetFields();
                setRawCookieVia('');
                setIsManualViaMode(false);
              }}
              disabled={addPersonalViaMutation.isPending}
              className="rounded-xl"
            >
              Hủy
            </Button>
            <Button
              type="primary"
              htmlType="submit"
              loading={addPersonalViaMutation.isPending}
              className="bg-blue-600 font-semibold rounded-xl"
            >
              Lưu và mở kiểm kê
            </Button>
          </div>
        </Form>
      </Modal>

      {/* MODAL: Xem Cookie/Token an toàn */}
      <Modal
        title={
          <div className="flex items-center gap-2 text-slate-100 pb-2 border-b border-slate-800">
            <EyeOutlined className="text-blue-500 text-lg" />
            <span className="font-semibold text-base">Xem Cookie / Token — {viewingAccount?.pageName || viewingAccount?.platformAccountId}</span>
          </div>
        }
        open={!!viewingAccount}
        onCancel={() => setViewingAccount(null)}
        footer={
          <Button type="primary" onClick={() => setViewingAccount(null)} className="rounded-xl">
            Đóng
          </Button>
        }
        width={580}
        centered
        className="dark-modal"
      >
        {viewingAccount?.accountType === 'PAGE_TOKEN' ? (
          <div className="mt-4">
            <Text className="font-medium text-slate-300 block mb-1 text-xs">Page Access Token</Text>
            <div className="flex gap-2">
              <Input.Password readOnly value={viewingAccount?.accessToken || ''} className="rounded-xl font-mono text-xs" />
              <Button
                icon={<CopyOutlined />}
                onClick={() => {
                  navigator.clipboard.writeText(viewingAccount?.accessToken || '');
                  message.success('Đã sao chép Access Token!');
                }}
                className="rounded-xl"
              />
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-3.5">
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-900 border border-slate-800">
              <div className="flex items-center gap-2">
                <SafetyCertificateOutlined className="text-emerald-400 text-base" />
                <span className="text-xs font-semibold text-slate-200">
                  {parseCookieString(viewingAccount?.accessToken).datr && parseCookieString(viewingAccount?.accessToken).sb
                    ? '🟢 Đã nạp đầy đủ bộ Cookie kháng Checkpoint'
                    : '🟡 Bộ Cookie cơ bản (c_user + xs)'}
                </span>
              </div>
              <Button
                type="primary"
                size="small"
                icon={<CopyOutlined />}
                onClick={() => {
                  navigator.clipboard.writeText(viewingAccount?.accessToken || '');
                  message.success('Đã sao chép toàn bộ chuỗi Full Cookie!');
                }}
                className="bg-emerald-600 rounded-lg text-xs"
              >
                Sao chép Full Cookie
              </Button>
            </div>

            <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
              <div>
                <Text className="font-medium text-slate-300 block mb-1 text-xs"><code>c_user</code> (UID Facebook):</Text>
                <div className="flex gap-2">
                  <Input readOnly value={parseCookieString(viewingAccount?.accessToken).cUser} className="rounded-xl font-mono text-xs" />
                  <Button
                    icon={<CopyOutlined />}
                    onClick={() => {
                      navigator.clipboard.writeText(parseCookieString(viewingAccount?.accessToken).cUser);
                      message.success('Đã sao chép c_user!');
                    }}
                    className="rounded-xl"
                  />
                </div>
              </div>

              <div>
                <Text className="font-medium text-slate-300 block mb-1 text-xs"><code>xs</code> (Session token):</Text>
                <div className="flex gap-2">
                  <Input.Password readOnly value={parseCookieString(viewingAccount?.accessToken).xs} className="rounded-xl font-mono text-xs" />
                  <Button
                    icon={<CopyOutlined />}
                    onClick={() => {
                      navigator.clipboard.writeText(parseCookieString(viewingAccount?.accessToken).xs);
                      message.success('Đã sao chép xs!');
                    }}
                    className="rounded-xl"
                  />
                </div>
              </div>

              {parseCookieString(viewingAccount?.accessToken).datr && (
                <div>
                  <Text className="font-medium text-slate-300 block mb-1 text-xs"><code>datr</code> (Thẻ căn cước thiết bị):</Text>
                  <div className="flex gap-2">
                    <Input readOnly value={parseCookieString(viewingAccount?.accessToken).datr} className="rounded-xl font-mono text-xs" />
                    <Button
                      icon={<CopyOutlined />}
                      onClick={() => {
                        navigator.clipboard.writeText(parseCookieString(viewingAccount?.accessToken).datr);
                        message.success('Đã sao chép datr!');
                      }}
                      className="rounded-xl"
                    />
                  </div>
                </div>
              )}

              {parseCookieString(viewingAccount?.accessToken).sb && (
                <div>
                  <Text className="font-medium text-slate-300 block mb-1 text-xs"><code>sb</code> (Ràng buộc trình duyệt):</Text>
                  <div className="flex gap-2">
                    <Input readOnly value={parseCookieString(viewingAccount?.accessToken).sb} className="rounded-xl font-mono text-xs" />
                    <Button
                      icon={<CopyOutlined />}
                      onClick={() => {
                        navigator.clipboard.writeText(parseCookieString(viewingAccount?.accessToken).sb);
                        message.success('Đã sao chép sb!');
                      }}
                      className="rounded-xl"
                    />
                  </div>
                </div>
              )}

              {parseCookieString(viewingAccount?.accessToken).fr && (
                <div>
                  <Text className="font-medium text-slate-300 block mb-1 text-xs"><code>fr</code> (Mã bảo mật phiên):</Text>
                  <div className="flex gap-2">
                    <Input.Password readOnly value={parseCookieString(viewingAccount?.accessToken).fr} className="rounded-xl font-mono text-xs" />
                    <Button
                      icon={<CopyOutlined />}
                      onClick={() => {
                        navigator.clipboard.writeText(parseCookieString(viewingAccount?.accessToken).fr);
                        message.success('Đã sao chép fr!');
                      }}
                      className="rounded-xl"
                    />
                  </div>
                </div>
              )}

              {parseCookieString(viewingAccount?.accessToken).wd && (
                <div>
                  <Text className="font-medium text-slate-300 block mb-1 text-xs"><code>wd</code> (Kích thước màn hình):</Text>
                  <div className="flex gap-2">
                    <Input readOnly value={parseCookieString(viewingAccount?.accessToken).wd} className="rounded-xl font-mono text-xs" />
                    <Button
                      icon={<CopyOutlined />}
                      onClick={() => {
                        navigator.clipboard.writeText(parseCookieString(viewingAccount?.accessToken).wd);
                        message.success('Đã sao chép wd!');
                      }}
                      className="rounded-xl"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {avatarOpen && <PageAvatarModal accounts={accounts || []} close={() => setAvatarOpen(false)} />}
      {pasteOpen && <PagePasteModal vias={personalVias} accounts={accounts || []}
        close={() => setPasteOpen(false)}
        refresh={() => queryClient.invalidateQueries({ queryKey: ['socialAccounts'] })} />}
      <GraphPageImportModal
        open={graphImportOpen}
        onClose={() => setGraphImportOpen(false)}
        onDone={() => queryClient.invalidateQueries({ queryKey: ['socialAccounts'] })}
      />
      <FacebookBrowserLoginModal
        open={!!fbLoginModal}
        reloginAccount={fbLoginModal?.account}
        mode={fbLoginModal?.mode}
        scanOnlyAccount={fbLoginModal?.scanOnlyAccount}
        accounts={accounts || []}
        onClose={() => setFbLoginModal(null)}
        onOpenExtensionGuide={() => setExtensionModalOpen(true)}
      />

      {/* MODAL: Quick Update Cookie */}
      <QuickUpdateCookieModal
        open={quickCookieModalOpen}
        onClose={() => setQuickCookieModalOpen(false)}
        targetAccountId={quickCookieTargetId}
      />

      {/* MODAL: Extension 1-Click Sync Guide */}
      <Modal
        open={extensionModalOpen}
        onCancel={() => setExtensionModalOpen(false)}
        footer={[
          <Button key="close" onClick={() => setExtensionModalOpen(false)}>
            Đóng
          </Button>,
          <Button
            key="refresh"
            type="primary"
            icon={<SyncOutlined />}
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: ['socialAccounts'] });
              message.success('Đã làm mới danh sách kết nối!');
              setExtensionModalOpen(false);
            }}
            className="bg-blue-600 font-semibold"
          >
            Kiểm tra Nick mới
          </Button>,
        ]}
        width={680}
        centered
        className="dark-modal"
        title={
          <div className="flex items-center gap-2.5 text-slate-100 pb-2 border-b border-slate-800">
            <span className="w-8 h-8 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold">
              ⚡
            </span>
            <span className="font-semibold text-base">
              Đồng Bộ Facebook 1-Chạm Qua Chrome Extension (Dùng Cho Mọi Profile)
            </span>
          </div>
        }
      >
        <div className="space-y-4 pt-2 text-slate-200">
          <p className="text-[13px] text-slate-300 leading-relaxed m-0">
            Nếu bạn quản lý <b>nhiều Chrome Profile</b> (Profile 1, Profile 2, Nick A, Nick B...), bạn không cần copy cookie hay gõ mật khẩu. Chỉ cần dùng Extension ToolZutter có sẵn trong máy:
          </p>

          <div className="rounded-xl border border-blue-500/30 bg-blue-950/20 p-3.5 space-y-2">
            <div className="flex items-center gap-2 text-[13px] font-bold text-blue-300">
              <span className="w-5 h-5 rounded-full bg-blue-500/30 flex items-center justify-center text-xs">1</span>
              Cài tiện ích ToolZutter vào Chrome (Chỉ làm 1 lần)
            </div>
            <ol className="text-[13px] text-slate-200 space-y-1.5 pl-6 m-0 list-decimal">
              <li>Mở tab mới trên Chrome: <code className="bg-slate-800 px-1.5 py-0.5 rounded text-sky-400 font-mono">chrome://extensions/</code></li>
              <li>Bật công tắc <b>"Chế độ dành cho nhà phát triển" (Developer mode)</b> ở góc trên cùng bên phải.</li>
              <li>Bấm nút <b>"Tải tiện ích đã giải nén" (Load unpacked)</b> ở góc trên cùng bên trái.</li>
              <li>Chọn thư mục extension trên máy tính (nằm trong thư mục mã nguồn dự án):
                <div className="mt-1.5 flex items-center gap-2 bg-slate-900 p-2 rounded-lg border border-slate-700/80">
                  <span className="text-xs font-mono text-emerald-400 truncate flex-1">
                    auto-post-saas/extension
                  </span>
                  <Button
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => {
                      navigator.clipboard.writeText('auto-post-saas/extension');
                      message.success('Đã sao chép tên thư mục extension!');
                    }}
                    className="shrink-0 text-xs"
                  >
                    Sao chép tên thư mục
                  </Button>
                </div>
              </li>
            </ol>
          </div>

          <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3.5 space-y-2">
            <div className="flex items-center gap-2 text-[13px] font-bold text-amber-300">
              <span className="w-5 h-5 rounded-full bg-amber-500/30 flex items-center justify-center text-xs">2</span>
              Đồng bộ nick Facebook ở bất kỳ Profile nào (Mất 1 giây)
            </div>
            <ol className="text-[13px] text-slate-200 space-y-1.5 pl-6 m-0 list-decimal">
              <li>Mở bất kỳ Chrome Profile nào bạn đang đăng nhập Facebook.</li>
              <li>Bấm vào icon <b>ToolZutter (⚡)</b> trên thanh công cụ của Chrome.</li>
              <li>Chuyển sang tab <b>Cookie FB</b>.</li>
              <li>Bấm nút <b>"⚡ Đồng Bộ Nick Này Sang ToolZutter (1-Chạm)"</b>.</li>
            </ol>
            <div className="p-2 rounded-lg bg-emerald-950/40 border border-emerald-800/50 text-xs text-emerald-300 flex items-center gap-2 mt-2">
              <CheckCircleOutlined className="text-emerald-400 shrink-0" />
              <span><b>Tự động 100%:</b> Tool lập tức nhận diện Nick Via, lưu kết nối và quét sạch toàn bộ Fanpage mà Via đó quản trị!</span>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default Connections;
