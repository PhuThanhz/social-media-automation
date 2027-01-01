import { useMemo, useState } from 'react';
import { Alert, App, Button, Popconfirm, Spin, Switch, Table } from 'antd';
import { ArrowLeftOutlined, LinkOutlined } from '@ant-design/icons';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import api from '../../config/axios';
import DateRangeFilter from './DateRangeFilter';
import { GoldenHours, PostingCalendar, TrendChart } from './charts';
import {
  chartDays, dm, fillDays, fromCents, full, money, MONEY_NOTE, NO_DATA, NO_UNIT, pageWithRange, pctText, rangeLabel, signed, tone,
  type DateRange, type Detail, type DetailPosts, type FbPost, type PageRow, type SeriesPoint,
} from './model';

const net = (s: SeriesPoint) => (s.newFollows == null ? null : s.newFollows - (s.unfollows ?? 0));

export default function PageDetail({ pageKey, range, onRange, onBack, onGraphSwitch, switching }: {
  pageKey: string; range: DateRange; onRange: (r: DateRange) => void; onBack: () => void; onGraphSwitch: (p: PageRow, enabled: boolean) => void; switching: boolean;
}) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [showTable, setShowTable] = useState(false);

  const { data: d, isLoading, isPlaceholderData, error } = useQuery({
    queryKey: ['pageMonitorDetail', pageKey, range],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const x = (await api.get('/page-monitor/detail', { params: { key: pageKey, ...range } })).data as Detail;
      const old = x.postsSel == null && !range.from && (range.days === 7 ? 'd7' : range.days === 30 ? 'd30' : null); // backend cũ
      if (!old) return { ...x, range };
      const cur = x.earnings?.d30?.currency;
      return { ...pageWithRange(x, old), series: x.series.map((s) => ({ ...s, earnings: s.earnings == null ? null : fromCents(s.earnings, cur) })), range };
    },
  });
  const fb = useQuery({
    queryKey: ['pageMonitorPosts', pageKey],
    enabled: !!d?.hasToken,
    staleTime: 5 * 60_000,
    queryFn: async () => (await api.get('/page-monitor/detail/posts', { params: { key: pageKey } })).data as DetailPosts,
  });
  const delPost = useMutation({
    mutationFn: async (postId: string) => (await api.delete('/page-monitor/posts', { params: { pageId: d?.graphPageId, postId } })).data,
    onSuccess: () => {
      message.success('Đã xoá bài trên page');
      queryClient.invalidateQueries({ queryKey: ['pageMonitorPosts', pageKey] });
    },
    onError: (e: any) => message.error(e?.response?.data?.message || 'Không xoá được bài'),
  });

  const chart = useMemo(() => {
    const s = d?.series ?? [];
    const r0 = d?.range ?? { days: 7 };
    const days = chartDays(r0);
    const end = r0.to ?? d?.dataEnd ?? undefined;
    return {
      views: fillDays(s, days, (r) => r.views, end),
      engagements: fillDays(s, days, (r) => r.engagements, end),
      net: fillDays(s, days, net, end),
      followers: fillDays(s, days, (r) => r.followers, r0.to),
      earnings: fillDays(s, days, (r) => r.earnings ?? null, r0.to ?? d?.earnings?.sel?.to),
    };
  }, [d]);
  const top = useMemo(() => [...(fb.data?.posts ?? [])].sort((a, b) => (b.views ?? -1) - (a.views ?? -1) || b.reactions - a.reactions), [fb.data]);

  const back = <Button icon={<ArrowLeftOutlined />} onClick={onBack}>Tất cả page</Button>;
  if (isLoading) return <div className="pgd-stack">{back}<section className="ov-card pgd-card pgd-empty"><Spin /></section></div>;
  if (error || !d) return <div className="pgd-stack"><div>{back}</div><Alert type="error" showIcon title="Không tải được chi tiết page" /></div>;

  const w = d.growth.sel, label = rangeLabel(d.range);
  const hours = (fb.data?.goldenHours ?? []).slice(0, 6);
  const fbId = d.cookiePageId || d.graphPageId;
  const earned = d.earnings?.sel;
  const currency = earned?.currency ?? d.earnings?.d30?.currency;
  const hasMoney = d.series.some((s) => s.earnings != null);
  const shown = new Set(chart.views.map((x) => x.date));
  const postMoney = top.some((p) => p.earnings != null);
  const cmp = (p: number | null | undefined) => (p == null ? <span className="pm-muted">chưa so được kỳ trước</span> : <span className={tone(p)}>{p >= 1000 ? `${pctText(p)} kỳ trước` : `${pctText(p)} so với kỳ trước`}</span>);
  const kpis: { label: string; value: number | null | undefined; text?: string; note: React.ReactNode }[] = [
    { label: 'Người theo dõi', value: d.followers, note: w?.followers.gained != null && <span className={tone(w.followers.gained)}>{signed(w.followers.gained)} {d.range.days > 1 ? `trong ${label}` : label}</span> },
    { label: `Tăng theo dõi ${label}`, value: w?.followers.gained, note: w?.followers.follows != null && <span className="pm-muted">{full(w.followers.follows)} mới, {full(w.followers.unfollows ?? 0)} bỏ</span> },
    { label: `Lượt xem ${label}`, value: w?.views.current, note: cmp(w?.views.pct) },
    { label: `Tương tác ${label}`, value: w?.engagements.current, note: cmp(w?.engagements.pct) },
    { label: `Tiền ước tính ${label}`, value: earned?.amount, text: earned ? money(earned.amount, earned.currency) : undefined, note: earned && (earned.currency ? cmp(earned.pct) : <span className="pm-muted" title={NO_UNIT}>chưa rõ đơn vị</span>) },
    { label: `Bài đã đăng ${label}`, value: d.postsSel, note: <span className="pm-muted">{d.nextAt ? `bài kế tiếp ${dayjs(d.nextAt).format('HH:mm DD/MM')}` : 'không có bài chờ'}</span> },
  ];

  return (
    <div className="pgd-stack">
      <section className="ov-card pgd-card pgd-detail-head">
        {back}
        <div className="pgd-title">
          <h2>{d.name}</h2>
          <span className="pm-muted">ID {fbId}{d.dataEnd ? ` · Số liệu đến ${dm(d.dataEnd)}` : ''}{d.paused ? ' · Tạm dừng' : ''}</span>
        </div>
        {d.hasToken && d.mode !== 'TOKEN_ONLY' && (
          <label className="pgd-switch">
            <Switch size="small" checked={d.mode === 'GRAPH'} loading={switching} disabled={d.tokenStatus === 'EXPIRED' && d.mode !== 'GRAPH'} onChange={(v) => onGraphSwitch(d, v)} />
            Đăng qua Graph
          </label>
        )}
        <Button icon={<LinkOutlined />} href={`https://www.facebook.com/${fbId}`} target="_blank" rel="noreferrer">Mở trên Facebook</Button>
      </section>

      {d.alerts.length > 0 && (
        <div className="pgd-flags">{d.alerts.map((a) => <span key={a.code} className={`pgd-flag is-${a.level}`}>{a.text}</span>)}</div>
      )}
      {!d.hasToken && (
        <Alert type="info" showIcon title={d.ambiguous ? 'Có page khác trùng tên nên chưa biết token Graph thuộc page nào' : 'Page chưa có token Graph nên chưa có số liệu Facebook. Nhịp đăng bên dưới lấy từ tool.'} />
      )}

      <div className="pgd-bar">
        <DateRangeFilter value={range} onChange={onRange} loading={isPlaceholderData} />
        {d.series.length > 0 && <Button onClick={() => setShowTable((v) => !v)}>{showTable ? 'Xem biểu đồ' : 'Xem bảng số'}</Button>}
        {d.range.days === 1 && <span className="pm-muted">Biểu đồ vẽ 7 ngày đến {dm(d.range.to!)}</span>}
      </div>

      <div className="pgd-kpis is-six">
        {kpis.map((k) => (
          <section key={k.label} className="ov-card pgd-kpi">
            <span>{k.label}</span>
            {k.value == null ? <b className="is-none">{NO_DATA}</b> : <b title={k.text ?? full(k.value)}>{k.text ?? (k.label.startsWith('Tăng') ? signed(k.value) : full(k.value))}</b>}
            <div>{k.value != null && k.note}</div>
          </section>
        ))}
      </div>

      {d.series.length > 0 && (
        <>
          {showTable ? (
            <section className="cb-board pm-board pgd-table">
              <Table<SeriesPoint> className="cb-table pm-table" size="small" rowKey="date" pagination={false} scroll={{ y: 420 }}
                dataSource={d.series.filter((s) => shown.has(s.date)).reverse()}
                columns={[
                  { title: 'Ngày', key: 'd', render: (_, s) => dayjs(s.date).format('DD/MM/YYYY') },
                  ...([['Lượt xem', (s) => s.views], ['Người xem', (s) => s.viewers], ['Tương tác', (s) => s.engagements], ['Theo dõi mới', (s) => s.newFollows], ['Bỏ theo dõi', (s) => s.unfollows], ['Người theo dõi', (s) => s.followers], ...(hasMoney ? [['Tiền ước tính', (s: SeriesPoint) => s.earnings ?? null]] : [])] as [string, (s: SeriesPoint) => number | null][])
                    .map(([title, f]) => ({ title, key: title, align: 'right' as const, render: (_: unknown, s: SeriesPoint) => { const v = f(s); return v == null ? <span className="pm-muted">chưa có</span> : <span className="pgd-num">{title === 'Tiền ước tính' ? money(v, currency) : full(v)}</span>; } })),
                ]} />
            </section>
          ) : (
            <div className="pgd-charts">
              <section className="ov-card pgd-card"><div className="pgd-card-head"><h3>Lượt xem</h3></div><TrendChart group="page-detail" label="lượt xem" points={chart.views} /></section>
              <section className="ov-card pgd-card"><div className="pgd-card-head"><h3>Tương tác</h3></div><TrendChart group="page-detail" label="tương tác" points={chart.engagements} /></section>
              <section className="ov-card pgd-card"><div className="pgd-card-head"><h3>Theo dõi mới trừ bỏ theo dõi</h3></div><TrendChart group="page-detail" label="theo dõi ròng" kind="bars" points={chart.net} /></section>
              <section className="ov-card pgd-card"><div className="pgd-card-head"><h3>Tổng người theo dõi</h3></div><TrendChart group="page-detail" label="người theo dõi" fit points={chart.followers} /></section>
              {hasMoney && <section className="ov-card pgd-card"><div className="pgd-card-head"><h3>Tiền ước tính theo ngày</h3><span className="pm-muted">{currency ? MONEY_NOTE : NO_UNIT}</span></div><TrendChart group="page-detail" label={currency ? `tiền ước tính (${currency})` : 'tiền ước tính'} points={chart.earnings} /></section>}
            </div>
          )}
        </>
      )}

      <div className="pgd-charts">
        <section className="ov-card pgd-card">
          <div className="pgd-card-head"><h3>Nhịp đăng 13 tuần</h3><span className="pm-muted">{d.posts30} bài trong 30 ngày, đăng qua tool</span></div>
          <PostingCalendar byDay={d.postsDaily} />
        </section>
        <section className="ov-card pgd-card">
          <div className="pgd-card-head"><h3>Giờ vàng</h3><span className="pm-muted">lượt xem trung bình theo giờ đăng</span></div>
          {hours.length === 0 ? <div className="pgd-empty">{fb.isLoading ? <Spin /> : NO_DATA}</div> : (
            <GoldenHours hours={hours} />
          )}
        </section>
      </div>

      <section className="cb-board pm-board pgd-table">
        {top.length > 0 ? (
          <>
            <div className="pgd-card-head is-board"><h3>Bài nổi bật</h3><span className="pm-muted">trong {top.length} bài gần nhất trên page</span></div>
            <Table<FbPost> className="cb-table pm-table" size="small" rowKey="id" dataSource={top} scroll={{ x: 760 }} showSorterTooltip={false}
              pagination={top.length > 10 ? { pageSize: 10, size: 'small', showSizeChanger: false } : false}
              columns={[
                {
                  title: 'Bài', key: 'm', render: (_, p) => (
                    <div className="pm-comment-post pm-top-post">
                      {p.picture && <img src={p.picture} alt="" loading="lazy" />}
                      <div><span>{p.message || 'Bài không có chữ'}</span>{dayjs(p.createdTime).format('HH:mm DD/MM')}{p.url && <a href={p.url} target="_blank" rel="noreferrer" aria-label="Mở bài trên Facebook"> <LinkOutlined /></a>}</div>
                    </div>
                  ),
                },
                { title: 'Lượt xem', key: 'v', width: 110, align: 'right', sorter: (a, b) => (a.views ?? -1) - (b.views ?? -1), render: (_, p) => (p.views == null ? <span className="pm-muted">chưa có</span> : <b className="pgd-num">{full(p.views)}</b>) },
                { title: 'Cảm xúc', key: 'r', width: 100, align: 'right', sorter: (a, b) => a.reactions - b.reactions, render: (_, p) => full(p.reactions) },
                { title: 'Bình luận', key: 'c', width: 105, align: 'right', sorter: (a, b) => a.comments - b.comments, render: (_, p) => full(p.comments) },
                { title: 'Chia sẻ', key: 's', width: 95, align: 'right', sorter: (a, b) => a.shares - b.shares, render: (_, p) => full(p.shares) },
                ...(postMoney ? [{
                  title: <span title={MONEY_NOTE}>Tiền</span>, key: 'e', width: 100, align: 'right' as const, sorter: (a: FbPost, b: FbPost) => (a.earnings ?? -1) - (b.earnings ?? -1),
                  render: (_: unknown, p: FbPost) => (p.earnings == null ? <span className="pm-muted">chưa có</span> : <b className="pgd-num">{money(p.earnings, p.earningsCurrency)}</b>),
                }] : []),
                {
                  title: '', key: 'x', width: 70, render: (_, p) => (
                    <Popconfirm title="Xoá bài này trên Facebook?" description="Bài bị xoá hẳn khỏi page, không khôi phục được." okText="Xoá" okButtonProps={{ danger: true }} cancelText="Huỷ" onConfirm={() => delPost.mutate(p.id)}>
                      <Button size="small" type="text" danger loading={delPost.isPending && delPost.variables === p.id}>Xoá</Button>
                    </Popconfirm>
                  ),
                },
              ]} />
          </>
        ) : (
          <>
            <div className="pgd-card-head is-board">
              <h3>Bài đăng gần đây qua tool</h3>
              <span className="pm-muted">{fb.isLoading ? 'Đang đọc bài từ Facebook' : fb.data?.error ? `Chưa đọc được lượt xem từng bài: ${fb.data.error}` : 'Chưa có lượt xem từng bài'}</span>
            </div>
            {d.toolPosts.length === 0 ? <div className="pgd-empty is-short">Chưa có bài nào đăng qua tool</div> : (
              <ul className="pgd-posts">
                {d.toolPosts.map((p) => (
                  <li key={p.id}>
                    <span className="pm-muted">{dayjs(p.publishedAt).format('HH:mm DD/MM')}</span>
                    <span title={p.message}>{p.message || 'Bài không có chữ'}</span>
                    {p.url && <a href={p.url} target="_blank" rel="noreferrer" aria-label="Mở bài trên Facebook"><LinkOutlined /></a>}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  );
}
