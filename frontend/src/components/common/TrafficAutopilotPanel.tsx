import { useState, useEffect } from 'react';
import { App, Button, InputNumber, Switch, Tag } from 'antd';
import { SyncOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../config/axios';
import { POSTING_SETTINGS_QUERY_KEY, POSTING_WINDOW_QUERY_KEY } from './postingSchedule';

type ViaTrafficStatus = {
  viaId: number;
  name: string;
  nickKey: string;
  tokenStatus: string;
  paused: boolean;
  postsLastHour: number;
  pendingCount: number;
  pagesCount: number;
  heatLevel: 'COOL' | 'WARM' | 'HOT' | 'RATE_LIMITED' | 'PAUSED' | 'EXPIRED';
  rateLimitedUntil: string | null;
  effectiveGapSeconds: number;
};

type AutopilotStatus = {
  enabled: boolean;
  adaptivePacing: boolean;
  safeHourlySoftCap: number;
  hardHourlyCap: number;
  vias: ViaTrafficStatus[];
  lastRunAt: string | null;
  lastSyncedConnections: number;
  lastRescuedPosts: number;
  lastBalancedPosts: number;
};

const QUERY_KEY = ['trafficAutopilot'];

function renderHeatTag(via: ViaTrafficStatus) {
  switch (via.heatLevel) {
    case 'COOL':
      return <Tag color="success" style={{ margin: 0 }}>Mát</Tag>;
    case 'WARM':
      return <Tag color="warning" style={{ margin: 0 }}>Ấm · Giãn nhẹ</Tag>;
    case 'HOT':
      return <Tag color="volcano" style={{ margin: 0 }}>Nóng · Nhường tải</Tag>;
    case 'RATE_LIMITED':
      return <Tag color="error" style={{ margin: 0 }}>Nghỉ tới {via.rateLimitedUntil || 'sau'}</Tag>;
    case 'PAUSED':
      return <Tag style={{ margin: 0 }}>Tạm dừng</Tag>;
    case 'EXPIRED':
      return <Tag color="error" style={{ margin: 0 }}>Hết hạn cookie</Tag>;
    default:
      return null;
  }
}

export default function TrafficAutopilotPanel() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { data } = useQuery<AutopilotStatus>({
    queryKey: QUERY_KEY,
    queryFn: async () => (await api.get('/queue/traffic-autopilot')).data,
    refetchInterval: 5000,
  });

  const [softCap, setSoftCap] = useState<number>(22);

  useEffect(() => {
    if (typeof data?.safeHourlySoftCap === 'number') {
      setSoftCap(data.safeHourlySoftCap);
    }
  }, [data?.safeHourlySoftCap]);

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    queryClient.invalidateQueries({ queryKey: POSTING_WINDOW_QUERY_KEY });
    queryClient.invalidateQueries({ queryKey: POSTING_SETTINGS_QUERY_KEY });
    queryClient.invalidateQueries({ queryKey: ['postQueue'] });
    queryClient.invalidateQueries({ queryKey: ['postQueuePlaywright'] });
  };

  const updateMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) =>
      (await api.post('/queue/traffic-autopilot', payload)).data,
    onSuccess: (res: any, vars) => {
      if (vars.runNow && res?.runResult) {
        const r = res.runResult;
        const parts: string[] = [];
        if (r.syncedConnections > 0) parts.push(`+${r.syncedConnections} kết nối đồng quản trị`);
        if (r.rescuedPosts > 0) parts.push(`cứu ${r.rescuedPosts} bài sang Via khỏe`);
        if (r.balancedPosts > 0) parts.push(`san đều ${r.balancedPosts} bài`);
        message.success(
          parts.length > 0
            ? `Điều tiết xong: ${parts.join(', ')}.`
            : 'Hệ thống đang cân bằng tốt, không có bài nào bị nghẽn.',
        );
      } else {
        message.success('Đã cập nhật Điều Tiết Giao Thông Tự Động.');
      }
      refreshAll();
    },
    onError: (err: any) =>
      message.error(err?.response?.data?.message || 'Không cập nhật được Điều Tiết Giao Thông'),
  });

  if (!data) return null;

  return (
    <section className="schedule-settings-section">
      <div className="flex items-center justify-between gap-2 mb-1">
        <h4 style={{ margin: 0 }}>Điều tiết giao thông tự động (Auto-Pilot)</h4>
        <Tag color={data.enabled ? 'processing' : 'default'} style={{ margin: 0 }}>
          {data.enabled ? 'Đang trực 24/7' : 'Đang tắt'}
        </Tag>
      </div>
      <p className="schedule-settings-note">
        Tự đồng bộ Via đồng quản trị, tự bẻ lái cứu bài khi 1 Via dính Rate-Limit và tự giãn nhịp khi Via nóng máy.
      </p>

      <div className="schedule-settings-field">
        <label>Tự cứu Rate-Limit & San tải</label>
        <div className="schedule-settings-control">
          <Switch
            checked={data.enabled}
            loading={updateMutation.isPending}
            onChange={(checked) => updateMutation.mutate({ enabled: checked })}
          />
          <span className="text-xs text-slate-300">
            {data.enabled ? 'Bật: tự chuyển sang Via khỏe ngay khi 1 Via bị chặn' : 'Tắt'}
          </span>
        </div>
      </div>

      <div className="schedule-settings-field">
        <label>Điều tốc chống nóng máy</label>
        <div className="schedule-settings-control flex-wrap gap-2 items-center">
          <Switch
            checked={data.adaptivePacing}
            disabled={!data.enabled}
            loading={updateMutation.isPending}
            onChange={(checked) => updateMutation.mutate({ adaptivePacing: checked })}
          />
          <InputNumber
            min={5}
            max={120}
            value={softCap}
            disabled={!data.enabled || !data.adaptivePacing}
            onChange={(v) => setSoftCap(typeof v === 'number' ? v : 22)}
            onBlur={() => {
              if (softCap !== data.safeHourlySoftCap) {
                updateMutation.mutate({ safeHourlySoftCap: softCap });
              }
            }}
            suffix="bài/giờ êm"
            style={{ width: 145 }}
          />
        </div>
        <span className="schedule-settings-help">
          Tiệm cận ngưỡng êm này, Via tự nới nhịp nghỉ (~2.5 phút) và nhường bài cho Via đồng quản trị mát hơn.
        </span>
      </div>

      {data.vias && data.vias.length > 0 && (
        <div className="mt-2.5 flex flex-col gap-1.5">
          {data.vias.map((via) => (
            <div
              key={via.nickKey}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900/70 border border-slate-800 text-xs"
            >
              <div className="min-w-0 flex items-center gap-2">
                <strong className="truncate text-slate-200">{via.name}</strong>
                <span className="text-slate-500 shrink-0">{via.pagesCount} page</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-slate-300 tabular-nums">{via.postsLastHour} bài/1h</span>
                <span className="text-slate-400 tabular-nums">· {via.pendingCount} chờ</span>
                {renderHeatTag(via)}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="schedule-settings-actions flex items-center gap-2 mt-3 flex-wrap">
        <Button
          size="small"
          icon={<ThunderboltOutlined />}
          loading={updateMutation.isPending}
          onClick={() => updateMutation.mutate({ runNow: true })}
          className="border-sky-500/50 text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 cursor-pointer font-semibold"
        >
          Điều tiết & Cứu bài kẹt ngay
        </Button>
        <Button
          size="small"
          icon={<SyncOutlined />}
          onClick={async () => {
            try {
              const res = await api.post('/queue/sync-coadmin-vias');
              message.success(res.data?.message || 'Đã đồng bộ Via đồng quản trị.');
              refreshAll();
            } catch (err: any) {
              message.error(err?.response?.data?.message || 'Lỗi đồng bộ Via đồng quản trị');
            }
          }}
        >
          Đồng bộ Via đồng quản trị
        </Button>
      </div>
    </section>
  );
}
