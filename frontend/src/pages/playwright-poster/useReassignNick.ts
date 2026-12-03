import type React from 'react';
import { useState } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { POSTING_WINDOW_QUERY_KEY } from '../../components/common/postingSchedule';
import api from '../../config/axios';

interface ReassignNickParams {
  selectedRowKeys: React.Key[];
  setSelectedRowKeys: React.Dispatch<React.SetStateAction<React.Key[]>>;
  queryClient: QueryClient;
}

// Chuyển bài đã chọn sang nick khác / chia đều nhiều nick — tách từ PlaywrightPoster (state và hàm giữ nguyên, chỉ chuyển chỗ)
export function useReassignNick({ selectedRowKeys, setSelectedRowKeys, queryClient }: ReassignNickParams) {
  const { message } = App.useApp();
  // Modal Chuyển Nick / Cân bằng tải cho các bài đã chọn
  const [reassignModalVisible, setReassignModalVisible] = useState(false);
  const [reassignSelectedNicks, setReassignSelectedNicks] = useState<string[]>([]);
  const [reassignRescheduleToday, setReassignRescheduleToday] = useState(true);
  const [isReassigning, setIsReassigning] = useState(false);

  // Xử lý chuyển nick / chia đều sang nhiều Nick (Cân bằng tải)
  const handleApplyReassignNicks = async () => {
    if (selectedRowKeys.length === 0) {
      message.warning('Vui lòng chọn ít nhất 1 bài viết cần chuyển Nick!');
      return;
    }
    if (reassignSelectedNicks.length === 0) {
      message.warning('Vui lòng chọn ít nhất 1 Nick / Via đích để chuyển bài sang!');
      return;
    }
    setIsReassigning(true);
    try {
      const numericIds = selectedRowKeys.map((k) => Number(k)).filter((n) => !isNaN(n));
      const res = await api.post('/queue/reassign-nicks', {
        postIds: numericIds,
        targetFanpageIds: reassignSelectedNicks,
        rescheduleToday: reassignRescheduleToday,
      });
      if (res.data?.success) {
        message.success(
          `🔀 Đã chuyển ${res.data.updatedCount} bài sang ${res.data.targetCount} Nick thành công!${reassignRescheduleToday ? ' (Đã tự động xếp lịch vào hôm nay)' : ''}`,
          6
        );
        setReassignModalVisible(false);
        setSelectedRowKeys([]);
        queryClient.invalidateQueries({ queryKey: ['postQueuePlaywright'] });
        queryClient.invalidateQueries({ queryKey: POSTING_WINDOW_QUERY_KEY });
      } else {
        message.error(res.data?.message || 'Có lỗi khi chuyển Nick');
      }
    } catch (e: any) {
      console.error(e);
      message.error('Lỗi khi chuyển Nick: ' + (e?.response?.data?.message || e.message || 'Lỗi mạng'));
    } finally {
      setIsReassigning(false);
    }
  };

  // Tự động chia đều các bài PENDING giữa mọi Via đang hoạt động (chưa tạm dừng, còn hạn cookie)
  const handleRebalanceVias = async (ids?: React.Key[]) => {
    setIsReassigning(true);
    try {
      const numericIds = ids && ids.length > 0
        ? ids.map((k) => Number(k)).filter((n) => !isNaN(n))
        : undefined;
      const res = await api.post('/queue/rebalance-vias', {
        ...(numericIds && numericIds.length > 0 ? { ids: numericIds } : {}),
        reschedule: true,
      });
      if (res.data?.success) {
        const breakdown = res.data?.viaBreakdown as Record<string, number> | undefined;
        const summaryText = breakdown
          ? Object.entries(breakdown).map(([k, v]) => `${k}: ${v}`).join(' • ')
          : '';
        message.success(
          `⚖️ Đã cân bằng ${res.data.updatedCount} bài qua ${res.data.viaCount} Via${summaryText ? ` (${summaryText})` : ''}!`,
          6
        );
        if (numericIds && numericIds.length > 0) {
          setSelectedRowKeys([]);
        }
        queryClient.invalidateQueries({ queryKey: ['postQueuePlaywright'] });
        queryClient.invalidateQueries({ queryKey: ['postTargets'] });
        queryClient.invalidateQueries({ queryKey: POSTING_WINDOW_QUERY_KEY });
      } else {
        message.warning(res.data?.message || 'Không thể cân bằng giữa các Via');
      }
    } catch (e: any) {
      console.error(e);
      message.error('Lỗi khi cân bằng Via: ' + (e?.response?.data?.message || e.message || 'Lỗi mạng'));
    } finally {
      setIsReassigning(false);
    }
  };

  return {
    reassignModalVisible,
    setReassignModalVisible,
    setReassignSelectedNicks,
    reassignSelectedNicks,
    reassignRescheduleToday,
    setReassignRescheduleToday,
    isReassigning,
    handleApplyReassignNicks,
    handleRebalanceVias,
  };
}
