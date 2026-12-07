import { memo, useState, useEffect } from 'react';
import type React from 'react';
import {
  Button,
  Select,
  Tag,
  Table,
  Space,
  Modal,
  Alert,
  Progress,
  Tooltip,
} from 'antd';
import { ClockCircleOutlined, CheckCircleOutlined, CloseCircleOutlined, StopOutlined, TeamOutlined, SyncOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { UseMutationResult } from '@tanstack/react-query';
import { stripEmojiPrefix } from './shared';
import type { SocialAccount } from './types';
import type { BatchJoinStatus } from './useGroupMembership';

interface GroupCheckModalProps {
  kpiFanpageAccounts: SocialAccount[];
  groupIdentityMap: Map<number, SocialAccount>;
  setGroupIdentityMutation: UseMutationResult<any, any, { groupId: number; fanpageConnectionId: number; }, unknown>;
  groupAccountsWithId: SocialAccount[];
  groupCheckModalVisible: boolean;
  setGroupCheckModalVisible: React.Dispatch<React.SetStateAction<boolean>>;
  groupCheckingMap: Record<number, boolean>;
  groupJoiningMap: Record<number, boolean>;
  checkSingleGroupMutation: UseMutationResult<any, any, number, unknown>;
  checkAllGroupsMutation: UseMutationResult<any, any, void, unknown>;
  joinGroupMutation: UseMutationResult<any, any, number, unknown>;
  activeSelectedFanpageIds?: string[];
  activeSelectedGroupIds?: string[];
  batchJoinStatus?: BatchJoinStatus | null;
  startBatchJoinMutation?: UseMutationResult<BatchJoinStatus, any, { fanpageConnectionIds: number[]; groupIds: string[] }, unknown>;
  stopBatchJoinMutation?: UseMutationResult<BatchJoinStatus, any, void, unknown>;
}

// Kiểm tra tư cách thành viên & sức khỏe nhóm — tách từ PlaywrightPoster, state vẫn nằm ở trang cha
function GroupCheckModal({
  kpiFanpageAccounts,
  groupIdentityMap,
  setGroupIdentityMutation,
  groupAccountsWithId,
  groupCheckModalVisible,
  setGroupCheckModalVisible,
  groupCheckingMap,
  groupJoiningMap,
  checkSingleGroupMutation,
  checkAllGroupsMutation,
  joinGroupMutation,
  activeSelectedFanpageIds = [],
  activeSelectedGroupIds = [],
  batchJoinStatus,
  startBatchJoinMutation,
  stopBatchJoinMutation,
}: GroupCheckModalProps) {
  const [batchPageIds, setBatchPageIds] = useState<number[]>([]);
  const [batchGroupIds, setBatchGroupIds] = useState<string[]>([]);

  // Khi mở modal, nạp sẵn danh sách Page & Nhóm đang chọn (từ combo/form hiện tại)
  useEffect(() => {
    if (!groupCheckModalVisible) return;
    const parsedPageIds = activeSelectedFanpageIds
      .map((val) => Number(String(val).split(':').pop()))
      .filter((n) => Number.isFinite(n) && n > 0);
    setBatchPageIds(parsedPageIds);
    setBatchGroupIds(activeSelectedGroupIds.filter(Boolean));
  }, [groupCheckModalVisible, activeSelectedFanpageIds, activeSelectedGroupIds]);

  const batchPct = batchJoinStatus && batchJoinStatus.total > 0
    ? Math.round((batchJoinStatus.completed / batchJoinStatus.total) * 100)
    : 0;

  return (
    <Modal
      title={
        <div className="flex items-center gap-2">
          <TeamOutlined className="text-blue-500 text-lg" />
          <span className="font-bold">Kiểm Tra Tư Cách Thành Viên & Sức Khỏe Nhóm Facebook</span>
        </div>
      }
      open={groupCheckModalVisible}
      onCancel={() => setGroupCheckModalVisible(false)}
      width={800}
      footer={[
        <Button key="close" onClick={() => setGroupCheckModalVisible(false)}>
          Đóng
        </Button>,
        <Button
          key="scanAll"
          icon={<SyncOutlined spin={checkAllGroupsMutation.isPending} />}
          loading={checkAllGroupsMutation.isPending}
          onClick={() => checkAllGroupsMutation.mutate()}
          type="primary"
          className="!bg-blue-600 font-bold"
        >
          Quét tất cả nhóm
        </Button>,
      ]}
    >
      <div className="py-2 space-y-4">
        <Alert
          type="info"
          showIcon
          message="Điều kiện đăng bài vào Group Facebook"
          description="Để đăng bài vào Group tự động không bị lỗi, Fanpage hoặc Nick cá nhân của bạn bắt buộc phải là Thành viên của Group đó và có quyền đăng bài (ô tạo bài viết sẵn sàng)."
          className="rounded-xl mb-3"
        />

        {startBatchJoinMutation && (
          <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-950/20 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="font-semibold text-emerald-300 flex items-center gap-1.5 text-sm">
                <ThunderboltOutlined /> Tự động cho nhiều Page xin vào nhiều Group
              </div>
              <span className="text-xs text-slate-400">
                Chạy ngầm tuần tự từng cặp ({batchPageIds.length} Page × {batchGroupIds.length} Group = {batchPageIds.length * batchGroupIds.length} lượt)
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Danh sách Page ({batchPageIds.length}/{kpiFanpageAccounts.length})</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="text-sky-400 hover:text-sky-300 bg-transparent border-0 p-0 cursor-pointer"
                      onClick={() => setBatchPageIds(kpiFanpageAccounts.map((fp) => fp.id))}
                    >
                      Chọn hết
                    </button>
                    <button
                      type="button"
                      className="text-slate-400 hover:text-slate-200 bg-transparent border-0 p-0 cursor-pointer"
                      onClick={() => setBatchPageIds([])}
                    >
                      Bỏ chọn
                    </button>
                  </div>
                </div>
                <Select
                  mode="multiple"
                  size="small"
                  allowClear
                  showSearch
                  maxTagCount={2}
                  className="w-full"
                  placeholder="Chọn các Page muốn cho vào nhóm"
                  value={batchPageIds}
                  onChange={setBatchPageIds}
                  optionFilterProp="label"
                  options={kpiFanpageAccounts.map((fp) => ({ value: fp.id, label: fp.pageName || `#${fp.id}` }))}
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Danh sách Group ({batchGroupIds.length}/{groupAccountsWithId.length})</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="text-sky-400 hover:text-sky-300 bg-transparent border-0 p-0 cursor-pointer"
                      onClick={() => setBatchGroupIds(groupAccountsWithId.map((g) => String(g.platformAccountId || '')).filter(Boolean))}
                    >
                      Chọn hết
                    </button>
                    <button
                      type="button"
                      className="text-slate-400 hover:text-slate-200 bg-transparent border-0 p-0 cursor-pointer"
                      onClick={() => setBatchGroupIds([])}
                    >
                      Bỏ chọn
                    </button>
                  </div>
                </div>
                <Select
                  mode="multiple"
                  size="small"
                  allowClear
                  showSearch
                  maxTagCount={2}
                  className="w-full"
                  placeholder="Chọn các Group đích"
                  value={batchGroupIds}
                  onChange={setBatchGroupIds}
                  optionFilterProp="label"
                  options={groupAccountsWithId
                    .filter((g) => Boolean(g.platformAccountId))
                    .map((g) => ({ value: String(g.platformAccountId), label: stripEmojiPrefix(g.pageName) }))}
                />
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                size="small"
                type="primary"
                className="!bg-emerald-600 font-semibold"
                icon={<TeamOutlined />}
                disabled={Boolean(batchJoinStatus?.running) || batchPageIds.length === 0 || batchGroupIds.length === 0}
                loading={startBatchJoinMutation.isPending}
                onClick={() => startBatchJoinMutation.mutate({ fanpageConnectionIds: batchPageIds, groupIds: batchGroupIds })}
              >
                Bắt đầu cho các Page tự vào Group
              </Button>
              {batchJoinStatus?.running && stopBatchJoinMutation && (
                <Button
                  size="small"
                  danger
                  loading={stopBatchJoinMutation.isPending}
                  onClick={() => stopBatchJoinMutation.mutate()}
                >
                  Dừng
                </Button>
              )}
              {batchJoinStatus && batchJoinStatus.total > 0 && (
                <span className="text-xs text-slate-300">
                  {batchJoinStatus.completed}/{batchJoinStatus.total} • Đã là TV: <b className="text-emerald-400">{batchJoinStatus.alreadyMember}</b> • Vào ngay/Gửi YC: <b className="text-sky-400">{batchJoinStatus.joined + batchJoinStatus.requested}</b> • Lỗi: <b className="text-rose-400">{batchJoinStatus.failed}</b>
                </span>
              )}
            </div>
            {batchJoinStatus && batchJoinStatus.total > 0 && (
              <div className="space-y-1.5">
                <Progress percent={batchPct} size="small" status={batchJoinStatus.running ? 'active' : 'normal'} />
                {batchJoinStatus.running && batchJoinStatus.currentPageName && (
                  <div className="text-xs text-amber-300">
                    Đang xử lý: <b>{batchJoinStatus.currentPageName}</b> → <b>{batchJoinStatus.currentGroupName}</b>
                  </div>
                )}
                {batchJoinStatus.results && batchJoinStatus.results.length > 0 && (
                  <div className="max-h-44 overflow-y-auto text-xs space-y-1 bg-slate-950/60 rounded-lg p-2.5 border border-slate-800">
                    {[...batchJoinStatus.results].reverse().map((r, idx) => {
                      const statusMeta =
                        r.status === 'JOINED'
                          ? { label: 'Đã vào ngay', color: 'success' as const }
                          : r.status === 'ALREADY_MEMBER'
                            ? { label: 'Đã là TV', color: 'success' as const }
                            : r.status === 'REQUEST_SENT'
                              ? { label: 'Đã gửi YC', color: 'processing' as const }
                              : r.status === 'ALREADY_REQUESTED'
                                ? { label: 'Đang chờ duyệt', color: 'warning' as const }
                                : { label: 'Lỗi', color: 'error' as const };
                      return (
                        <Tooltip key={`${r.pageId}-${r.groupId}-${idx}`} title={r.message || r.status}>
                          <div className="flex items-center justify-between gap-2 py-0.5 px-1 rounded hover:bg-slate-900/70">
                            <span className="truncate text-slate-200">
                              <b>{r.pageName}</b> <span className="text-slate-500">→</span> {r.groupName}
                            </span>
                            <Tag className="!m-0 !text-[11px] shrink-0" color={statusMeta.color}>
                              {statusMeta.label}
                            </Tag>
                          </div>
                        </Tooltip>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <Table
          dataSource={groupAccountsWithId}
          rowKey="id"
          pagination={false}
          size="small"
          scroll={{ x: true }}
          columns={[
            {
              title: 'Tên Nhóm Facebook',
              key: 'name',
              render: (_, g) => (
                <div>
                  <div className="font-semibold text-slate-200">{stripEmojiPrefix(g.pageName)}</div>
                  <div className="text-xs text-slate-400">ID: {g.platformAccountId}</div>
                </div>
              ),
            },
            {
              title: 'Trạng thái Thành viên',
              key: 'status',
              render: (_, g) => {
                const status = g.groupHealthStatus;
                if (status === 'JOINED') {
                  return <Tag color="success" icon={<CheckCircleOutlined />} className="!rounded-full font-bold">Đã vào nhóm</Tag>;
                }
                if (status === 'PENDING_APPROVAL') {
                  return <Tag color="warning" icon={<ClockCircleOutlined />} className="!rounded-full font-bold">Chờ duyệt</Tag>;
                }
                if (status === 'KICKED_OR_NOT_JOINED') {
                  return <Tag color="error" icon={<CloseCircleOutlined />} className="!rounded-full font-bold">Chưa tham gia</Tag>;
                }
                if (status === 'PRIVATE_NO_ACCESS') {
                  return <Tag color="default" icon={<StopOutlined />} className="!rounded-full font-bold">Kín / Bị chặn</Tag>;
                }
                return <Tag color="default" className="!rounded-full font-bold">Chưa kiểm tra</Tag>;
              },
            },
            {
              title: 'Kiểm tra dưới danh nghĩa',
              key: 'identity',
              render: (_, g) => {
                const identity = groupIdentityMap.get(g.id);
                return (
                  <Select
                    size="small"
                    placeholder="Chọn Trang/Nick"
                    value={identity?.id ?? undefined}
                    onChange={(val) => setGroupIdentityMutation.mutate({ groupId: g.id, fanpageConnectionId: val ?? null })}
                    allowClear
                    loading={setGroupIdentityMutation.isPending}
                    className="w-36"
                    options={kpiFanpageAccounts.map((fp) => ({ value: fp.id, label: fp.pageName || `#${fp.id}` }))}
                  />
                );
              },
            },
            {
              title: 'Thao tác',
              key: 'action',
              render: (_, g) => {
                const isChecking = groupCheckingMap[g.id];
                const isJoining = groupJoiningMap[g.id];
                return (
                  <Space size="small">
                    <Button
                      size="small"
                      icon={<SyncOutlined spin={isChecking} />}
                      loading={isChecking}
                      onClick={() => checkSingleGroupMutation.mutate(g.id)}
                    >
                      Kiểm tra
                    </Button>
                    {g.groupHealthStatus !== 'JOINED' && (
                      <Button
                        size="small"
                        type="primary"
                        className="!bg-emerald-600 font-bold"
                        icon={<TeamOutlined />}
                        loading={isJoining}
                        onClick={() => joinGroupMutation.mutate(g.id)}
                      >
                        Xin vào nhóm
                      </Button>
                    )}
                  </Space>
                );
              },
            },
          ]}
        />
      </div>
    </Modal>
  );
}

// Đang đóng thì bỏ qua các lần render lại theo trang cha (gõ phím, poll...); đang mở thì render như cũ
export default memo(GroupCheckModal, (prev, next) => !prev.groupCheckModalVisible && !next.groupCheckModalVisible);
