import { useEffect, useState } from 'react';
import { Tooltip } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import api from '../../config/axios';

export interface GoogleTrend {
  keyword: string;
  traffic: number;
  trafficText: string;
  rank: number;
  isNew?: boolean;
  rising?: boolean;
  news: { title: string; url: string; source: string }[];
}

const NON_LATIN = /[^\P{L}\p{Script=Latin}]/u;

/** "Đang hot trên Google": từ khoá người Việt đang tìm nhiều nhất (Google Trends VN), bấm là săn. */
const GoogleTrendsStrip = ({ onPick }: { onPick: (keyword: string) => void }) => {
  const [items, setItems] = useState<GoogleTrend[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get('/viral-sources/google-trends');
      // Google VN lẫn cả từ khoá chữ Hàn, Hoa… săn không ra bài tiếng Việt → bỏ
      setItems((Array.isArray(res.data?.items) ? res.data.items as GoogleTrend[] : []).filter((t) => !NON_LATIN.test(t.keyword)));
      setError(res.data?.success === false ? res.data?.error || 'Không đọc được Google Trends' : '');
    } catch (e: any) {
      setError(e?.message || 'Không đọc được Google Trends');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 5 * 60_000);
    return () => clearInterval(t);
  }, []);

  if (!loading && items.length === 0 && !error) return null;

  return (
    <div className="gt-strip">
      <div className="gt-head">
        <i>Đang hot trên Google</i>
        <button type="button" className="gt-reload" onClick={load} title="Tải lại" disabled={loading}>
          <ReloadOutlined spin={loading} />
        </button>
      </div>
      {error && items.length === 0 ? (
        <span className="gt-error">{error}</span>
      ) : (
        <div className="gt-row">
          {items.map((t) => (
            <Tooltip
              key={t.keyword}
              title={
                t.news?.length ? (
                  <div className="gt-tip">
                    {t.news.slice(0, 3).map((n) => (
                      <div key={n.url}>
                        <b>{n.source}</b> · {n.title}
                      </div>
                    ))}
                  </div>
                ) : `Săn bài theo "${t.keyword}"`
              }
            >
              <button type="button" className="gt-chip" onClick={() => onPick(t.keyword)}>
                <span className="gt-rank">{t.rank}</span>
                <span className="gt-kw">{t.keyword}</span>
                <span className="gt-traffic">{t.trafficText} lượt</span>
                {t.isNew ? <span className="gt-badge is-new">Mới nổi</span> : t.rising ? <span className="gt-badge is-up">Đang lên</span> : null}
              </button>
            </Tooltip>
          ))}
        </div>
      )}
    </div>
  );
};

export default GoogleTrendsStrip;
