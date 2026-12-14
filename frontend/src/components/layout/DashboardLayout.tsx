import { useMemo, useState, type CSSProperties } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Layout, Menu, Button, Avatar, Dropdown, Badge, Drawer, Grid, Tooltip,
  Progress, Popover, Input, Flex,
} from 'antd';
import {
  MenuOutlined, DashboardOutlined, UpOutlined,
  ClockCircleOutlined, DownloadOutlined, BellOutlined,
  UserOutlined, LogoutOutlined, ExclamationCircleOutlined,
  TeamOutlined, VideoCameraOutlined, PlayCircleOutlined, PictureOutlined,
  FacebookFilled, QuestionCircleOutlined, CalendarOutlined, BankOutlined,
  CodeOutlined, AimOutlined, LikeOutlined, FireOutlined, SearchOutlined, RadarChartOutlined,
  RobotOutlined, BgColorsOutlined, CloseOutlined, SafetyCertificateOutlined,
  DownOutlined, RightOutlined, SettingOutlined, DoubleLeftOutlined,
} from '@ant-design/icons';
import api from '../../config/axios';
import dayjs from 'dayjs';
import BrandLogo from '../BrandLogo';
import { useAuthStore } from '../../store/authStore';
import { resolveBackgroundImage, useBackgroundStore } from '../../store/backgroundStore';
import BackgroundPicker from './BackgroundPicker';
import SystemCheckModal from './SystemCheckModal';
import QueueFinishBadge from './QueueFinishBadge';
import LinkCheckBar from './LinkCheckBar';
import SystemEngineBadge from './SystemEngineBadge';

interface SocialAccountLite {
  id: number;
  platform?: string;
  accountType?: string;
  tokenStatus?: string;
  pageName?: string;
  platformAccountId?: string;
  accessToken?: string;
  postingIdentityAccountId?: number;
}

interface PostTargetItem {
  socialAccountId: number;
  accountName: string;
  platform: string;
  platformAccountId?: string;
  targetCount: number;
  actualCount: number;
  pendingCount?: number;
  totalPending?: number;
  achieved: boolean;
}

const { Header, Sider, Content } = Layout;
const { useBreakpoint } = Grid;

const navigation = [
  {
    type: 'group' as const, label: 'TỔNG QUAN', children: [
      { key: '/dashboard', icon: <DashboardOutlined />, label: 'Bảng điều khiển' },
    ]
  },
  {
    type: 'group' as const, label: 'NỘI DUNG', children: [
      { key: '/dashboard/news-studio', icon: <PictureOutlined />, label: 'Studio Ảnh Tin' },
      { key: '/dashboard/viral-hunter', icon: <FireOutlined className="app-nav-icon-amber" />, label: 'Săn bài Viral' },
      { key: '/dashboard/playwright', icon: <PlayCircleOutlined />, label: 'Đăng tự động' },
    ]
  },
  {
    type: 'group' as const, label: 'KÊNH & TÀI NGUYÊN', children: [
      { key: '/dashboard/connections', icon: <FacebookFilled />, label: 'Quản lý kết nối' },
    ]
  },
  {
    type: 'group' as const, label: 'HỆ THỐNG', children: [
      { key: '/dashboard/ai-settings', icon: <RobotOutlined className="app-nav-icon-cyan app-nav-icon-bold" />, label: 'Cấu hình AI' },
      // Trang quản trị key chỉ dành cho chủ phần mềm, ẩn khỏi bản Desktop giao khách
      ...(isTauri() ? [{ key: '/dashboard/users', icon: <TeamOutlined />, label: 'Người dùng' }] : []),
      ...(isTauri() ? [] : [{ key: '/dashboard/license', icon: <SafetyCertificateOutlined className="app-nav-icon-amber app-nav-icon-bold" />, label: 'Quản lý bản quyền' }]),
      { key: '/dashboard/logs', icon: <CodeOutlined />, label: 'Nhật ký hệ thống' },
    ]
  },
];

const pageMeta: Record<string, { title: string; description: string }> = {
  '/dashboard': { title: 'Tổng quan', description: 'Theo dõi hoạt động đăng bài và tình trạng hệ thống' },
  '/dashboard/news-studio': { title: 'Studio Ảnh Tin', description: 'Cào full bài báo, AI viết tiêu đề, ghép ảnh kiểu page tin tức rồi lên lịch đăng' },
  '/dashboard/viral-hunter': { title: 'Săn bài viral', description: '' },
  '/dashboard/queue': { title: 'Quản lý bài đăng', description: 'Lập lịch, kiểm tra trạng thái và xử lý bài đăng' },
  '/dashboard/playwright': { title: 'Đăng tự động', description: '' },
  '/dashboard/connections': { title: 'Quản lý kết nối', description: '' },
  '/dashboard/license': { title: 'Quản lý bản quyền', description: 'Kiểm soát ai đang dùng phần mềm, tạo key và khóa tức thì từ xa (Kill-Switch)' },
  '/dashboard/users': { title: 'Người dùng', description: 'Tài khoản đăng nhập trên máy này và giới hạn gói bản quyền' },
  '/dashboard/ai-settings': { title: 'Cấu hình AI', description: 'Quản lý API key AI dùng cho viết tiêu đề, săn viral và Studio' },
  '/dashboard/logs': { title: 'Nhật ký hệ thống', description: 'Theo dõi Worker, Backend và Frontend theo thời gian thực' },
};

import { isTauri } from '../../services/license.service';
import { useAppVersion } from './AppVersion';
import QuickUpdateCookieModal from '../modals/QuickUpdateCookieModal';

const DashboardLayout = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [quickCookieModalOpen, setQuickCookieModalOpen] = useState(false);
  const [quickCookieTargetId, setQuickCookieTargetId] = useState<number | undefined>(undefined);
  const [dismissCookieBanner, setDismissCookieBanner] = useState(() => sessionStorage.getItem('dismiss_cookie_banner') === '1');
  const [kpiPanelOpen, setKpiPanelOpen] = useState(false);
  const [bgPickerOpen, setBgPickerOpen] = useState(false);
  const [systemCheckOpen, setSystemCheckOpen] = useState(false);
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const backgroundId = useBackgroundStore((s) => s.backgroundId);
  const customImage = useBackgroundStore((s) => s.customImage);
  const shellStyle = { '--app-bg-image': resolveBackgroundImage(backgroundId, customImage) } as CSSProperties;
  const [kpiSearchText, setKpiSearchText] = useState('');
  const logout = useAuthStore((state) => state.logout);
  const screens = useBreakpoint();
  const isDesktop = !!screens.lg;
  const meta = pageMeta[location.pathname] || { title: 'PhuSocial', description: 'Nền tảng quản lý nội dung' };

  const { data: connections = [] } = useQuery({
    queryKey: ['socialAccounts'],
    queryFn: async () => (await api.get('/connections')).data as SocialAccountLite[],
  });
  // Lọc các Fanpage bị hết hạn cookie: nếu 1 page được quản lý bởi nhiều Via, chỉ coi là hết hạn nếu TẤT CẢ các Via quản lý page đó đều hết hạn!
  const pageIdsWithActiveCookie = useMemo(() => new Set(
    connections
      .filter((c) => c.platform !== 'FACEBOOK_GROUP' && c.tokenStatus === 'OK')
      .map((c) => c.platformAccountId || c.pageName)
      .filter(Boolean)
  ), [connections]);

  const expiredCookieAccounts = useMemo(() => {
    const map = new Map<string, SocialAccountLite>();
    for (const c of connections) {
      if (c.platform === 'FACEBOOK_GROUP') continue;
      const key = c.platformAccountId || c.pageName;
      if (!key) continue;
      // Nếu page này đã có ít nhất 1 via khác đang hoạt động tốt (OK), thì không tính là expired
      if (pageIdsWithActiveCookie.has(key)) continue;
      if (c.accountType === 'PERSONAL_COOKIE' && c.tokenStatus === 'EXPIRED' && !map.has(key)) {
        map.set(key, c);
      }
    }
    return Array.from(map.values());
  }, [connections, pageIdsWithActiveCookie]);
  const expiredCookieCount = expiredCookieAccounts.length;
  // Cookie thuộc về nick Via chứ không thuộc Page → gom Page hết hạn theo Via để báo "Via X hết hạn (N page)"
  const expiredVias = useMemo(() => {
    const isProfile = (a?: SocialAccountLite) => !!a && (a.platform === 'FACEBOOK_PROFILE' || a.accountType === 'PERSONAL_PROFILE_COOKIE');
    const map = new Map<string, { name: string; pages: string[]; firstId: number }>();
    for (const p of expiredCookieAccounts) {
      const cUser = p.accessToken?.match(/c_user=([^;]+)/)?.[1]?.trim();
      const via = connections.find((c) => c.id === p.postingIdentityAccountId)
        || connections.find((c) => isProfile(c) && !!cUser && c.platformAccountId === cUser);
      const key = via ? `v${via.id}` : cUser || `p${p.id}`;
      const name = (via?.pageName || '').replace(/^👤\s*Nick Cá Nhân\s*\((.*)\)$/, '$1') || (cUser ? `Nick ${cUser}` : p.pageName || p.platformAccountId || '');
      const entry = map.get(key) || { name, pages: [], firstId: p.id };
      entry.pages.push(p.pageName || p.platformAccountId || '');
      map.set(key, entry);
    }
    return Array.from(map.values());
  }, [expiredCookieAccounts, connections]);

  // Global KPI fetch — dùng cho floating button mọi trang
  const todayDate = dayjs().format('YYYY-MM-DD');
  const { data: todayTargets = [] } = useQuery({
    queryKey: ['postTargets', 'today', todayDate],
    queryFn: async () => (await api.get('/post-targets', { params: { from: todayDate, to: todayDate } })).data?.items as PostTargetItem[] || [],
    refetchInterval: 60000,
  });
  const activeTodayTargets = useMemo(() => todayTargets.filter((t) => t.targetCount > 0), [todayTargets]);
  const unmetKpiCount = activeTodayTargets.filter((t) => !t.achieved).length;
  const totalKpiCount = activeTodayTargets.length;

  // Gộp tất cả các Group & Fanpage/Profile đang có trong hệ thống
  const allDisplayTargets = useMemo(() => {
    const list: PostTargetItem[] = [...todayTargets];
    const existingAccountIds = new Set(list.map((t) => t.socialAccountId));

    connections.forEach((c) => {
      if (!existingAccountIds.has(c.id)) {
        list.push({
          socialAccountId: c.id,
          accountName: c.pageName || c.platformAccountId || `Kênh ${c.id}`,
          platform: c.platform || (c.accountType === 'PERSONAL_COOKIE' ? 'PERSONAL_COOKIE' : 'FACEBOOK_PAGE'),
          platformAccountId: c.platformAccountId,
          targetCount: 0,
          actualCount: 0,
          pendingCount: 0,
          totalPending: 0,
          achieved: false,
        });
      }
    });

    return list.sort((a, b) => {
      const aHasKpi = a.targetCount > 0;
      const bHasKpi = b.targetCount > 0;
      const aUnmet = aHasKpi && !a.achieved;
      const bUnmet = bHasKpi && !b.achieved;
      if (aUnmet && !bUnmet) return -1;
      if (!aUnmet && bUnmet) return 1;
      if (aHasKpi && !bHasKpi) return -1;
      if (!aHasKpi && bHasKpi) return 1;
      const aTotal = a.actualCount + (a.totalPending || 0);
      const bTotal = b.actualCount + (b.totalPending || 0);
      if (bTotal !== aTotal) return bTotal - aTotal;
      return a.accountName.localeCompare(b.accountName, 'vi');
    });
  }, [todayTargets, connections]);

  const filteredDisplayTargets = useMemo(() => {
    if (!kpiSearchText.trim()) return allDisplayTargets;
    const q = kpiSearchText.trim().toLowerCase();
    return allDisplayTargets.filter(
      (t) =>
        t.accountName.toLowerCase().includes(q) ||
        (t.platformAccountId && t.platformAccountId.toLowerCase().includes(q))
    );
  }, [allDisplayTargets, kpiSearchText]);

  const handleQuickFillTarget = (target: PostTargetItem) => {
    const account = connections.find((c) => c.id === target.socialAccountId || (target.platformAccountId && c.platformAccountId === target.platformAccountId));
    const platformAccountId = target.platformAccountId || account?.platformAccountId || String(target.socialAccountId || '');
    const isGroup = target.platform === 'FACEBOOK_GROUP' || target.platform?.includes('GROUP');
    const remaining = Math.max(0, target.targetCount - target.actualCount);

    setKpiPanelOpen(false);
    const params = new URLSearchParams({
      ...(isGroup ? { targetGroupId: platformAccountId } : { targetFanpageId: platformAccountId }),
      mode: isGroup ? 'GROUP_ONLY' : 'FANPAGE_ONLY',
      missing: String(remaining),
      groupName: target.accountName || account?.pageName || '',
      openBulk: '1',
      _t: String(Date.now()),
    });
    navigate(`/dashboard/playwright?${params.toString()}`);
  };

  // Bản Desktop: hiện người đang đăng nhập (bản web giữ tên quản trị cũ)
  const { data: desktopMe } = useQuery({
    queryKey: ['desktopMe'],
    queryFn: async () => (await api.get<{ displayName: string; login: string }>('/desktop/me')).data,
    enabled: isTauri(),
    staleTime: 60_000,
  });
  const appVersion = useAppVersion();
  const roleLabel = isTauri() ? `Desktop · ${appVersion.label}` : 'Quản trị viên';
  const profileName = isTauri() ? desktopMe?.displayName || desktopMe?.login || '' : 'Phú Admin';
  const profileInitials = profileName.split(/\s+/).filter(Boolean).slice(-2).map((w) => w[0]).join('').toUpperCase() || 'U';

  // Menu tài khoản: danh sách phẳng (không vòng sáng blur — WebKit của app desktop vẽ thành cục xanh đè avatar)
  const closeMenuThen = (fn: () => void) => () => {
    setProfileDropdownOpen(false);
    fn();
  };
  const renderUserDropdownCard = () => (
    <div className="udm">
      <div className="udm-head">
        <span className="udm-avatar">{profileInitials}</span>
        <div className="udm-who">
          <div className="udm-name">{profileName}</div>
          <div className="udm-role">{roleLabel}</div>
          {isTauri() ? (
            <div className={`udm-version ${appVersion.latest ? 'has-update' : ''}`}>
              {appVersion.latest ? `Có bản ${appVersion.latest} — mở lại app để cập nhật` : 'Đang dùng bản mới nhất'}
            </div>
          ) : (
            <div className="udm-version is-web">Phiên bản {appVersion.label}</div>
          )}
        </div>
      </div>

      <div className="udm-list">
        {!isTauri() && (
          <button type="button" className="udm-item" onClick={closeMenuThen(() => navigate('/'))}>
            <DashboardOutlined /> Trang chủ
          </button>
        )}
        <button type="button" className="udm-item" onClick={closeMenuThen(() => setBgPickerOpen(true))}>
          <BgColorsOutlined /> Hình nền
        </button>
        <button type="button" className="udm-item" onClick={closeMenuThen(() => navigate('/dashboard/ai-settings'))}>
          <RobotOutlined /> Cấu hình AI
        </button>
        <button type="button" className="udm-item" onClick={closeMenuThen(() => navigate('/dashboard/logs'))}>
          <CodeOutlined /> Nhật ký hệ thống
        </button>
        <button type="button" className="udm-item" onClick={closeMenuThen(() => setSystemCheckOpen(true))}>
          <SafetyCertificateOutlined /> Kiểm tra hệ thống
        </button>
      </div>

      <div className="udm-list udm-list-last">
        <button
          type="button"
          className="udm-item udm-item-danger"
          onClick={closeMenuThen(() => {
            logout();
            navigate('/login');
          })}
        >
          <LogoutOutlined /> Đăng xuất
        </button>
      </div>

    </div>
  );

  const kpiPanelContent = (
    <div style={{ width: 480, maxWidth: '90vw' }}>
      <div className="flex items-center justify-between mb-3 pb-2.5 border-b border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 text-base shadow-sm">
            <AimOutlined />
          </div>
          <div>
            <div className="text-[15px] font-black text-slate-100 tracking-tight">Mục tiêu KPI & Danh sách Nhóm</div>
            <div className="text-[13px] text-slate-300 font-medium">{dayjs().format('dddd, DD/MM/YYYY')} · {allDisplayTargets.length} kênh/nhóm</div>
          </div>
        </div>
        <span className={`text-[13px] font-bold px-3 py-1 rounded-full border shrink-0 whitespace-nowrap ${unmetKpiCount === 0 && totalKpiCount > 0
            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
            : 'bg-slate-800 text-slate-200 border-slate-700'
          }`}>
          {totalKpiCount === 0
            ? `${allDisplayTargets.length} Kênh/Nhóm`
            : unmetKpiCount === 0
              ? '✓ Đạt tất cả KPI'
              : `Còn ${unmetKpiCount} mục tiêu chưa đạt`}
        </span>
      </div>

      <div className="mb-3">
        <Input
          size="middle"
          prefix={<SearchOutlined className="text-slate-300 text-sm" />}
          placeholder="Tìm tên nhóm hoặc ID..."
          value={kpiSearchText}
          onChange={(e) => setKpiSearchText(e.target.value)}
          allowClear
          className="rounded-xl bg-slate-900 border-slate-700/80 text-slate-100 text-sm"
        />
      </div>

      {filteredDisplayTargets.length === 0 ? (
        <div className="text-center py-8">
          <div className="text-4xl mb-2">🔍</div>
          <div className="text-sm text-slate-300 font-medium">Không tìm thấy nhóm / kênh nào phù hợp.</div>
        </div>
      ) : (
        <div className="space-y-2.5" style={{ maxHeight: '60vh', overflowY: 'auto', paddingRight: 2 }}>
          {filteredDisplayTargets.map((t) => {
            const hasKpi = t.targetCount > 0;
            const actual = t.actualCount;
            const pendingToday = t.pendingCount || 0;
            const totalQueue = t.totalPending !== undefined ? t.totalPending : pendingToday;
            const totalPlanned = actual + totalQueue;
            const isFullyPublished = hasKpi && (t.achieved || actual >= t.targetCount);
            const isFullyScheduled = hasKpi && !isFullyPublished && totalPlanned >= t.targetCount;
            const remainingToSchedule = hasKpi ? Math.max(0, t.targetCount - totalPlanned) : 0;

            const scheduledPct = hasKpi
              ? (isFullyPublished ? 100 : isFullyScheduled ? 100 : Math.min(100, Math.round((totalPlanned / t.targetCount) * 100)))
              : (totalPlanned > 0 ? 100 : 0);

            return (
              <div
                key={t.socialAccountId}
                onClick={() => handleQuickFillTarget(t)}
                className="p-3.5 rounded-2xl border border-slate-800 bg-[#161f30] hover:border-slate-600 hover:bg-[#1b263b] transition-all cursor-pointer select-none group shadow-sm"
              >
                {/* Header: Avatar/Icon + Name + ID + Progress Ratio */}
                <div className="flex items-center justify-between gap-2.5 mb-2.5">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span className="w-7 h-7 rounded-lg bg-slate-800 border border-slate-700/70 flex items-center justify-center shrink-0">
                      {t.platform === 'FACEBOOK_GROUP'
                        ? <TeamOutlined className="text-cyan-400 text-sm" />
                        : <FacebookFilled className="text-blue-400 text-sm" />}
                    </span>
                    <span className="text-sm font-bold text-slate-100 truncate group-hover:text-white transition-colors" title={t.accountName}>
                      {t.accountName}
                    </span>
                    {t.platformAccountId && (
                      <span className="text-xs text-slate-300 font-mono px-1.5 py-0.5 rounded bg-slate-800/80 border border-slate-700/60 shrink-0">
                        {t.platformAccountId.slice(-4)}
                      </span>
                    )}
                  </div>
                  <div className="shrink-0">
                    {hasKpi ? (
                      isFullyPublished ? (
                        <span className="text-[13px] font-mono font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 rounded-lg">
                          {actual}/{t.targetCount} ✓
                        </span>
                      ) : isFullyScheduled ? (
                        <span className="text-[13px] font-mono font-bold text-cyan-200 bg-cyan-500/10 border border-cyan-500/25 px-2.5 py-1 rounded-lg">
                          {actual}/{t.targetCount} <span className="text-xs text-cyan-300 font-normal">(+{totalQueue})</span>
                        </span>
                      ) : (
                        <span className="text-[13px] font-mono font-bold text-slate-200 bg-slate-800 border border-slate-700 px-2.5 py-1 rounded-lg">
                          {actual}/{t.targetCount} {totalQueue > 0 && <span className="text-cyan-300 text-xs font-normal">(+{totalQueue})</span>}
                        </span>
                      )
                    ) : (
                      <span className="text-[13px] font-mono font-bold text-slate-300 bg-slate-800/80 border border-slate-700/60 px-2.5 py-1 rounded-lg">
                        {actual} đã đăng {totalQueue > 0 && <span className="text-cyan-300 text-xs font-normal">(+{totalQueue})</span>}
                      </span>
                    )}
                  </div>
                </div>

                {/* Progress bar */}
                <Progress
                  percent={scheduledPct}
                  size={[undefined, 5]}
                  strokeColor={
                    !hasKpi
                      ? (totalPlanned > 0 ? '#38bdf8' : '#475569')
                      : isFullyPublished
                        ? '#22c55e'
                        : isFullyScheduled
                          ? '#a855f7'
                          : scheduledPct >= 70
                            ? '#f59e0b'
                            : '#64748b'
                  }
                  railColor="rgba(255,255,255,0.06)"
                  showInfo={false}
                  className="!mb-2.5"
                />

                {/* Footer: Stat Badges (Left) & Action Button (Right) */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {/* Badge đã đăng */}
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md">
                      ✓ {actual} đã đăng
                    </span>

                    {/* Badge chờ đăng */}
                    {totalQueue > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-200 bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 rounded-md">
                        ⏳ {totalQueue} chờ đăng
                      </span>
                    )}

                    {/* Badge thiếu bài / Đủ KPI / Chưa đặt KPI */}
                    {hasKpi ? (
                      isFullyPublished ? (
                        <span className="inline-flex items-center text-xs font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded-md">
                          Hoàn thành
                        </span>
                      ) : isFullyScheduled ? (
                        <span className="inline-flex items-center text-xs font-semibold text-cyan-200 bg-cyan-500/10 border border-cyan-500/25 px-2 py-0.5 rounded-md">
                          Đủ 100% KPI
                        </span>
                      ) : (
                        <span className="inline-flex items-center text-xs font-semibold text-slate-300 bg-slate-800 border border-slate-700 px-2 py-0.5 rounded-md">
                          Thiếu {remainingToSchedule} bài
                        </span>
                      )
                    ) : (
                      <span className="inline-flex items-center text-xs font-semibold text-slate-300 bg-slate-800/80 border border-slate-700/60 px-2 py-0.5 rounded-md">
                        Chưa đặt KPI
                      </span>
                    )}
                  </div>

                  <Button
                    size="small"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleQuickFillTarget(t);
                    }}
                    className={`!text-xs !h-7 !px-3 rounded-lg font-bold shrink-0 whitespace-nowrap transition-all ${hasKpi && isFullyPublished
                        ? '!border-slate-700 !text-slate-300 !bg-slate-800 hover:!text-white'
                        : hasKpi && isFullyScheduled
                          ? '!border-cyan-500/30 !text-cyan-200 !bg-cyan-950/40 hover:!bg-cyan-900/60'
                          : '!border-none !bg-gradient-to-r !from-sky-500 !to-blue-600 !text-white hover:opacity-90'
                      }`}
                  >
                    {hasKpi
                      ? (isFullyPublished
                        ? '+ Thêm bài'
                        : isFullyScheduled
                          ? '✓ Đã đủ lịch'
                          : `Lên ${remainingToSchedule} bài`)
                      : 'Lên bài'}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const sidebar = (
    <Flex vertical className="app-sidebar-shell">
      <Flex
        align="center"
        justify={collapsed && isDesktop ? 'center' : undefined}
        className={`app-sidebar-brand app-sidebar-brand-box ${collapsed && isDesktop ? '' : 'app-sidebar-brand-pad'}`}
      >
        <BrandLogo compact={collapsed && isDesktop} light to="/" />
        {isDesktop && !collapsed && (
          <button
            type="button"
            className="sidebar-collapse-btn"
            aria-label="Thu gọn thanh bên"
            onClick={() => setCollapsed(true)}
          >
            <DoubleLeftOutlined />
          </button>
        )}
      </Flex>

      <div className="app-sidebar-scroll">
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[location.pathname]}
          items={navigation}
          inlineCollapsed={collapsed && isDesktop}
          onClick={({ key }) => {
            navigate(key);
            setMobileOpen(false);
          }}
          className="app-main-menu app-main-menu-text"
        />
      </div>
      <div className={`sidebar-account-wrap ${collapsed && isDesktop ? 'is-compact' : ''}`}>
        <Dropdown
          popupRender={renderUserDropdownCard}
          placement={collapsed && isDesktop ? 'topLeft' : 'top'}
          trigger={['click']}
          open={profileDropdownOpen}
          onOpenChange={setProfileDropdownOpen}
        >
          <button type="button" className="sidebar-account" aria-label="Tài khoản">
            <span className="sidebar-account-avatar">
              {profileInitials}
              <span className="sidebar-account-dot" aria-hidden="true" />
            </span>
            {!(collapsed && isDesktop) && (
              <>
                <span className="sidebar-account-who">
                  <span className="sidebar-account-name">{profileName}</span>
                  <span className="sidebar-account-role" title={appVersion.latest ? `Có bản ${appVersion.latest}, mở lại app để cập nhật` : undefined}>
                    {isTauri() ? appVersion.label : `${roleLabel} · ${appVersion.label}`}
                    {appVersion.latest && <span className="sidebar-account-update"> · có bản mới</span>}
                  </span>
                </span>
                <span className="sidebar-account-caret" aria-hidden="true">
                  <UpOutlined />
                  <DownOutlined />
                </span>
              </>
            )}
          </button>
        </Dropdown>
      </div>
    </Flex>
  );

  return (
    <Layout className="dashboard-shell app-shell-min" style={shellStyle}>
      {isDesktop ? (
        <Sider trigger={null} collapsible collapsed={collapsed} theme="dark" width={256} collapsedWidth={88} className="app-sidebar app-sidebar-sticky">
          {sidebar}
        </Sider>
      ) : (
        <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} placement="left" size={256} closable={false}>{sidebar}</Drawer>
      )}

      <Layout className="app-main-column">
        <Header className="app-topbar app-topbar-bar overflow-hidden" style={{ lineHeight: 'normal', height: 60 }}>
          <Flex align="center" className="min-w-0 flex-1 pr-2 sm:pr-4">
            <Button
              type="text"
              icon={<MenuOutlined />}
              onClick={() => isDesktop ? setCollapsed(!collapsed) : setMobileOpen(true)}
              aria-label={isDesktop && !collapsed ? 'Thu gọn menu' : 'Mở menu'}
              className="topbar-icon-btn topbar-menu-btn"
            />
          </Flex>

          <Flex align="center" gap={8} className="app-topbar-actions shrink-0">
            <div className="topbar-status">
              <SystemEngineBadge />
              <span className="topbar-status-sep" aria-hidden="true" />
              <QueueFinishBadge />
            </div>
            <Tooltip title={expiredCookieCount > 0 ? `${expiredVias.length} Via hết hạn cookie (${expiredCookieCount} page) — bấm để cập nhật` : 'Không có cảnh báo'}>
              <Badge count={expiredCookieCount} size="small" offset={[-2, 2]}>
                <Button
                  type="text"
                  icon={<BellOutlined />}
                  className={`topbar-icon-btn ${expiredCookieCount > 0 ? 'is-alert' : ''}`}
                  onClick={() => {
                    if (expiredCookieCount > 0) {
                      setQuickCookieTargetId(expiredCookieAccounts[0]?.id);
                      setQuickCookieModalOpen(true);
                    } else {
                      navigate('/dashboard/connections');
                    }
                  }}
                  aria-label="Cảnh báo"
                />
              </Badge>
            </Tooltip>
          </Flex>
        </Header>

        {/* Cảnh báo cookie hết hạn (duy nhất, mọi trang). Chỉ tính Fanpage, không tính Group */}
        {expiredCookieCount > 0 && !dismissCookieBanner && (
          <div className="cookie-alert" role="alert">
            <ExclamationCircleOutlined className="cookie-alert-ic" />
            <div className="cookie-alert-text">
              <b>
                {expiredVias.length === 1
                  ? `Via ${expiredVias[0].name} hết hạn cookie`
                  : `${expiredVias.length} Via hết hạn cookie: ${expiredVias.map((v) => v.name).join(', ')}`}
              </b>
              <span>{expiredCookieCount} page đang bị ảnh hưởng: {expiredCookieAccounts.map((a) => a.pageName || a.platformAccountId).join(', ')}</span>
            </div>
            <Button
              type="primary"
              danger
              onClick={() => {
                setQuickCookieTargetId(expiredCookieAccounts[0]?.id);
                setQuickCookieModalOpen(true);
              }}
            >
              Cập nhật Cookie
            </Button>
            <Button
              type="text"
              icon={<CloseOutlined />}
              onClick={() => {
                setDismissCookieBanner(true);
                sessionStorage.setItem('dismiss_cookie_banner', '1');
              }}
              className="cookie-alert-close"
              title="Ẩn cảnh báo trong phiên này"
              aria-label="Ẩn cảnh báo"
            />
          </div>
        )}

        <Content className="dashboard-content app-content-box">
          {!['/dashboard', '/dashboard/news-studio', '/dashboard/viral-hunter'].includes(location.pathname) && (
            <div className="app-page-head">
              <h1 className="app-page-head-title">{meta.title}</h1>
              {meta.description && <p className="app-page-head-desc">{meta.description}</p>}
            </div>
          )}
          <Outlet />
        </Content>

        <QuickUpdateCookieModal
          open={quickCookieModalOpen}
          onClose={() => setQuickCookieModalOpen(false)}
          targetAccountId={quickCookieTargetId}
        />

        <BackgroundPicker open={bgPickerOpen} onClose={() => setBgPickerOpen(false)} />
        <SystemCheckModal open={systemCheckOpen} onClose={() => setSystemCheckOpen(false)} />
      </Layout>

      {/* Mobile Bottom Navigation Bar */}
      <Flex align="center" justify="space-around" className="mobile-bottom-nav mobile-bottom-nav-bar">
        {[
          { path: '/dashboard', icon: <DashboardOutlined />, label: 'Tổng quan' },
          { path: '/dashboard/playwright', icon: <PlayCircleOutlined />, label: 'Đăng bài' },
          { path: '/dashboard/news-studio', icon: <PictureOutlined />, label: 'Ảnh tin' },
          { path: '/dashboard/viral-hunter', icon: <FireOutlined />, label: 'Viral' },
          { path: '/dashboard/connections', icon: <FacebookFilled />, label: 'Fanpage' },
        ].map(({ path, icon, label }) => (
          <button
            key={path}
            onClick={() => navigate(path)}
            className={`mobile-bottom-nav-item ${location.pathname === path ? 'is-active' : ''}`}
          >
            <span className="mobile-bottom-nav-icon">{icon}</span>
            <span>{label}</span>
          </button>
        ))}
      </Flex>
    </Layout>
  );
};

export default DashboardLayout;
