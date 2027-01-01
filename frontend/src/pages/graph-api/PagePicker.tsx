import { useMemo, useState } from 'react';
import { App, Button, Checkbox, Input, Popconfirm, Select } from 'antd';
import { DeleteOutlined, PlusOutlined, SearchOutlined, SettingOutlined } from '@ant-design/icons';
import { stripVietnameseAccents } from '../playwright-poster/shared';
import { cleanPageName, EMPTY_STAT, shortTime, type GraphPage, type PageStat } from './scheduleStats';

type PageSet = { name: string; pages: string[] };
const SETS_KEY = 'graph_page_sets';
const readSets = (): PageSet[] => {
  try { return JSON.parse(localStorage.getItem(SETS_KEY) || '[]'); } catch { return []; }
};

interface Props {
  pages: GraphPage[];
  stats: Map<number, PageStat>;
  value: number[];
  onChange: (ids: number[]) => void;
  onConnect: () => void;
  disabled?: boolean;
}

/** Chọn Trang nhận bài: tìm, lọc Trang đang thiếu bài, chọn hết, lưu nhóm Trang hay dùng. */
export default function PagePicker({ pages, stats, value, onChange, onConnect, disabled }: Props) {
  const { message } = App.useApp();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'ALL' | 'EMPTY' | 'NO_TODAY' | 'PICKED'>('ALL');
  const [sets, setSets] = useState(readSets);
  const [setName, setSetName] = useState('');

  const statOf = (id: number) => stats.get(id) || EMPTY_STAT;
  const visible = useMemo(() => {
    const q = stripVietnameseAccents(search.trim().toLowerCase());
    return pages.filter((p) => {
      const s = stats.get(p.id) || EMPTY_STAT;
      if (filter === 'EMPTY' && s.today + s.later > 0) return false;
      if (filter === 'NO_TODAY' && s.today + s.done > 0) return false;
      if (filter === 'PICKED' && !value.includes(p.id)) return false;
      return !q || stripVietnameseAccents(`${p.pageName || ''} ${p.platformAccountId}`.toLowerCase()).includes(q);
    });
  }, [pages, stats, search, filter, value]);
  const picked = visible.filter((p) => value.includes(p.id)).length;
  const all = visible.length > 0 && picked === visible.length;

  const toggle = (id: number) => { if (!disabled) onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]); };
  const toggleAll = () => {
    const ids = new Set(visible.map((p) => p.id));
    onChange(all ? value.filter((v) => !ids.has(v)) : [...new Set([...value, ...ids])]);
  };
  const saveSets = (next: PageSet[]) => { setSets(next); localStorage.setItem(SETS_KEY, JSON.stringify(next)); };
  const addSet = () => {
    const name = setName.trim();
    if (!name) return;
    saveSets([...sets.filter((s) => s.name !== name), { name, pages: pages.filter((p) => value.includes(p.id)).map((p) => p.platformAccountId) }]);
    setSetName('');
    message.success(`Đã lưu nhóm "${name}"`);
  };

  return (
    <>
      <div className="gp-sets">
        <Select
          value={null}
          disabled={disabled}
          placeholder="Dùng nhóm Trang đã lưu"
          notFoundContent="Chưa có nhóm nào. Tick Trang rồi bấm Lưu nhóm Trang."
          onChange={(name: string | null) => {
            const set = sets.find((s) => s.name === name);
            if (set) onChange(pages.filter((p) => set.pages.includes(p.platformAccountId)).map((p) => p.id));
          }}
          options={sets.map((s) => ({ value: s.name, label: `${s.name} (${s.pages.length} Trang)` }))}
          optionRender={(o) => (
            <span className="gp-set-opt">
              <span>{o.label}</span>
              <Button size="small" type="text" icon={<DeleteOutlined />} aria-label={`Xoá nhóm ${o.value}`}
                onClick={(e) => { e.stopPropagation(); saveSets(sets.filter((s) => s.name !== o.value)); }} />
            </span>
          )}
        />
        <Popconfirm
          icon={null}
          title="Lưu các Trang đang tick thành nhóm"
          description={<Input autoFocus value={setName} onChange={(e) => setSetName(e.target.value)} placeholder="Tên nhóm, vd Giải trí" />}
          okText="Lưu"
          cancelText="Huỷ"
          onConfirm={addSet}
        >
          <Button icon={<PlusOutlined />} disabled={disabled || value.length === 0}>Lưu nhóm Trang</Button>
        </Popconfirm>
        <Button icon={<SettingOutlined />} onClick={onConnect}>Kết nối Graph API</Button>
      </div>

      <div className="ap is-open">
        <div className="ap-panel">
          <div className="ap-bar">
            <Input allowClear prefix={<SearchOutlined />} placeholder="Tìm Trang" value={search} onChange={(e) => setSearch(e.target.value)} className="ap-search" />
            <Select className="ap-filter" value={filter} onChange={setFilter} popupMatchSelectWidth={false} aria-label="Lọc Trang" options={[
              { value: 'ALL', label: 'Mọi Trang' },
              { value: 'EMPTY', label: 'Hết bài chờ' },
              { value: 'NO_TODAY', label: 'Hôm nay chưa có bài' },
              { value: 'PICKED', label: 'Đang chọn' },
            ]} />
          </div>
          <label className="ap-all">
            <Checkbox checked={all} indeterminate={picked > 0 && !all} disabled={disabled || visible.length === 0} onChange={toggleAll} />
            <span>Chọn tất cả đang hiện</span>
            <span className="ap-muted">{picked}/{visible.length}</span>
          </label>
          <div className="ap-list">
            {visible.length === 0 ? <div className="ap-empty">{pages.length ? 'Không có Trang khớp' : 'Chưa có Trang nào sẵn sàng. Bấm Kết nối Graph API.'}</div> : visible.map((p) => {
              const s = statOf(p.id);
              const waiting = s.today + s.later;
              const on = value.includes(p.id);
              return (
                <div key={p.id} className={`ap-item${on ? ' is-on' : ''}`}>
                  <Checkbox checked={on} disabled={disabled} onChange={() => toggle(p.id)} aria-label={cleanPageName(p.pageName, p.platformAccountId)} />
                  <span className="ap-name" title={`ID ${p.platformAccountId}`} onClick={() => toggle(p.id)}>{cleanPageName(p.pageName, p.platformAccountId)}</span>
                  {p.tokenStatus === 'EXPIRING_SOON' && <span className="gp-warn">Token sắp hết hạn</span>}
                  <span className={`gp-wait${waiting ? '' : ' is-empty'}`}>
                    {waiting ? `${waiting} chờ, đến ${shortTime(s.last)}` : 'Hết bài chờ'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}
