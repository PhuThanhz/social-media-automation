import React, { useState, useMemo } from 'react';
import { App, Button, Card, Dropdown, Input, Pagination, Select, Table, Tooltip, Popconfirm } from 'antd';
import type { TableProps } from 'antd';
import {
  ClockCircleOutlined,
  RedoOutlined,
  HistoryOutlined,
  MoreOutlined,
  DeleteOutlined,
  ThunderboltOutlined,
  ScheduleOutlined,
  WarningOutlined,
  SwapOutlined,
  TeamOutlined,
  SearchOutlined,
  ClearOutlined,
  CloseOutlined,
  ThunderboltFilled,
  ApartmentOutlined,
  ExportOutlined,
  UpOutlined,
  DownOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { useQueryClient } from '@tanstack/react-query';
import api from '../../config/axios';
import { POSTING_WINDOW_QUERY_KEY } from '../../components/common/postingSchedule';
import type { GroupStatItem, PendingPageBreakdownItem, PostQueue, SocialAccount } from './types';
import { EMPTY_GROUP_STAT, PAGE_PALETTE, stripEmojiPrefix, detectPostMedia, queueDisplayTime, queueDayLabel, queueGroupKey, QUEUE_STATUS_LABEL, type PostMediaType } from './shared';
import ExportPendingLinksModal from './ExportPendingLinksModal';

interface HistoryPanelProps {
  selectedRowKeys: React.Key[];
  setSelectedRowKeys: React.Dispatch<React.SetStateAction<React.Key[]>>;
  /** Xếp lại lịch theo cài đặt chung: ids = chỉ các bài này, bỏ trống = cả hàng đợi. */
  onRepack: (ids?: React.Key[], gapSeconds?: number) => void;
  /** Rải đều các bài của toàn bộ các nhóm suốt cả ngày (xen kẽ nhóm, không dồn cục). */
  onSpreadGroups?: (ids?: React.Key[]) => void;
  isBulkProcessing: boolean;
  setReassignModalVisible: React.Dispatch<React.SetStateAction<boolean>>;
  setReassignSelectedNicks: React.Dispatch<React.SetStateAction<string[]>>;
  isReassigning: boolean;
  onRebalanceVias?: (ids?: React.Key[]) => Promise<void>;
  setResetFailedModalVisible: React.Dispatch<React.SetStateAction<boolean>>;
  historyGroupFilter: string;
  setHistoryGroupFilter: React.Dispatch<React.SetStateAction<string>>;
  setHistoryPageFilter: React.Dispatch<React.SetStateAction<string>>;
  historyPageFilter: string;
  setHistoryStatusFilter: React.Dispatch<React.SetStateAction<string>>;
  historyStatusFilter: string;
  historyMediaTypeFilter: PostMediaType;
  setHistoryMediaTypeFilter: React.Dispatch<React.SetStateAction<PostMediaType>>;
  historySearchText: string;
  setHistorySearchText: React.Dispatch<React.SetStateAction<string>>;
  historyOpen: boolean;
  setHistoryOpen: React.Dispatch<React.SetStateAction<boolean>>;
  groupAccountsWithId: SocialAccount[];
  resolvePosterIdentityName: (record: PostQueue) => string;
  posts: PostQueue[];
  isLoading: boolean;
  postCounts: { all: number; processing: number; pending: number; published: number; failed: number; };
  filteredHistoryPosts: PostQueue[];
  groupStatsMap: Map<string, GroupStatItem>;
  currentPendingDistribution: { scopeTitle: string; isGroupScope: boolean; totalPending: number; pagesList: PendingPageBreakdownItem[]; };
  handleBulkPublishNow: () => Promise<void>;
  handleBulkDelete: () => Promise<void>;
  handleRetryAllFailed: () => Promise<void>;
  handleDeleteAllFailed: () => Promise<void>;
  columns: TableProps<PostQueue>['columns'];
  historyTablePage: { current: number; pageSize: number };
  setHistoryTablePage: React.Dispatch<React.SetStateAction<{ current: number; pageSize: number }>>;
}

// Số kiểu Việt: 12.157
const fmtNum = (n: number) => (n || 0).toLocaleString('vi-VN');

const pendingScheduleLabel = (scheduledAt?: string, status?: string) => {
  if (status === 'PROCESSING') return 'Đang đăng';
  if (!scheduledAt) return 'Chưa xếp lịch';
  const scheduled = dayjs(scheduledAt);
  if (!scheduled.isValid()) return 'Chưa xếp lịch';
  const now = dayjs();
  if (scheduled.isSame(now, 'day')) return `Hôm nay ${scheduled.format('HH:mm')}`;
  if (scheduled.isSame(now.add(1, 'day'), 'day')) return `Ngày mai ${scheduled.format('HH:mm')}`;
  return scheduled.format('DD/MM HH:mm');
};

// Tab "Hàng đợi & lịch sử" của PlaywrightPoster; chỉ mount khi đang mở tab, state lọc/phân trang giữ ở cha
export default function HistoryPanel({
  selectedRowKeys,
  setSelectedRowKeys,
  onRepack,
  onSpreadGroups,
  isBulkProcessing,
  setReassignModalVisible,
  setReassignSelectedNicks,
  isReassigning,
  onRebalanceVias,
  setResetFailedModalVisible,
  historyGroupFilter,
  setHistoryGroupFilter,
  setHistoryPageFilter,
  historyPageFilter,
  setHistoryStatusFilter,
  historyStatusFilter,
  historyMediaTypeFilter,
  setHistoryMediaTypeFilter,
  historySearchText,
  setHistorySearchText,
  historyOpen,
  setHistoryOpen,
  groupAccountsWithId,
  resolvePosterIdentityName,
  posts,
  isLoading,
  postCounts,
  filteredHistoryPosts,
  groupStatsMap,
  currentPendingDistribution,
  handleBulkPublishNow,
  handleBulkDelete,
  handleRetryAllFailed,
  handleDeleteAllFailed,
  columns,
  historyTablePage,
  setHistoryTablePage,
}: HistoryPanelProps) {
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const [prioritizingGroupId, setPrioritizingGroupId] = useState<string | null>(null);
  const handlePrioritizeGroup = async (groupId: string, groupLabel?: string) => {
    if (!groupId || prioritizingGroupId) return;
    setPrioritizingGroupId(groupId);
    try {
      const res = await api.post('/queue/prioritize-group', { groupId });
      message.success(res.data?.message || `Đã đưa nhóm ${groupLabel || groupId} lên làn ưu tiên!`);
      queryClient.invalidateQueries({ queryKey: ['postQueue'] });
      queryClient.invalidateQueries({ queryKey: ['postQueuePlaywright'] });
      queryClient.invalidateQueries({ queryKey: POSTING_WINDOW_QUERY_KEY });
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể ưu tiên nhóm này');
    } finally {
      setPrioritizingGroupId(null);
    }
  };
  const [overviewTab, setOverviewTab] = useState<'GROUPS' | 'PAGES'>('GROUPS');
  const [showEmptyTargets, setShowEmptyTargets] = useState(false);
  // Nhóm không có hoạt động mà page thì có (VD: toàn bài "chỉ đăng page") → tự mở tab Fanpage, trừ khi người dùng đã tự chọn tab
  const overviewTabPicked = React.useRef(false);
  const groupsActive = groupAccountsWithId.some((g) => {
    const st = groupStatsMap.get(g.platformAccountId);
    return !!st && (st.publishedToday > 0 || st.pendingCount > 0 || st.failedCount > 0);
  });
  const pagesActive = currentPendingDistribution.pagesList.some((p) => p.count > 0 || (p.publishedToday || 0) > 0 || (p.failedCount || 0) > 0);
  React.useEffect(() => {
    if (!overviewTabPicked.current && !groupsActive && pagesActive) setOverviewTab('PAGES');
  }, [groupsActive, pagesActive]);
  const [overviewCollapsed, setOverviewCollapsed] = useState(() => localStorage.getItem('ph.overviewCollapsed') === '1');
  const toggleOverviewCollapsed = () => {
    setOverviewCollapsed((v) => {
      localStorage.setItem('ph.overviewCollapsed', v ? '0' : '1');
      return !v;
    });
  };
  const [exportLinksModalVisible, setExportLinksModalVisible] = useState(false);
  const [exportSelectedOnly, setExportSelectedOnly] = useState(false);

  // Thống kê phân loại Media (Video / Ảnh / Text) theo trạng thái đang chọn
  const mediaBreakdown = useMemo(() => {
    const targetPosts = (posts || []).filter((p) => {
      if (historyStatusFilter === 'ALL') return true;
      if (historyStatusFilter === 'PROCESSING') return p.status === 'PROCESSING';
      if (historyStatusFilter === 'PENDING') return p.status === 'PENDING';
      if (historyStatusFilter === 'PUBLISHED') return p.status === 'PUBLISHED';
      if (historyStatusFilter === 'FAILED') return p.status === 'FAILED';
      return true;
    });

    let video = 0;
    let image = 0;
    let text = 0;
    let colorBg = 0;

    targetPosts.forEach((p) => {
      const info = detectPostMedia(p);
      if (info.type === 'VIDEO') video++;
      else if (info.type === 'IMAGE') image++;
      else if (info.type === 'COLOR_BACKGROUND') colorBg++;
      else text++;
    });

    return { all: targetPosts.length, video, image, text, colorBg };
  }, [posts, historyStatusFilter]);
  // ===== Dòng thời gian: phân trang theo bài rồi chèn tiêu đề nhóm "trạng thái · ngày" =====
  const groupCounts = useMemo(() => {
    const m = new Map<string, number>();
    filteredHistoryPosts.forEach((p) => {
      const k = queueGroupKey(p);
      m.set(k, (m.get(k) || 0) + 1);
    });
    return m;
  }, [filteredHistoryPosts]);
  const pageCount = Math.max(1, Math.ceil(filteredHistoryPosts.length / historyTablePage.pageSize));
  const timelinePage = Math.min(historyTablePage.current, pageCount);
  const timelineRows = useMemo(() => {
    const start = (timelinePage - 1) * historyTablePage.pageSize;
    const slice = filteredHistoryPosts.slice(start, start + historyTablePage.pageSize);
    const rows: any[] = [];
    let prev = '';
    slice.forEach((p) => {
      const k = queueGroupKey(p);
      if (k !== prev) {
        rows.push({ __group: true, key: `g:${k}:${p.id}`, status: p.status, label: `${QUEUE_STATUS_LABEL[p.status] || p.status} · ${queueDayLabel(queueDisplayTime(p))}`, count: groupCounts.get(k) || 0 });
        prev = k;
      }
      rows.push(p);
    });
    return rows;
  }, [filteredHistoryPosts, timelinePage, historyTablePage.pageSize, groupCounts]);
  const timelineColumns = useMemo(() => (columns || []).map((col: any, i: number) => ({
    ...col,
    onCell: (record: any) => (record.__group ? { colSpan: i === 0 ? (columns || []).length : 0 } : (col.onCell?.(record) || {})),
    render: (value: any, record: any, index: number) => {
      if (!record.__group) return col.render ? col.render(value, record, index) : value;
      if (i !== 0) return null;
      return (
        <div className="qt-group">
          <i />
          <b>{record.label}</b>
          <span>{fmtNum(record.count)} bài</span>
        </div>
      );
    },
  })), [columns]);

  return (
    <Card
      className="poster-history-card border border-slate-700/60 bg-slate-900/90 shadow-lg rounded-2xl overflow-hidden backdrop-blur-md"
      styles={{ body: { display: historyOpen ? 'block' : 'none', padding: '16px 20px 20px' } }}
      title={
        <div className="ph-head">
          <div className="ph-head-title">
            <HistoryOutlined />
            <span>Lịch sử & Hàng đợi bài đăng</span>
            <em title={(posts?.length || 0) < postCounts.all ? `Trang này tải ${fmtNum(posts?.length || 0)} bài gần nhất trong tổng ${fmtNum(postCounts.all)} bài` : undefined}>
              {(filteredHistoryPosts?.length || 0) < (posts?.length || 0) ? `Đang lọc ${fmtNum(filteredHistoryPosts?.length || 0)} / ` : ''}
              {(posts?.length || 0) < postCounts.all
                ? `${fmtNum(posts?.length || 0)} bài gần nhất (tổng ${fmtNum(postCounts.all)})`
                : `${fmtNum(posts?.length || 0)} bài`}
            </em>
          </div>

          <div className="ph-head-actions">
            {postCounts.failed > 0 && (
              <span className="ph-failed">
                <Popconfirm
                  title="Đăng lại tất cả bài lỗi?"
                  description={`Kích hoạt xuất bản lại cho ${postCounts.failed} bài bị lỗi.`}
                  onConfirm={handleRetryAllFailed}
                  okText="Đăng lại"
                  cancelText="Hủy"
                >
                  <Button size="small" icon={<RedoOutlined />} loading={isBulkProcessing} className="ph-btn ph-btn-warn">
                    Đăng lại {postCounts.failed} bài lỗi
                  </Button>
                </Popconfirm>
                <Dropdown
                  trigger={['click']}
                  placement="bottomRight"
                  menu={{
                    items: [
                      { key: 'reset', icon: <ThunderboltOutlined />, label: `Chuyển về Chờ đăng (${postCounts.failed})`, onClick: () => setResetFailedModalVisible(true) },
                      {
                        key: 'del', danger: true, icon: <DeleteOutlined />, label: `Xoá tất cả bài lỗi (${postCounts.failed})`,
                        onClick: () => modal.confirm({
                          title: 'Xoá vĩnh viễn tất cả bài lỗi?',
                          content: `${postCounts.failed} bài lỗi sẽ bị xoá khỏi CSDL, không khôi phục được.`,
                          okText: 'Xoá hết',
                          okButtonProps: { danger: true },
                          cancelText: 'Hủy',
                          onOk: () => handleDeleteAllFailed(),
                        }),
                      },
                    ],
                  }}
                >
                  <Button size="small" icon={<MoreOutlined />} className="ph-btn ph-btn-warn ph-btn-icon" aria-label="Thao tác khác với bài lỗi" />
                </Dropdown>
              </span>
            )}
            {postCounts.pending > 1 && onRebalanceVias && (
              <Popconfirm
                title="Cân bằng tất cả bài đang chờ qua các Via?"
                description="Chia đều toàn bộ bài đang chờ qua các Via đang hoạt động (bỏ qua Via tạm dừng/hết cookie) và xếp lại lịch chạy song song."
                okText="Cân bằng ngay"
                cancelText="Hủy"
                onConfirm={() => onRebalanceVias()}
              >
                <Button size="small" icon={<SwapOutlined />} loading={isReassigning} disabled={isBulkProcessing} className="ph-btn"
                  title="Tự động chia đều hàng đợi sang các Via đang rảnh">
                  Cân bằng Via
                </Button>
              </Popconfirm>
            )}
            {postCounts.pending > 0 && (
              <Button
                size="small"
                icon={<ExportOutlined />}
                onClick={() => {
                  setExportSelectedOnly(false);
                  setExportLinksModalVisible(true);
                }}
                className="ph-btn"
                title="Xem và xuất toàn bộ link các bài đang chờ đăng"
              >
                Xuất link chờ ({postCounts.pending})
              </Button>
            )}
            <Button size="small" onClick={() => setHistoryOpen((open) => !open)} className="ph-btn ph-btn-ghost">
              {historyOpen ? 'Thu gọn' : 'Xem lịch sử'}
            </Button>
          </div>
        </div>
      }
    >
      {/* THANH THAO TÁC HÀNG LOẠT GỌN GÀNG, THẲNG HÀNG */}
      {selectedRowKeys.length > 0 && (
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 px-4 py-2.5 mb-4 rounded-2xl bg-slate-900/95 border border-slate-700/80 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center gap-2.5 text-xs">
            <span className="px-2.5 py-1 rounded-lg font-mono font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
              Đã chọn {selectedRowKeys.length} bài
            </span>
            <span className="hidden sm:inline text-slate-400 font-medium">Thao tác hàng loạt:</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              size="small"
              type="primary"
              icon={<ThunderboltOutlined />}
              loading={isBulkProcessing}
              onClick={handleBulkPublishNow}
              className="bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs rounded-xl h-8 px-3.5 border-none shadow-sm transition-all"
            >
              Đăng ngay tất cả
            </Button>

            <Button
              size="small"
              icon={<ExportOutlined />}
              disabled={isBulkProcessing}
              onClick={() => {
                setExportSelectedOnly(true);
                setExportLinksModalVisible(true);
              }}
              className="bg-sky-600/25 hover:bg-sky-600/35 text-sky-200 border border-sky-500/40 font-semibold text-xs rounded-xl h-8 px-3 transition-all"
              title="Xuất danh sách link của các bài viết đã chọn"
            >
              Xuất link đã chọn ({selectedRowKeys.length})
            </Button>

            <Button
              size="small"
              icon={<ApartmentOutlined />}
              disabled={isBulkProcessing}
              onClick={() => onSpreadGroups ? onSpreadGroups(selectedRowKeys.length > 0 ? selectedRowKeys : undefined) : onRepack(selectedRowKeys.length > 0 ? selectedRowKeys : undefined)}
              className="bg-indigo-600/30 hover:bg-blue-600/30 text-indigo-200 border border-indigo-500/40 font-bold text-xs rounded-xl h-8 px-3 transition-all"
            >
              Rải đều các nhóm
            </Button>

            <Button
              size="small"
              icon={<ScheduleOutlined />}
              disabled={isBulkProcessing}
              onClick={() => onRepack(selectedRowKeys.length > 0 ? selectedRowKeys : undefined)}
              className="bg-slate-800/90 hover:bg-slate-700/90 text-slate-200 border border-slate-700 font-medium text-xs rounded-xl h-8 px-3 transition-all"
            >
              Xếp lại lịch
            </Button>

            <Popconfirm
              title="Xếp lịch Đăng nhanh 1 phút/bài (2 Worker)?"
              description="Hệ thống sẽ xếp lại các bài được chọn chạy song song qua 2 Worker, mỗi phút giải phóng 2 bài."
              okText="Đồng ý"
              cancelText="Hủy"
              onConfirm={() => onRepack(selectedRowKeys.length > 0 ? selectedRowKeys : undefined, 60)}
            >
              <Button
                size="small"
                icon={<ThunderboltOutlined />}
                disabled={isBulkProcessing}
                className="bg-amber-500/25 hover:bg-amber-500/35 text-amber-300 border border-amber-500/40 font-bold text-xs rounded-xl h-8 px-3 transition-all cursor-pointer shadow-sm"
                title="Tốc độ tối đa: 2 Worker song song, cách 1 phút/bài"
              >
                Đăng nhanh 2 Worker (1p)
              </Button>
            </Popconfirm>

            <Popconfirm
              title="Dãn cách 20 phút/bài?"
              description="Hệ thống sẽ xếp lại các bài được chọn (hoặc cả hàng đợi) cách nhau đúng 20 phút để chống spam."
              okText="Đồng ý"
              cancelText="Hủy"
              onConfirm={() => onRepack(selectedRowKeys.length > 0 ? selectedRowKeys : undefined, 1200)}
            >
              <Button
                size="small"
                icon={<ClockCircleOutlined />}
                disabled={isBulkProcessing}
                className="bg-emerald-600/25 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/40 font-bold text-xs rounded-xl h-8 px-3 transition-all cursor-pointer"
                title="Tự động giãn cách 20 phút mỗi bài (Chuẩn chống spam Facebook)"
              >
                ⏱️ Dãn 20p (An toàn)
              </Button>
            </Popconfirm>

            <Button
              size="small"
              icon={<SwapOutlined />}
              disabled={isBulkProcessing || isReassigning}
              onClick={() => {
                setReassignSelectedNicks([]);
                setReassignModalVisible(true);
              }}
              className="bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40 font-semibold text-xs rounded-xl h-8 px-3 transition-all"
            >
              Đổi Nick / Chia tải
            </Button>

            {onRebalanceVias && selectedRowKeys.length > 1 && (
              <Popconfirm
                title={`Cân bằng ${selectedRowKeys.length} bài đã chọn qua các Via?`}
                description="Các bài PENDING được chọn sẽ chia đều sang các Via đang hoạt động và tự giãn lịch."
                okText="Cân bằng"
                cancelText="Hủy"
                onConfirm={() => onRebalanceVias(selectedRowKeys)}
              >
                <Button
                  size="small"
                  icon={<ThunderboltFilled />}
                  loading={isReassigning}
                  disabled={isBulkProcessing}
                  className="bg-violet-600/25 hover:bg-violet-600/35 text-violet-200 border border-violet-400/40 font-semibold text-xs rounded-xl h-8 px-3 transition-all"
                >
                  Cân bằng Via ({selectedRowKeys.length})
                </Button>
              </Popconfirm>
            )}

            <Popconfirm
              title="Xác nhận xóa hàng loạt"
              description={`Bạn có chắc muốn xóa ${selectedRowKeys.length} bài viết này khỏi hàng đợi?`}
              onConfirm={handleBulkDelete}
              okText="Xóa luôn"
              cancelText="Hủy"
              okButtonProps={{ danger: true }}
            >
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                loading={isBulkProcessing}
                className="bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 font-medium text-xs rounded-xl h-8 px-3 transition-all"
              >
                Xóa đã chọn
              </Button>
            </Popconfirm>

            <Button
              size="small"
              type="text"
              icon={<CloseOutlined />}
              onClick={() => setSelectedRowKeys([])}
              className="text-slate-400 hover:text-white text-xs h-8 px-2.5 transition-all"
            >
              Bỏ chọn
            </Button>
          </div>
        </div>
      )}

      {/* Hàng 1: tab trạng thái phẳng (gạch chân), số đếm chữ thường */}
      <div className="ph-status-tabs" role="tablist" aria-label="Lọc theo trạng thái">
        {([
          { key: 'ALL', label: 'Tất cả', count: postCounts.all, tone: 'all' },
          { key: 'PROCESSING', label: 'Đang đăng', count: postCounts.processing, tone: 'live' },
          { key: 'PENDING', label: 'Chờ đăng', count: postCounts.pending, tone: 'pending' },
          { key: 'PUBLISHED', label: 'Đã đăng', count: postCounts.published, tone: 'ok' },
          { key: 'FAILED', label: 'Lỗi đăng', count: postCounts.failed, tone: 'error' },
        ]).map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={historyStatusFilter === tab.key}
            onClick={() => setHistoryStatusFilter(tab.key)}
            className={`ph-status-tab is-${tab.tone}${historyStatusFilter === tab.key ? ' is-active' : ''}${tab.count === 0 && tab.key !== 'ALL' ? ' is-zero' : ''}`}
          >
            {tab.key !== 'ALL' && <i aria-hidden="true" />}
            <span>{tab.label}</span>
            <b>{fmtNum(tab.count)}</b>
          </button>
        ))}
      </div>

      {/* Hàng 2: định dạng + nhóm/fanpage + tìm kiếm trên cùng một dòng */}
      <div className="ph-filter-row">
        <Select
          size="middle"
          value={historyMediaTypeFilter}
          onChange={(val) => setHistoryMediaTypeFilter(val)}
          className="ph-filter-media"
          popupMatchSelectWidth={false}
          options={[
            { value: 'ALL', label: `Mọi định dạng (${fmtNum(mediaBreakdown.all)})` },
            { value: 'VIDEO', label: `Video / Reels (${fmtNum(mediaBreakdown.video)})` },
            { value: 'IMAGE', label: `Hình ảnh (${fmtNum(mediaBreakdown.image)})` },
            { value: 'TEXT', label: `Chỉ chữ / Nền màu (${fmtNum(mediaBreakdown.text + mediaBreakdown.colorBg)})` },
          ]}
        />

        <Select
          size="middle"
          value={historyPageFilter !== 'ALL' ? `PAGE:${historyPageFilter}` : historyGroupFilter}
          onChange={(val) => {
            if (val.startsWith('PAGE:')) {
              setHistoryGroupFilter('ALL');
              setHistoryPageFilter(val.replace('PAGE:', ''));
              setOverviewTab('PAGES');
            } else {
              setHistoryGroupFilter(val);
              setHistoryPageFilter('ALL');
              setOverviewTab('GROUPS');
            }
          }}
          className="ph-filter-target"
          suffixIcon={<TeamOutlined className="text-slate-400" />}
          showSearch
          optionFilterProp="label"
          popupMatchSelectWidth={false}
          options={[
            { value: 'ALL', label: 'Tất cả nhóm & fanpage' },
            {
              label: `Fanpage / Nick đăng (${currentPendingDistribution.pagesList.length})`,
              options: currentPendingDistribution.pagesList.map((p) => ({
                value: `PAGE:${p.pageName}`,
                label: `${p.isAnon ? '[Nick] ' : '[Page] '}${p.pageName} (Chờ ${p.count} · Đã đăng ${p.publishedToday || 0}${p.failedCount ? ` · Lỗi ${p.failedCount}` : ''})`,
              })),
            },
            {
              label: `Nhóm đích (${groupAccountsWithId.length})`,
              options: groupAccountsWithId.map((g) => {
                const stat = groupStatsMap.get(g.platformAccountId) || EMPTY_GROUP_STAT;
                const groupName = stripEmojiPrefix(g.pageName) || g.platformAccountId;
                return {
                  value: g.platformAccountId,
                  label: `${groupName} · #${g.id} (Đã đăng ${stat.publishedToday} · Chờ ${stat.pendingCount} · Lỗi ${stat.failedCount})`,
                };
              }),
            },
          ]}
        />

        <Input
          size="middle"
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder="Tìm theo tiêu đề, nội dung hoặc ID..."
          value={historySearchText}
          onChange={(e) => setHistorySearchText(e.target.value)}
          allowClear
          className="ph-filter-search"
        />

        {(historyGroupFilter !== 'ALL' || historyPageFilter !== 'ALL' || historyStatusFilter !== 'ALL' || historyMediaTypeFilter !== 'ALL' || historySearchText) && (
          <Button
            size="middle"
            icon={<ClearOutlined />}
            onClick={() => {
              setHistoryGroupFilter('ALL');
              setHistoryPageFilter('ALL');
              setHistoryStatusFilter('ALL');
              setHistoryMediaTypeFilter('ALL');
              setHistorySearchText('');
            }}
            className="ph-btn ph-btn-ghost shrink-0"
          >
            Xóa bộ lọc
          </Button>
        )}
      </div>

      {/* THỐNG KÊ CHI TIẾT THEO TỪNG NHÓM HOẶC THEO FANPAGE */}
      {(groupAccountsWithId.length > 0 || currentPendingDistribution.pagesList.length > 0) && (() => {
        const totalPublishedToday = groupAccountsWithId.reduce((acc, g) => acc + (groupStatsMap.get(g.platformAccountId)?.publishedToday || 0), 0);
        const totalPending = groupAccountsWithId.reduce((acc, g) => acc + (groupStatsMap.get(g.platformAccountId)?.pendingCount || 0), 0);
        const totalFailed = groupAccountsWithId.reduce((acc, g) => acc + (groupStatsMap.get(g.platformAccountId)?.failedCount || 0), 0);

        const totalPagesPending = currentPendingDistribution.pagesList.reduce((acc, p) => acc + (p.count || 0), 0);
        const totalPagesPublished = currentPendingDistribution.pagesList.reduce((acc, p) => acc + (p.publishedToday || 0), 0);
        const totalPagesFailed = currentPendingDistribution.pagesList.reduce((acc, p) => acc + (p.failedCount || 0), 0);

        const isGroups = overviewTab === 'GROUPS';
        const sumPublished = isGroups ? totalPublishedToday : totalPagesPublished;
        const sumPending = isGroups ? totalPending : totalPagesPending;
        const sumFailed = isGroups ? totalFailed : totalPagesFailed;
        const hasSelection = isGroups ? historyGroupFilter !== 'ALL' : historyPageFilter !== 'ALL';

        return (
          <div className={`ph-overview${overviewCollapsed ? ' is-collapsed' : ''}`}>
            <div className="ph-overview-head">
              <div className="ph-overview-switch" role="tablist" aria-label="Xem theo">
                <button type="button" role="tab" aria-selected={isGroups} className={isGroups ? 'is-active' : ''} onClick={() => { overviewTabPicked.current = true; setOverviewTab('GROUPS'); }}>
                  Nhóm đích <b>{groupAccountsWithId.length}</b>
                </button>
                <button type="button" role="tab" aria-selected={!isGroups} className={!isGroups ? 'is-active' : ''} onClick={() => { overviewTabPicked.current = true; setOverviewTab('PAGES'); }}>
                  Fanpage / Nick <b>{currentPendingDistribution.pagesList.length}</b>
                </button>
              </div>

              <div className="ph-overview-stats">
                <span>Hôm nay</span>
                <span className="is-ok">{fmtNum(sumPublished)} đã đăng</span>
                <span className="is-pending">{fmtNum(sumPending)} chờ</span>
                {sumFailed > 0 && <span className="is-error">{fmtNum(sumFailed)} lỗi</span>}
                {isGroups && postCounts.processing > 0 && <span className="is-live">{fmtNum(postCounts.processing)} đang chạy</span>}
              </div>

              <div className="ph-overview-actions">
                {isGroups && historyGroupFilter !== 'ALL' && (groupStatsMap.get(historyGroupFilter)?.pendingCount || 0) > 0 && (
                  <Popconfirm
                    title="Đưa nhóm đang chọn lên làn ưu tiên (Fast-Lane)?"
                    description="Toàn bộ bài chờ của nhóm này sẽ chạy ngay bằng các Via đồng quản trị luân phiên; nhóm khác tự nhường nhẹ ra sau."
                    okText="Ưu tiên ngay"
                    cancelText="Hủy"
                    onConfirm={() => handlePrioritizeGroup(historyGroupFilter)}
                  >
                    <Button
                      size="small"
                      icon={<ThunderboltFilled />}
                      loading={prioritizingGroupId === historyGroupFilter}
                      className="border-amber-500/50 text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 font-semibold text-xs"
                    >
                      Ưu tiên nhóm này
                    </Button>
                  </Popconfirm>
                )}
                {hasSelection && (
                  <Button
                    size="small"
                    type="text"
                    icon={<ClearOutlined />}
                    onClick={() => {
                      setHistoryGroupFilter('ALL');
                      setHistoryPageFilter('ALL');
                    }}
                    className="ph-overview-link"
                  >
                    Bỏ chọn {isGroups ? 'nhóm' : 'page'}
                  </Button>
                )}
                <Button
                  size="small"
                  type="text"
                  className="ph-overview-link"
                  icon={overviewCollapsed ? <DownOutlined /> : <UpOutlined />}
                  onClick={toggleOverviewCollapsed}
                >
                  {overviewCollapsed ? 'Mở' : 'Thu gọn'}
                </Button>
              </div>
            </div>

            {!overviewCollapsed && (() => {
              // Bảng số liệu từng nhóm/page: luôn đủ cột, nhóm có hoạt động lên đầu, số 0 để mờ
              type PendingHoverItem = { id: React.Key; scheduledAt?: string; status?: string };
              type TargetRow = { key: string; name: string; sub?: string; isAnon?: boolean; published: number; pending: number; failed: number; next: string; pendingItems: PendingHoverItem[]; selected: boolean; onClick: () => void };
              const rows: TargetRow[] = isGroups
                ? groupAccountsWithId.map((g) => {
                  const stat = groupStatsMap.get(g.platformAccountId) || EMPTY_GROUP_STAT;
                  const selected = historyGroupFilter === g.platformAccountId;
                  return {
                    key: g.platformAccountId,
                    name: stripEmojiPrefix(g.pageName) || g.platformAccountId,
                    sub: `#${g.id}`,
                    published: stat.publishedToday,
                    pending: stat.pendingCount,
                    failed: stat.failedCount,
                    next: stat.pendingCount > 0 && stat.nextScheduledAt
                      ? `${dayjs(stat.nextScheduledAt).format('HH:mm')}${stat.todayFinishTimeText ? ` · xong ${stat.todayFinishTimeText}` : ''}`
                      : '',
                    pendingItems: (stat._pendingDates || []).map((scheduledAt, index) => ({
                      id: `${g.platformAccountId}-${index}`,
                      scheduledAt,
                      status: 'PENDING',
                    })),
                    selected,
                    onClick: () => {
                      setHistoryGroupFilter(selected ? 'ALL' : g.platformAccountId);
                      setHistoryPageFilter('ALL');
                    },
                  };
                })
                : currentPendingDistribution.pagesList.map((p) => {
                  const selected = historyPageFilter === p.pageName;
                  const pendingItems = filteredHistoryPosts
                    .filter((post) =>
                      (post.status === 'PENDING' || post.status === 'PROCESSING')
                      && (resolvePosterIdentityName(post) || 'Chưa gán Page') === p.pageName
                    )
                    .sort((a, b) => {
                      if (a.status === 'PROCESSING' && b.status !== 'PROCESSING') return -1;
                      if (b.status === 'PROCESSING' && a.status !== 'PROCESSING') return 1;
                      const aTime = a.scheduledAt ? dayjs(a.scheduledAt).valueOf() : Number.MAX_SAFE_INTEGER;
                      const bTime = b.scheduledAt ? dayjs(b.scheduledAt).valueOf() : Number.MAX_SAFE_INTEGER;
                      return aTime - bTime;
                    })
                    .map((post) => ({ id: post.id, scheduledAt: post.scheduledAt, status: post.status }));
                  return {
                    key: p.pageName,
                    name: p.pageName,
                    isAnon: p.isAnon,
                    sub: p.isAnon ? 'Nick' : undefined,
                    published: p.publishedToday || 0,
                    pending: p.count || 0,
                    failed: p.failedCount || 0,
                    next: p.count > 0 ? `${p.percent}% tải` : '',
                    pendingItems,
                    selected,
                    onClick: () => setHistoryPageFilter(selected ? 'ALL' : p.pageName),
                  };
                });
              const score = (r: TargetRow) => (r.failed > 0 ? 3 : r.pending > 0 ? 2 : r.published > 0 ? 1 : 0);
              rows.sort((a, b) => score(b) - score(a) || b.pending - a.pending || b.published - a.published || a.name.localeCompare(b.name, 'vi'));
              const LIMIT = 8;
              const visible = showEmptyTargets ? rows : rows.filter((r, i) => i < LIMIT || r.selected);
              const noun = isGroups ? 'nhóm' : 'page';
              return (
                <>
                  <div className="ph-tcards" role="list" aria-label={`Số liệu hôm nay theo ${noun}`}>
                    {visible.map((r) => {
                      const shownPendingItems = r.pendingItems.slice(0, 8);
                      const hiddenPendingCount = Math.max(0, r.pending - shownPendingItems.length);
                      const firstSchedule = shownPendingItems[0]
                        ? pendingScheduleLabel(shownPendingItems[0].scheduledAt, shownPendingItems[0].status)
                        : null;
                      return (
                        <Tooltip
                          key={r.key}
                          placement="right"
                          mouseEnterDelay={0.2}
                          overlayClassName="ph-schedule-tooltip"
                          title={(
                            <div className="ph-schedule-tip">
                              <div className="ph-schedule-tip-title">{r.name}</div>
                              {r.pending > 0 ? (
                                <>
                                  <div className="ph-schedule-tip-meta">{fmtNum(r.pending)} bài đang chờ đăng</div>
                                  <div className="ph-schedule-tip-list">
                                    {shownPendingItems.map((item, index) => (
                                      <div key={item.id}>
                                        <span>{index + 1}.</span>
                                        <b>{pendingScheduleLabel(item.scheduledAt, item.status)}</b>
                                        {typeof item.id === 'number' && <em>#{item.id}</em>}
                                      </div>
                                    ))}
                                    {hiddenPendingCount > 0 && <small>+{fmtNum(hiddenPendingCount)} bài khác</small>}
                                  </div>
                                </>
                              ) : (
                                <div className="ph-schedule-tip-meta">Không có bài đang chờ</div>
                              )}
                              <div className="ph-schedule-tip-action">{r.selected ? 'Bấm để bỏ lọc' : `Bấm để lọc theo ${noun}`}</div>
                            </div>
                          )}
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            className={`ph-tcard${r.selected ? ' is-selected' : ''}${r.pending === 0 && r.published === 0 && r.failed === 0 ? ' is-idle' : ''}`}
                            onClick={r.onClick}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                r.onClick();
                              }
                            }}
                            aria-label={`${r.name}, ${r.pending} bài đang chờ${firstSchedule ? `, bài kế tiếp ${firstSchedule}` : ''}. ${r.selected ? 'Bấm để bỏ lọc' : `Bấm để lọc theo ${noun}`}`}
                          >
                            <span className="ph-tcard-head">
                              <i className={r.failed > 0 ? 'is-error' : r.pending > 0 ? 'is-pending' : r.published > 0 ? 'is-ok' : ''} />
                              <b>{r.name}</b>
                              {r.sub && <em>{r.sub}</em>}
                            </span>
                            <span className="ph-tcard-stats">
                              <span className={r.published > 0 ? 'is-ok' : 'is-zero'}><strong>{fmtNum(r.published)}</strong><small>Đã đăng</small></span>
                              <span className={r.pending > 0 ? 'is-pending' : 'is-zero'}><strong>{fmtNum(r.pending)}</strong><small>Đang chờ</small></span>
                              <span className={r.failed > 0 ? 'is-error' : 'is-zero'}><strong>{fmtNum(r.failed)}</strong><small>Lỗi</small></span>
                            </span>
                            <span className="ph-tcard-bar" aria-hidden="true">
                              <i className="is-ok" style={{ flexGrow: r.published }} />
                              <i className="is-pending" style={{ flexGrow: r.pending }} />
                              <i className="is-error" style={{ flexGrow: r.failed }} />
                            </span>
                            <span className={`ph-tcard-foot flex items-center justify-between gap-2${r.next ? '' : ' is-zero'}`}>
                              <span className="truncate">
                                {isGroups ? 'Kế tiếp: ' : 'Phân bổ: '}{r.next || '—'}
                              </span>
                              {isGroups && r.pending > 0 && (
                                <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                                  <Popconfirm
                                    title={`Ưu tiên chạy ngay ${fmtNum(r.pending)} bài nhóm "${r.name}"?`}
                                    description="Đan xen đa Via chạy liên tục, các nhóm khác tự nhường nhẹ ra sau."
                                    okText="Chạy ngay"
                                    cancelText="Hủy"
                                    onConfirm={() => handlePrioritizeGroup(r.key, r.name)}
                                  >
                                    <button
                                      type="button"
                                      disabled={prioritizingGroupId === r.key}
                                      className="ph-prio"
                                      title="Đẩy nhóm này lên làn ưu tiên (Fast-Lane)"
                                    >
                                      {prioritizingGroupId === r.key ? '...' : 'Ưu tiên'}
                                    </button>
                                  </Popconfirm>
                                </span>
                              )}
                            </span>
                          </div>
                        </Tooltip>
                      );
                    })}
                  </div>
                  {rows.length > LIMIT && (
                    <button type="button" className="ph-tstats-more" onClick={() => setShowEmptyTargets((v) => !v)}>
                      {showEmptyTargets ? 'Thu gọn danh sách' : `Xem cả ${rows.length} ${noun}`}
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        );
      })()}

      {/* PHÂN BỔ PAGE ĐANG CHỜ ĐĂNG — bản gọn: 1 dòng tiêu đề, 1 thanh tỷ lệ, danh sách Page phẳng */}
      {currentPendingDistribution.totalPending > 0 && (() => {
        const dist = currentPendingDistribution;
        const heavy = dist.pagesList[0];
        const showImbalance = dist.pagesList.length > 1 && heavy && heavy.percent >= 60 && dist.totalPending >= 4;
        const hasFilter = historyGroupFilter !== 'ALL' || historyPageFilter !== 'ALL' || historySearchText.trim() !== '';
        const pickHeavyToSplit = () => {
          const targetIds = filteredHistoryPosts
            .filter(
              (p) =>
                (p.status === 'PENDING' || p.status === 'PROCESSING') &&
                (resolvePosterIdentityName(p) || 'Chưa gán Page') === heavy.pageName
            )
            .map((p) => p.id);
          if (targetIds.length > 0) {
            setSelectedRowKeys(targetIds);
            setReassignModalVisible(true);
            message.info(`Đã chọn ${targetIds.length} bài của "${heavy.pageName}". Chọn thêm Page/Nick khác để chia đều.`);
          }
        };
        return (
          <div className="pd-card">
            <div className="pd-head">
              <div className="pd-title">
                <span className="pd-title-main">Phân bổ Page chờ đăng</span>
                <span className="pd-title-meta">
                  {dist.scopeTitle} · {dist.totalPending.toLocaleString()} bài chờ
                  {historyPageFilter !== 'ALL' && <> · đang lọc <b>{historyPageFilter}</b></>}
                </span>
              </div>
              <div className="pd-actions">
                {historyPageFilter !== 'ALL' && (
                  <Button size="small" type="text" icon={<ClearOutlined />} onClick={() => setHistoryPageFilter('ALL')}>
                    Bỏ lọc
                  </Button>
                )}
                <Dropdown
                  trigger={['click']}
                  menu={{
                    items: [
                      ...(hasFilter
                        ? [{
                            key: 'repack-filtered',
                            icon: <ScheduleOutlined />,
                            label: 'Xếp lại lịch các bài đang lọc',
                            onClick: () => {
                              const targetIds = filteredHistoryPosts
                                .filter((p) => p.status === 'PENDING' || p.status === 'PROCESSING')
                                .map((p) => p.id);
                              onRepack(targetIds.length > 0 ? targetIds : undefined);
                            },
                          }]
                        : []),
                      {
                        key: 'spread',
                        icon: <ApartmentOutlined />,
                        label: 'Rải đều các nhóm cả ngày',
                        onClick: () => onSpreadGroups?.(),
                      },
                      {
                        key: 'gap20',
                        icon: <ClockCircleOutlined />,
                        label: 'Dãn đều 20 phút/bài',
                        onClick: () => modal.confirm({
                          title: 'Dãn cách 20 phút/bài cho toàn bộ hàng đợi?',
                          content: `Xếp lại ${dist.totalPending} bài đang chờ cách đều nhau đúng 20 phút (chống checkpoint/spam Facebook).`,
                          okText: 'Dãn 20 phút',
                          cancelText: 'Hủy',
                          onOk: () => onRepack(undefined, 1200),
                        }),
                      },
                      { type: 'divider' as const },
                      {
                        key: 'export',
                        icon: <ExportOutlined />,
                        label: `Xuất / xem link chờ (${dist.totalPending})`,
                        onClick: () => {
                          setExportSelectedOnly(false);
                          setExportLinksModalVisible(true);
                        },
                      },
                    ],
                  }}
                >
                  <Button size="small" icon={<MoreOutlined />}>Thao tác khác</Button>
                </Dropdown>
                <Button type="primary" size="small" icon={<ScheduleOutlined />} onClick={() => onRepack()}>
                  Xếp lại hàng đợi
                </Button>
              </div>
            </div>

            {dist.pagesList.length > 0 && (
              <div className="pd-bar">
                {dist.pagesList.filter((p) => p.count > 0).map((p) => {
                  const idx = dist.pagesList.indexOf(p);
                  const dim = historyPageFilter !== 'ALL' && historyPageFilter !== p.pageName;
                  return (
                    <Tooltip key={p.pageName} title={`${p.pageName}: ${p.count} bài (${p.percent}%)`}>
                      <div
                        className="pd-bar-seg"
                        style={{ width: `${p.percent}%`, background: PAGE_PALETTE[idx % PAGE_PALETTE.length].fill, opacity: dim ? 0.25 : 1 }}
                        onClick={() => setHistoryPageFilter(historyPageFilter === p.pageName ? 'ALL' : p.pageName)}
                      />
                    </Tooltip>
                  );
                })}
              </div>
            )}

            <div className="pd-list">
              {dist.pagesList.map((p, idx) => {
                const isActive = historyPageFilter === p.pageName;
                return (
                  <div
                    key={p.pageName}
                    role="button"
                    tabIndex={0}
                    className={`pd-item${isActive ? ' is-active' : ''}${p.count === 0 ? ' is-empty' : ''}`}
                    onClick={() => setHistoryPageFilter(isActive ? 'ALL' : p.pageName)}
                    onKeyDown={(e) => { if (e.key === 'Enter') setHistoryPageFilter(isActive ? 'ALL' : p.pageName); }}
                    title={isActive ? 'Bỏ lọc' : `Lọc bài của ${p.pageName}`}
                  >
                    <span className="pd-dot" style={{ background: PAGE_PALETTE[idx % PAGE_PALETTE.length].fill }} />
                    <span className="pd-name">{p.pageName}</span>
                    <span className="pd-count">{p.count}</span>
                  </div>
                );
              })}
            </div>

            {showImbalance && (
              <div className="pd-warn">
                <WarningOutlined />
                <span><b>{heavy.pageName}</b> đang gánh {heavy.count}/{dist.totalPending} bài ({heavy.percent}%).</span>
                <Button size="small" type="link" onClick={pickHeavyToSplit}>Chia lại cho Page khác</Button>
              </div>
            )}
          </div>
        );
      })()}

      <Table
        className="history-table qt-table"
        rowSelection={{
          selectedRowKeys,
          // Dòng tiêu đề nhóm không chọn được và không lọt vào danh sách chọn
          onChange: (keys) => setSelectedRowKeys(keys.filter((k) => !String(k).startsWith('g:'))),
          getCheckboxProps: (record: any) => ({ disabled: !!record.__group }),
        }}
        columns={timelineColumns}
        dataSource={timelineRows}
        rowKey={(record: any) => (record.__group ? record.key : record.id)}
        loading={isLoading}
        locale={{ emptyText: 'Chưa có bài đăng nào khớp với bộ lọc hiện tại' }}
        pagination={false}
        scroll={{ x: 760 }}
        sticky={{ offsetHeader: 0 }}
        rowClassName={(record: any) =>
          record.__group ? `qt-group-row qt-group-${String(record.status).toLowerCase()}` : `history-row history-row-${(record.status || 'PENDING').toLowerCase()}`
        }
      />
      {filteredHistoryPosts.length > historyTablePage.pageSize && (
        <div className="qt-pager">
          <Pagination
            size="small"
            current={timelinePage}
            pageSize={historyTablePage.pageSize}
            total={filteredHistoryPosts.length}
            showSizeChanger
            pageSizeOptions={['10', '20', '50']}
            showTotal={(total, range) => `${range[0]}–${range[1]} / ${fmtNum(total)} bài`}
            onChange={(current, pageSize) => setHistoryTablePage({ current, pageSize })}
          />
        </div>
      )}

      <ExportPendingLinksModal
        open={exportLinksModalVisible}
        onClose={() => setExportLinksModalVisible(false)}
        posts={posts || []}
        selectedRowKeys={selectedRowKeys}
        initialSelectedOnly={exportSelectedOnly}
      />
    </Card>
  );
}
