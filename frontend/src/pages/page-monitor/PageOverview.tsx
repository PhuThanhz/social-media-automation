import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { Button, Input, Switch, Table, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { LinkOutlined, RightOutlined, SearchOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import AppTabs from '../../components/common/AppTabs';
import { Spark, TrendChart } from './charts';
import {
  dm, fillDays, full, growthOf, money, MONEY_NOTE, NO_DATA, NO_UNIT, pctText, rangeLabel, chartDays, signed, tone,
  type Metric, type Overview, type PageRow, type RankBy,
} from './model';

type Filter = 'ALL' | 'ALERT' | 'UP' | 'DOWN' | 'NO_DATA' | 'PAUSED';
type ChartMetric = 'views' | 'engagements' | 'netFollows';

/** Mỗi loại cảnh báo: câu mô tả gộp và việc cần làm. Thứ tự là mức gấp. */
const ALERT_KINDS: { code: string; title: string; hint: string; fix?: boolean }[] = [
  { code: 'TOKEN', title: 'Token Graph hết hiệu lực', hint: 'Dán token mới để kết nối lại', fix: true },
  { code: 'COOKIE', title: 'Cookie Via hết hạn', hint: 'Lấy lại cookie của Via', fix: true },
  { code: 'DROP', title: 'Lượt xem giảm trên 30%', hint: 'So với 7 ngày trước đó' },
  { code: 'UNFOLLOW', title: 'Mất người theo dõi', hint: 'Giảm từ 1% trong 7 ngày' },
  { code: 'SILENT', title: 'Ngừng đăng từ 3 ngày', hint: 'Tính các bài đăng qua tool' },
  { code: 'STALE', title: 'Số liệu cũ quá 3 ngày', hint: 'Bấm Cập nhật số liệu để lấy lại' },
  { code: 'NO_INSIGHTS', title: 'Facebook không trả lượt xem', hint: 'Token thiếu quyền read_insights, hoặc page dưới 100 lượt thích', fix: true },
];

const Pct = ({ value }: { value: number | null | undefined }) => (value == null ? null : <span className={tone(value)}>{pctText(value)}</span>);

const matches = (p: PageRow, f: Filter) => {
  if (f === 'ALL') return true;
  if (f === 'ALERT') return p.alerts.length > 0;
  if (f === 'PAUSED') return p.paused;
  if (f === 'NO_DATA') return !p.growth.sel;
  const g = growthOf(p, 'followers')?.amount ?? 0;
  return f === 'UP' ? g > 0 : g < 0;
};

export default function PageOverview({ data, onOpen, onGraphSwitch, onConnectGraph, switchingKey }: {
  data: Overview; onOpen: (key: string) => void;
  onGraphSwitch: (p: PageRow, enabled: boolean) => void; onConnectGraph: () => void; switchingKey: string | null;
}) {
  const navigate = useNavigate();
  const [chart, setChart] = useState<ChartMetric>('views');
  const [metric, setMetric] = useState<Metric>('followers');
  const [rankBy, setRankBy] = useState<RankBy>('amount');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [alertCode, setAlertCode] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim().toLowerCase());

  const { pages, total, daily } = data;
  const { range } = data;
  const days = range.days;
  const label = rangeLabel(range);
  const sum = total.sel;
  const posts = useMemo(() => pages.reduce((s, p) => s + (p.postsSel ?? 0), 0), [pages]);
  const silentToday = data.postsDaily[dayjs().format('YYYY-MM-DD')] ?? 0;

  const points = useMemo(() => fillDays(daily, chartDays(range), (r) => r[chart], range.to), [daily, range, chart]);

  const alertGroups = useMemo(() => ALERT_KINDS.map((k) => {
    const hit = pages.filter((p) => p.alerts.some((a) => a.code === k.code));
    return { ...k, count: hit.length, error: hit.some((p) => p.alerts.some((a) => a.code === k.code && a.level === 'error')) };
  }).filter((g) => g.count > 0), [pages]);

  const ranked = useMemo(() => {
    const rows = pages.map((p) => ({ p, g: growthOf(p, metric) })).filter((r) => r.g?.amount != null);
    const value = (r: (typeof rows)[number]) => (rankBy === 'amount' ? r.g!.amount! : r.g!.pct);
    const usable = rows.filter((r) => value(r) != null).sort((a, b) => value(b)! - value(a)!);
    return {
      up: usable.filter((r) => value(r)! > 0).slice(0, 8),
      down: usable.filter((r) => value(r)! < 0).reverse().slice(0, 8),
      max: Math.max(1, ...usable.map((r) => Math.abs(value(r)!))),
      skipped: pages.length - usable.length,
    };
  }, [pages, metric, rankBy]);

  const counts = useMemo(() => Object.fromEntries((['ALL', 'ALERT', 'UP', 'DOWN', 'NO_DATA', 'PAUSED'] as Filter[])
    .map((f) => [f, pages.filter((p) => matches(p, f)).length])) as Record<Filter, number>, [pages]);

  const rows = useMemo(() => pages
    .filter((p) => !query || p.name.toLowerCase().includes(query) || (p.cookiePageId || '').includes(query) || (p.graphPageId || '').includes(query))
    .filter((p) => (alertCode ? p.alerts.some((a) => a.code === alertCode) : matches(p, filter))), [pages, query, filter, alertCode]);

  const columns = useMemo<ColumnsType<PageRow>>(() => {
    // Page chưa có dữ liệu luôn nằm cuối, dù sắp tăng hay giảm
    const by = (f: (p: PageRow) => number | null | undefined) => (a: PageRow, b: PageRow, order?: 'ascend' | 'descend' | null) => {
      const x = f(a), y = f(b);
      if (x == null || y == null) return x == null && y == null ? 0 : (x == null ? 1 : -1) * (order === 'descend' ? -1 : 1);
      return x - y;
    };
    const dir: ('ascend' | 'descend')[] = ['descend', 'ascend'];
    return [
      {
        title: 'Page', key: 'name', sorter: (a, b) => a.name.localeCompare(b.name, 'vi'), width: 185,
        render: (_, p) => (
          <div className="pgd-name">
            <span className="pgd-name-row">
              <button type="button" title={`Xem số liệu ${p.name}`} onClick={(e) => { e.stopPropagation(); onOpen(p.key); }}>{p.name}</button>
              {(p.cookiePageId || p.graphPageId) && (
                <a href={`https://www.facebook.com/${p.cookiePageId || p.graphPageId}`} target="_blank" rel="noreferrer" title="Mở trên Facebook" aria-label={`Mở ${p.name} trên Facebook`} onClick={(e) => e.stopPropagation()}><LinkOutlined /></a>
              )}
            </span>
            <span className="pm-muted">
              {p.paused ? 'Tạm dừng' : p.ambiguous ? 'Trùng tên với page khác' : p.dataEnd ? `Số liệu đến ${dm(p.dataEnd)}` : p.hasToken ? NO_DATA : 'Chưa có token Graph'}
            </span>
          </div>
        ),
      },
      {
        title: 'Theo dõi', key: 'followers', width: 118, sortDirections: dir, sorter: by((p) => p.followers),
        render: (_, p) => (p.followers == null ? <span className="pm-muted">{NO_DATA}</span> : <b className="pgd-num">{full(p.followers)}</b>),
      },
      {
        title: 'Tiền', key: 'earnings', width: 120, sortDirections: dir, sorter: by((p) => p.earnings?.sel?.amount),
        render: (_, p) => {
          const e = p.earnings?.sel;
          if (!e) return <span className="pm-muted">{NO_DATA}</span>;
          return (
            <div className="pm-num" title={`${e.currency ? MONEY_NOTE : NO_UNIT}. Tính đến ${dm(e.to)}`}>
              <b className="pgd-num">{money(e.amount, e.currency)}</b>
              <span className="pm-muted">{e.pct != null ? <Pct value={e.pct} /> : e.days < days ? `${e.days}/${days} ngày` : 'ước tính'}</span>
            </div>
          );
        },
      },
      {
        title: 'Tăng thêm', key: 'gained', width: 120, sortDirections: dir, defaultSortOrder: 'descend',
        sorter: by((p) => growthOf(p, 'followers')?.amount),
        render: (_, p) => {
          const f = p.growth.sel?.followers;
          if (f?.gained == null) return <span className="pm-muted">{NO_DATA}</span>;
          return (
            <div className="pm-num" title={f.follows != null ? `${full(f.follows)} theo dõi mới, ${full(f.unfollows ?? 0)} bỏ theo dõi` : 'Hiệu hai lần ghi nhận số người theo dõi'}>
              <b className={`pgd-num ${tone(f.gained)}`}>{signed(f.gained)}</b>
              <span className="pm-muted">{f.pct != null ? <Pct value={f.pct} /> : 'chưa tính được %'}{f.days < days && ` · ${f.days}/${days} ngày`}</span>
            </div>
          );
        },
      },
      {
        title: 'Lượt xem', key: 'views', width: 145, sortDirections: dir, sorter: by((p) => p.growth.sel?.views.current),
        render: (_, p) => {
          const v = p.growth.sel?.views;
          if (v?.current == null) return <span className="pm-muted">{NO_DATA}</span>;
          return (
            <div className="pm-num">
              <b className="pgd-num">{full(v.current)}</b>
              <span className="pm-muted">{v.pct != null ? <Pct value={v.pct} /> : v.days < days ? `${v.days}/${days} ngày` : 'chưa so được'}</span>
            </div>
          );
        },
      },
      { title: 'Xem 30 ngày', key: 'spark', width: 132, render: (_, p) => <Spark values={p.spark} /> },
      {
        title: 'Bài đã đăng', key: 'posts', width: 116, sortDirections: dir, sorter: by((p) => p.postsSel),
        render: (_, p) => (
          <div className="pm-num">
            <b className="pgd-num">{p.postsSel ?? 0}</b>
            <span className="pm-muted">{p.lastPublishedAt ? dayjs(p.lastPublishedAt).format('HH:mm DD/MM') : 'chưa có bài'}</span>
          </div>
        ),
      },
      {
        title: 'Tình trạng', key: 'alerts', width: 145, sortDirections: dir, sorter: by((p) => p.alerts.length),
        render: (_, p) => (p.alerts.length === 0
          ? <span className="pm-muted">{p.paused ? 'Tạm dừng' : 'Bình thường'}</span>
          : (
            <div className="pgd-state" title={p.alerts.map((a) => a.text).join('\n')}>
              <span className={`pgd-flag is-${p.alerts[0].level}`}>{p.alerts[0].text}</span>
              {p.alerts.length > 1 && <span className="pm-muted">và {p.alerts.length - 1} việc khác</span>}
            </div>
          )),
      },
      {
        title: 'Qua Graph', key: 'graph', width: 95,
        render: (_, p) => {
          if (!p.hasToken) return <span className="pm-muted">Không có</span>;
          if (p.mode === 'TOKEN_ONLY') return <span className="pm-muted">Chỉ Graph</span>;
          return (
            <span onClick={(e) => e.stopPropagation()}>
              <Switch size="small" checked={p.mode === 'GRAPH'} disabled={p.tokenStatus === 'EXPIRED' && p.mode !== 'GRAPH'} loading={switchingKey === p.key}
                aria-label={`Đăng ${p.name} qua Graph API`} onChange={(v) => onGraphSwitch(p, v)} />
            </span>
          );
        },
      },
    ];
  }, [days, onOpen, onGraphSwitch, switchingKey]);

  const earned = total.earningsSel;
  const kpis: { label: string; value: number | null; text?: string; note: string; delta: ReactNode }[] = [
    {
      label: 'Người theo dõi', value: total.followers,
      note: total.followers == null ? '' : `${total.pagesWithFollowerCount}/${pages.length} page có số liệu`,
      delta: sum.gained != null && <span className={tone(sum.gained)}>{signed(sum.gained)} {days > 1 ? `trong ${label}` : label}</span>,
    },
    {
      label: `Lượt xem ${label}`, value: sum.views, note: sum.views == null ? '' : `${sum.pagesWithViews}/${pages.length} page có số liệu`,
      delta: sum.viewsPct != null ? <Pct value={sum.viewsPct} /> : sum.views != null && <span className="pm-muted">chưa đủ kỳ trước để so</span>,
    },
    {
      label: `Tương tác ${label}`, value: sum.engagements, note: sum.views && sum.engagements != null ? `${(sum.engagements / sum.views * 100).toFixed(1).replace('.', ',')}% lượt xem` : '',
      delta: sum.engagementsPct != null ? <Pct value={sum.engagementsPct} /> : sum.engagements != null && <span className="pm-muted">chưa đủ kỳ trước để so</span>,
    },
    {
      label: `Tiền ước tính ${label}`, value: earned?.amount ?? null, text: earned ? money(earned.amount, earned.currency) : undefined,
      note: earned ? `${earned.pages}/${pages.length} page có số liệu` : '',
      delta: <span className="pm-muted">{!earned ? 'Kiếm tiền nội dung' : earned.currency ? 'số ước tính của Facebook' : 'chưa rõ đơn vị tiền'}</span>,
    },
    {
      label: `Bài đã đăng ${label}`, value: posts, note: 'đăng qua tool',
      delta: <span className="pm-muted">{full(silentToday)} bài hôm nay</span>,
    },
  ];

  const rankList = (list: typeof ranked.up, empty: string) => (list.length === 0 ? <div className="pgd-empty is-short">{empty}</div> : (
    <ol className="pgd-rank">
      {list.map(({ p, g }, i) => {
        const v = rankBy === 'amount' ? g!.amount! : g!.pct!;
        return (
          <li key={p.key}>
            <button type="button" onClick={() => onOpen(p.key)}>
              <span className="pgd-rank-no">{i + 1}</span>
              <span className="pgd-rank-name" title={p.name}>{p.name}</span>
              <span className="pgd-rank-bar"><i className={v > 0 ? 'is-up' : 'is-down'} style={{ width: `${Math.max(2, (Math.abs(v) / ranked.max) * 100)}%` }} /></span>
              <b className={tone(g!.amount)}>{signed(g!.amount!)}</b>
              <span className="pgd-rank-pct">{g!.pct != null ? pctText(g!.pct) : <Tooltip title="Mốc đầu kỳ dưới 1.000 nên % không có ý nghĩa">—</Tooltip>}</span>
            </button>
          </li>
        );
      })}
    </ol>
  ));

  return (
    <>
      <div className="pgd-kpis is-five">
        {kpis.map((k) => (
          <section key={k.label} className="ov-card pgd-kpi">
            <span>{k.label}</span>
            {k.value == null ? <b className="is-none">{NO_DATA}</b> : <b title={k.text ?? full(k.value)}>{k.text ?? full(k.value)}</b>}
            <div>{k.delta}</div>
            <em>{k.note}</em>
          </section>
        ))}
      </div>

      <div className="pgd-split">
        <section className="ov-card pgd-card">
          <div className="pgd-card-head">
            <h3>Toàn bộ page theo ngày{days === 1 && `, 7 ngày đến ${dm(range.to!)}`}</h3>
            <AppTabs<ChartMetric> size="small" ariaLabel="Chỉ số trên biểu đồ" value={chart} onChange={setChart}
              items={[{ value: 'views', label: 'Lượt xem' }, { value: 'engagements', label: 'Tương tác' }, { value: 'netFollows', label: 'Theo dõi ròng' }]} />
          </div>
          <TrendChart points={points} kind={chart === 'netFollows' ? 'bars' : 'line'} height={250}
            label={chart === 'views' ? 'lượt xem' : chart === 'engagements' ? 'tương tác' : 'theo dõi mới trừ bỏ theo dõi'} />
        </section>
        <section className="ov-card pgd-card">
          <div className="pgd-card-head"><h3>Cần xử lý</h3><span className="pm-muted">{counts.ALERT} page</span></div>
          {alertGroups.length === 0 ? <div className="pgd-empty">Không có page nào cần xử lý</div> : (
            <ul className="pgd-alerts">
              {alertGroups.map((g) => (
                <li key={g.code} className={alertCode === g.code ? 'is-on' : ''}>
                  <button type="button" aria-pressed={alertCode === g.code} onClick={() => setAlertCode(alertCode === g.code ? null : g.code)}>
                    <b className={g.error ? 'is-error' : 'is-warn'}>{g.count}</b>
                    <span><strong>{g.title}</strong><small>{g.hint}</small></span>
                  </button>
                  {g.fix && <Button size="small" onClick={() => (g.code === 'COOKIE' ? navigate('/dashboard/connections') : onConnectGraph())}>Sửa<RightOutlined /></Button>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="ov-card pgd-card">
        <div className="pgd-card-head">
          <h3>Xếp hạng tăng trưởng {label}</h3>
          <div className="pgd-tabs">
            <AppTabs<Metric> size="small" ariaLabel="Xếp hạng theo chỉ số" value={metric} onChange={setMetric}
              items={[{ value: 'followers', label: 'Người theo dõi' }, { value: 'views', label: 'Lượt xem' }]} />
            <AppTabs<RankBy> size="small" ariaLabel="Xếp hạng theo số hay phần trăm" value={rankBy} onChange={setRankBy}
              items={[{ value: 'amount', label: 'Số tăng thêm' }, { value: 'percent', label: 'Phần trăm' }]} />
          </div>
        </div>
        <div className="pgd-ranks">
          <div><h4>Tăng nhiều nhất</h4>{rankList(ranked.up, 'Chưa có page nào tăng')}</div>
          <div><h4>Giảm nhiều nhất</h4>{rankList(ranked.down, 'Không có page nào giảm')}</div>
        </div>
        {ranked.skipped > 0 && (
          <p className="pm-muted pgd-foot">
            {ranked.skipped} page không xếp hạng vì {metric === 'views' ? 'chưa đủ số liệu của kỳ trước' : 'chưa đủ số liệu trong kỳ'}{rankBy === 'percent' && ', hoặc mốc đầu kỳ dưới 1.000'}.
          </p>
        )}
      </section>

      <section className="cb-board pm-board pgd-table">
        <div className="cb-toolbar">
          <Input className="cb-search" prefix={<SearchOutlined />} placeholder="Tìm tên page hoặc ID" value={search} onChange={(e) => setSearch(e.target.value)} allowClear />
          {alertCode ? (
            <Button onClick={() => setAlertCode(null)}>Đang lọc: {ALERT_KINDS.find((k) => k.code === alertCode)?.title} · Bỏ lọc</Button>
          ) : (
            <AppTabs<Filter> className="cb-tabs" ariaLabel="Lọc page" value={filter} onChange={setFilter}
              items={[
                { value: 'ALL', label: 'Tất cả', count: counts.ALL },
                { value: 'ALERT', label: 'Cần xử lý', count: counts.ALERT, tone: counts.ALERT ? 'error' : 'default' },
                { value: 'UP', label: 'Đang tăng', count: counts.UP },
                { value: 'DOWN', label: 'Đang giảm', count: counts.DOWN },
                { value: 'NO_DATA', label: NO_DATA, count: counts.NO_DATA },
                { value: 'PAUSED', label: 'Tạm dừng', count: counts.PAUSED },
              ]} />
          )}
        </div>
        <Table<PageRow>
          className="cb-table pm-table"
          columns={columns}
          dataSource={rows}
          rowKey="key"
          size="middle"
          scroll={{ x: 1150 }} tableLayout="fixed"
          showSorterTooltip={false}
          pagination={rows.length > 25 ? { defaultPageSize: 25, size: 'small', showSizeChanger: true, pageSizeOptions: [25, 50, 100], showTotal: (n) => `${n} page` } : false}
          onRow={(p) => ({ onClick: () => onOpen(p.key), style: { cursor: 'pointer' } })}
          locale={{ emptyText: <div className="cb-empty">Không có page nào khớp bộ lọc</div> }}
        />
      </section>
    </>
  );
}
