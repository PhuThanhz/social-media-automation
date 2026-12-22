import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { App, Alert, Button, Empty, Select, Spin, Switch, Tooltip } from 'antd';
import { ExportOutlined, ReloadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/vi';
import api from '../../config/axios';
import AppTabs from '../../components/common/AppTabs';

dayjs.extend(relativeTime);

interface TrendItem {
  id: number;
  source: string;
  title: string;
  url: string;
  categories: number[];
  volume: number | null;
  growthPct: number | null;
  rank: number | null;
  startedAt: string | null;
  endedAt: string | null;
  active: boolean;
  related: string[];
  firstSeenAt: string;
  isNew: boolean;
  laneIds: number[];
}

interface TrendLane {
  id: number;
  name: string;
  categories: number[];
  termCount: number;
}

interface TrendOverview {
  updatedAt: string | null;
  errors: Record<string, string>;
  items: TrendItem[];
  lanes: TrendLane[];
  categories: Record<string, string>;
  sources: Record<string, string>;
  alertEnabled: boolean;
  alertMinVolume: number;
}

const NO_LANE = -1;
const ALL = 0;

const compact = (n: number | null | undefined) => {
  if (n == null) return '—';
  if (n >= 1_000_000) return `${Math.round(n / 100_000) / 10}M`;
  if (n >= 1_000) return `${Math.round(n / 100) / 10}K`;
  return String(n);
};

const growthText = (g: number | null) => (g == null ? '' : g >= 1000 ? '+1.000%' : `+${g}%`);

interface Props {
  modeTabs: ReactNode;
  onHunt: (keyword: string) => void;
}

/** Trang "Xu hướng": Google đang tìm gì + báo đang được đọc nhiều, chia theo tuyến content. */
export default function TrendsView({ modeTabs, onHunt }: Props) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [lane, setLane] = useState<number>(ALL);
  const [category, setCategory] = useState<number | undefined>();
  const [onlyActive, setOnlyActive] = useState(false);
  const [sort, setSort] = useState<'VOLUME' | 'NEW'>('VOLUME');
  const [refreshing, setRefreshing] = useState(false);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['trends'],
    queryFn: async () => (await api.get('/trends')).data as TrendOverview,
    refetchInterval: 5 * 60_000,
    retry: 2,
  });

  const items = data?.items ?? [];
  const google = useMemo(() => items.filter((t) => t.source === 'GOOGLE'), [items]);
  const news = useMemo(() => items.filter((t) => t.source !== 'GOOGLE'), [items]);
  const catName = (id: number) => data?.categories?.[String(id)] ?? `#${id}`;
  const laneName = (id: number) => data?.lanes.find((l) => l.id === id)?.name ?? '';
  const inLane = (t: TrendItem) => lane === ALL || (lane === NO_LANE ? t.laneIds.length === 0 : t.laneIds.includes(lane));

  const googleRows = useMemo(() => {
    const rows = google
      .filter(inLane)
      .filter((t) => !category || t.categories.includes(category))
      .filter((t) => !onlyActive || t.active);
    return rows.sort((a, b) => (sort === 'NEW'
      ? (b.startedAt || '').localeCompare(a.startedAt || '')
      : (b.volume ?? 0) - (a.volume ?? 0) || (b.growthPct ?? 0) - (a.growthPct ?? 0)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [google, lane, category, onlyActive, sort]);

  const newsBySource = useMemo(() => {
    const m = new Map<string, TrendItem[]>();
    for (const t of news.filter(inLane)) {
      if (!m.has(t.source)) m.set(t.source, []);
      m.get(t.source)!.push(t);
    }
    m.forEach((list) => list.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [news, lane]);

  const laneCount = (id: number) => google.filter((t) => (id === NO_LANE ? t.laneIds.length === 0 : t.laneIds.includes(id))).length;
  const usedCats = useMemo(() => {
    const c = new Map<number, number>();
    google.filter(inLane).forEach((t) => t.categories.forEach((x) => c.set(x, (c.get(x) || 0) + 1)));
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [google, lane]);

  const currentLane = data?.lanes.find((l) => l.id === lane);

  const refresh = async () => {
    setRefreshing(true);
    try {
      const r = (await api.post('/trends/refresh')).data;
      const errs = Object.values(r.errors || {});
      if (errs.length) message.warning(`Có nguồn lỗi: ${errs.join(' · ')}`);
      else message.success(`Đã cập nhật: ${r.google} từ khoá Google, ${r.news} tin xem nhiều${r.newCount ? ` · ${r.newCount} mới` : ''}`);
      await refetch();
    } catch {
      message.error('Không làm mới được, thử lại sau');
    } finally {
      setRefreshing(false);
    }
  };

  const saveLaneCats = async (cats: number[]) => {
    if (!currentLane) return;
    await api.put(`/trends/lanes/${currentLane.id}/categories`, { categories: cats });
    queryClient.invalidateQueries({ queryKey: ['trends'] });
  };

  const saveAlert = async (patch: { alertEnabled?: boolean; alertMinVolume?: number }) => {
    await api.put('/trends/settings', patch);
    queryClient.invalidateQueries({ queryKey: ['trends'] });
  };

  const toStudio = (t: TrendItem) => navigate('/dashboard/news-studio', { state: { studioArticles: [{ url: t.url }] } });

  return (
    <div className="ch">
      <div className="ch-top">{modeTabs}</div>
      <section className="cb-board tr-board">
        <div className="cb-head">
          <div>
            <div className="cb-eyebrow">Xu hướng</div>
            <h2 className="cb-title">
              {data ? `${google.length} từ khoá Google · ${google.filter((t) => t.active).length} đang hot` : 'Xu hướng'}
            </h2>
            <div className="cb-sub">
              {data?.updatedAt ? `Cập nhật ${dayjs(data.updatedAt).format('HH:mm DD/MM')} · tự làm mới 30 phút/lần` : 'Đang chờ lần cập nhật đầu tiên'}
            </div>
          </div>
          <div className="tr-head-actions">
            <span className="tr-alert">
              <Switch size="small" checked={!!data?.alertEnabled} onChange={(v) => saveAlert({ alertEnabled: v })} />
              <span>Báo Telegram khi có xu hướng mới từ</span>
              <Select size="small" value={data?.alertMinVolume ?? 2000} disabled={!data?.alertEnabled} style={{ width: 110 }}
                onChange={(v) => saveAlert({ alertMinVolume: v })}
                options={[500, 1000, 2000, 5000, 10000, 20000].map((v) => ({ value: v, label: `${compact(v)}+ lượt tìm` }))} />
            </span>
            <Button type="primary" icon={<ReloadOutlined />} loading={refreshing} onClick={refresh}>Làm mới</Button>
          </div>
        </div>

        {isError && <Alert className="tr-note" type="error" showIcon message="Không tải được xu hướng" action={<Button size="small" onClick={() => refetch()}>Thử lại</Button>} />}
        {data && Object.keys(data.errors || {}).length > 0 && (
          <Alert className="tr-note" type="warning" showIcon message={`Lần cập nhật gần nhất có nguồn lỗi: ${Object.values(data.errors).join(' · ')}`} />
        )}

        <AppTabs
          className="tr-lanes"
          ariaLabel="Tuyến content"
          value={String(lane)}
          onChange={(v) => { setLane(Number(v)); setCategory(undefined); }}
          items={[
            { value: String(ALL), label: `Tất cả ${google.length}` },
            ...(data?.lanes ?? []).map((l) => ({ value: String(l.id), label: `${l.name} ${laneCount(l.id)}` })),
            { value: String(NO_LANE), label: `Chưa thuộc tuyến ${laneCount(NO_LANE)}` },
          ]}
        />

        {currentLane && (
          <div className="tr-lane-cfg">
            <span>Tuyến <b>{currentLane.name}</b> nhận xu hướng thuộc chủ đề</span>
            <Select mode="multiple" size="small" style={{ minWidth: 260 }} placeholder="Chọn chủ đề Google"
              value={currentLane.categories}
              onChange={saveLaneCats}
              options={Object.entries(data?.categories ?? {}).map(([id, name]) => ({ value: Number(id), label: name }))} />
            <span className="pm-muted">và xu hướng có chứa từ khoá của tuyến{currentLane.termCount ? ` (${currentLane.termCount} từ khoá / tên tỉnh)` : ''}.</span>
          </div>
        )}

        <div className="cb-toolbar tr-toolbar">
          <Select allowClear placeholder="Mọi chủ đề" value={category} onChange={setCategory} style={{ width: 220 }}
            options={usedCats.map(([id, n]) => ({ value: id, label: `${catName(id)} (${n})` }))} />
          <AppTabs<'VOLUME' | 'NEW'> className="cb-tabs" ariaLabel="Sắp xếp" value={sort} onChange={setSort}
            items={[{ value: 'VOLUME', label: 'Nhiều lượt tìm' }, { value: 'NEW', label: 'Mới nổi' }]} />
          <label className="tr-check">
            <Switch size="small" checked={onlyActive} onChange={setOnlyActive} /> Chỉ cái đang hot
          </label>
        </div>

        {isLoading ? <div className="ch-center"><Spin /></div> : (
          <div className="tr-grid">
            <div className="tr-col">
              <div className="tr-col-head">Google đang tìm <span className="pm-muted">· 24 giờ qua</span></div>
              {googleRows.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={lane === ALL ? 'Chưa có xu hướng — bấm Làm mới' : 'Tuyến này chưa có xu hướng nào trong 24 giờ'} />
              ) : (
                <div className="tr-list">
                  {googleRows.map((t, i) => (
                    <div key={t.id} className="tr-row">
                      <span className="tr-rank">{i + 1}</span>
                      <div className="tr-main">
                        <div className="tr-title">
                          <a href={t.url} target="_blank" rel="noreferrer">{t.title}</a>
                          {t.isNew && <span className="tr-tag is-new">Mới</span>}
                          {t.active ? <span className="tr-tag is-hot">Đang hot</span> : <span className="tr-tag">Đã nguội</span>}
                        </div>
                        <div className="tr-meta">
                          {t.startedAt && <span>Bắt đầu {dayjs(t.startedAt).locale('vi').fromNow()}</span>}
                          {t.categories.map((c) => <span key={c}>{catName(c)}</span>)}
                          {t.laneIds.map((id) => <span key={id} className="tr-lane-tag">{laneName(id)}</span>)}
                        </div>
                        {t.related.length > 0 && (
                          <div className="tr-related">
                            {t.related.slice(0, 5).map((r) => (
                              <button key={r} type="button" onClick={() => onHunt(r)} title="Săn bài theo cụm này">{r}</button>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="tr-num">
                        <b>{compact(t.volume)}+</b>
                        <span>{growthText(t.growthPct)}</span>
                      </div>
                      <div className="tr-actions">
                        <Button size="small" type="primary" onClick={() => onHunt(t.title)}>Săn bài</Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="tr-col">
              <div className="tr-col-head">Báo đang được đọc nhiều</div>
              {newsBySource.size === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={lane === ALL ? 'Chưa có tin' : 'Không có tin xem nhiều khớp tuyến này'} />
              ) : [...newsBySource.entries()].map(([src, list]) => (
                <div key={src} className="tr-news">
                  <div className="tr-news-src">{data?.sources?.[src] ?? src}</div>
                  {list.slice(0, 15).map((t) => (
                    <div key={t.id} className="tr-news-row">
                      <span className="tr-rank">{t.rank}</span>
                      <a href={t.url} target="_blank" rel="noreferrer" className="tr-news-title">{t.title}</a>
                      <span className="tr-news-actions">
                        <Tooltip title="Mở bài báo"><a href={t.url} target="_blank" rel="noreferrer"><ExportOutlined /></a></Tooltip>
                        <Button size="small" onClick={() => toStudio(t)}>Viết bài</Button>
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
