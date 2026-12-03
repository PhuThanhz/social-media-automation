import { useQuery } from '@tanstack/react-query';
import { Popover, Button } from 'antd';
import { ThunderboltFilled, SyncOutlined } from '@ant-design/icons';
import api from '../../config/axios';

export default function SystemEngineBadge() {
  const { data, isError, refetch } = useQuery({
    queryKey: ['publishing-overview-badge'],
    queryFn: async () => {
      const res = await api.get('/publishing-control-center/overview');
      return res.data;
    },
    refetchInterval: 15000,
    staleTime: 5000,
  });

  const workerNodes = data?.workerNodes || [];
  const onlineWorkers = workerNodes.filter((w: any) => w.status === 'ONLINE');
  const isAllOnline = workerNodes.length > 0 && onlineWorkers.length === workerNodes.length;
  const isPartialOnline = onlineWorkers.length > 0 && !isAllOnline;
  const totalActivePosting = onlineWorkers.reduce((sum: number, w: any) => sum + Number(w.activePosting || 0), 0);

  const queueStats = data?.queueStats;
  const pendingCount = (queueStats?.pending || 0) + (queueStats?.scheduled || 0);
  const publishedCount = queueStats?.published || 0;

  const popoverContent = (
    <div className="w-80 p-1 text-xs select-none">
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-700/60">
        <span className="font-extrabold text-slate-200 flex items-center gap-1.5">
          <ThunderboltFilled className="text-amber-400" /> Hệ thống Engine Xuất bản
        </span>
        <Button size="small" type="text" icon={<SyncOutlined />} onClick={() => refetch()} className="text-xs text-slate-400 hover:text-white" />
      </div>

      <div className="space-y-1.5 mb-2.5">
        <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
          Cụm Worker Playwright ({onlineWorkers.length}/{workerNodes.length} Online):
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          {workerNodes.map((w: any, idx: number) => {
            const portFromUrl = w.url ? String(w.url).match(/:(\d+)/)?.[1] : undefined;
            const portLabel = w.port || portFromUrl || 3001 + idx;
            const isOnline = w.status === 'ONLINE';
            const activePosting = Number(w.activePosting || 0);
            const maxParallel = Number(w.maxParallelPosting || 2);
            const activeCtx = Number(w.activeContexts || 0);
            const rssMb = w.rssMb ? Number(w.rssMb) : null;
            return (
              <div key={w.url || idx} className="flex items-center justify-between p-1.5 px-2.5 rounded-lg bg-slate-900/90 border border-slate-800 gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${isOnline ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                  <span className="font-semibold text-slate-200">Worker :{portLabel}</span>
                  {isOnline && (
                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                      activePosting > 0 ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30' : 'bg-slate-800 text-slate-400'
                    }`}>
                      {activePosting}/{maxParallel} luồng{activeCtx > 0 ? ` · ${activeCtx} tab` : ''}
                    </span>
                  )}
                </div>
                <span className="text-slate-400 text-[11px] shrink-0 font-mono">
                  {isOnline ? (
                    <span className="flex items-center gap-1.5">
                      {rssMb !== null && <span className="text-slate-400">{rssMb}MB</span>}
                      <span className="text-emerald-400 font-bold">{w.latencyMs ?? 0}ms</span>
                    </span>
                  ) : (
                    <span className="text-rose-400 font-bold">Offline</span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80 mb-2.5 space-y-1">
        <div className="flex justify-between text-slate-400">
          <span>Hàng đợi chờ đăng:</span>
          <b className="text-cyan-300 font-bold">{pendingCount} bài</b>
        </div>
        <div className="flex justify-between text-slate-400">
          <span>Đã xuất bản:</span>
          <b className="text-emerald-300 font-bold">{publishedCount} bài</b>
        </div>
        <div className="flex justify-between text-slate-400">
          <span>Tài khoản kết nối:</span>
          <b className="text-slate-200 font-bold">{data?.totalAccountsCount || 0} nick</b>
        </div>
      </div>
    </div>
  );

  return (
    <Popover content={popoverContent} trigger="click" placement="bottomRight">
      <button
        type="button"
        title="Trạng thái cụm Worker và hệ thống xuất bản"
        className={`h-9 px-2.5 sm:px-3 rounded-xl border flex items-center gap-1.5 sm:gap-2 text-xs font-bold transition-all cursor-pointer shrink-0 whitespace-nowrap ${
          isError
            ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            : isAllOnline
            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
            : isPartialOnline
            ? 'bg-amber-500/10 border-amber-500/30 text-amber-300 hover:bg-amber-500/20'
            : 'bg-rose-500/10 border-rose-500/30 text-rose-300 hover:bg-rose-500/20'
        }`}
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${
          isError ? 'bg-rose-400' : isAllOnline ? 'bg-emerald-400 animate-pulse' : isPartialOnline ? 'bg-amber-400' : 'bg-rose-400'
        }`} />
        <span className="hidden lg:inline">
          {isError
            ? 'Lỗi kết nối'
            : workerNodes.length === 0
            ? 'Worker kiểm tra...'
            : isAllOnline
            ? `${onlineWorkers.length} Worker${totalActivePosting > 0 ? ` · ${totalActivePosting} chạy` : ' Online'}`
            : `${onlineWorkers.length}/${workerNodes.length} Worker`}
        </span>
        <span className="lg:hidden font-mono text-[11px]">
          {workerNodes.length > 0 ? `${onlineWorkers.length}/${workerNodes.length}W` : '0W'}
        </span>
      </button>
    </Popover>
  );
}
