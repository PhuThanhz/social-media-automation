import { useMemo, useState } from 'react';
import { Checkbox, Input } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import type { SocialAccount } from './types';

export type AccountQuota = { current: number; target: number };

interface AccountPickerProps {
  value?: string[];
  onChange?: (vals: string[]) => void;
  /** Gọi thêm sau onChange (Form.Item giữ onChange cho chính nó) */
  onSelectionChange?: (vals: string[]) => void;
  pages: SocialAccount[];
  personals: SocialAccount[];
  accountTargetValue: (account: SocialAccount) => string;
  viaNameOf: (account: SocialAccount) => string | undefined;
  coAdminViasByPageName: Map<string, string[]>;
  quotaByValue?: Map<string, AccountQuota>;
}

type Row = { value: string; acc: SocialAccount; name: string; coAdmin: boolean; expired: boolean };
type Group = { key: string; title: string; rows: Row[] };

const NO_VIA = 'Chưa rõ Via';
const PERSONAL_KEY = '__personal__';
const cleanNickName = (s: string) => s.replace(/^👤\s*Nick Cá Nhân\s*\((.*)\)$/, '$1');

// Chọn Page theo Via: lọc theo Via, tick từng page hoặc cả Via; thu gọn thì chỉ hiện tóm tắt.
export default function AccountPicker({
  value,
  onChange,
  onSelectionChange,
  pages,
  personals,
  accountTargetValue,
  viaNameOf,
  coAdminViasByPageName,
  quotaByValue,
}: AccountPickerProps) {
  const selected = useMemo(() => (Array.isArray(value) ? value : value ? [value as unknown as string] : []), [value]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const [open, setOpen] = useState(selected.length === 0);
  const [viaFilter, setViaFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, Row[]>();
    pages.forEach((acc) => {
      const name = acc.pageName || acc.platformAccountId;
      const via = viaNameOf(acc) || NO_VIA;
      const row: Row = {
        value: accountTargetValue(acc),
        acc,
        name,
        coAdmin: (coAdminViasByPageName.get(name.trim().toLowerCase()) || []).length > 1,
        expired: acc.tokenStatus === 'EXPIRED',
      };
      map.set(via, [...(map.get(via) || []), row]);
    });
    const list: Group[] = Array.from(map.entries())
      .map(([key, rows]) => ({ key, title: key, rows: rows.sort((a, b) => a.name.localeCompare(b.name, 'vi')) }))
      .sort((a, b) => (a.key === NO_VIA ? 1 : b.key === NO_VIA ? -1 : b.rows.length - a.rows.length));
    if (personals.length > 0) {
      list.push({
        key: PERSONAL_KEY,
        title: 'Nick cá nhân',
        rows: personals.map((acc) => ({
          value: accountTargetValue(acc),
          acc,
          name: cleanNickName(acc.pageName || acc.platformAccountId),
          coAdmin: false,
          expired: acc.tokenStatus === 'EXPIRED',
        })),
      });
    }
    return list;
  }, [pages, personals, accountTargetValue, viaNameOf, coAdminViasByPageName]);

  const q = search.trim().toLowerCase();
  const visibleGroups = useMemo(() => groups
    .filter((g) => viaFilter === 'ALL' || g.key === viaFilter)
    .map((g) => ({
      ...g,
      rows: q ? g.rows.filter((r) => r.name.toLowerCase().includes(q) || r.acc.platformAccountId.includes(q)) : g.rows,
    }))
    .filter((g) => g.rows.length > 0), [groups, viaFilter, q]);

  const emit = (next: string[]) => {
    onChange?.(next);
    onSelectionChange?.(next);
  };
  const toggle = (val: string, on: boolean) => {
    emit(on ? [...selected.filter((v) => v !== val), val] : selected.filter((v) => v !== val));
  };
  const setMany = (vals: string[], on: boolean) => {
    const set = new Set(vals);
    const rest = selected.filter((v) => !set.has(v));
    emit(on ? [...rest, ...vals] : rest);
  };

  const countIn = (g: Group) => g.rows.filter((r) => selectedSet.has(r.value)).length;
  const summary = groups.map((g) => ({ key: g.key, title: g.title, n: countIn(g) })).filter((s) => s.n > 0);

  return (
    <div className={`ap${open ? ' is-open' : ''}`}>
      <div className="ap-summary">
        <div className="ap-summary-text">
          {selected.length === 0 ? (
            <span className="ap-muted">Chưa chọn Page nào</span>
          ) : (
            summary.map((s, i) => (
              <span key={s.key}>
                {i > 0 && <span className="ap-sep">·</span>}
                {s.title} <b>{s.n}</b>
              </span>
            ))
          )}
        </div>
        <div className="ap-summary-actions">
          {selected.length > 0 && (
            <button type="button" className="ap-link is-quiet" onClick={() => emit([])}>Bỏ chọn hết</button>
          )}
          <button type="button" className="ap-link" onClick={() => setOpen((v) => !v)}>
            {open ? 'Thu gọn' : selected.length ? 'Sửa' : 'Chọn Page'}
          </button>
        </div>
      </div>

      {open && (
        <div className="ap-panel">
          <div className="ap-bar">
            <div className="ap-vias" role="tablist" aria-label="Lọc theo Via">
              <button type="button" role="tab" aria-selected={viaFilter === 'ALL'} className={`ap-via${viaFilter === 'ALL' ? ' is-active' : ''}`} onClick={() => setViaFilter('ALL')}>
                Tất cả <span>{selected.length}/{groups.reduce((n, g) => n + g.rows.length, 0)}</span>
              </button>
              {groups.map((g) => (
                <button key={g.key} type="button" role="tab" aria-selected={viaFilter === g.key} className={`ap-via${viaFilter === g.key ? ' is-active' : ''}`} onClick={() => setViaFilter(g.key)}>
                  {g.title} <span>{countIn(g)}/{g.rows.length}</span>
                </button>
              ))}
            </div>
            <Input
              size="small"
              allowClear
              prefix={<SearchOutlined />}
              placeholder="Tìm Page"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ap-search"
            />
          </div>

          <div className="ap-list">
            {visibleGroups.length === 0 && <div className="ap-empty">Không có Page khớp</div>}
            {visibleGroups.map((g) => {
              const vals = g.rows.filter((r) => !r.expired).map((r) => r.value);
              const n = g.rows.filter((r) => selectedSet.has(r.value)).length;
              return (
                <div key={g.key} className="ap-group">
                  <label className="ap-group-head">
                    <Checkbox
                      checked={n > 0 && n === g.rows.length}
                      indeterminate={n > 0 && n < g.rows.length}
                      onChange={(e) => setMany(e.target.checked ? vals : g.rows.map((r) => r.value), e.target.checked)}
                    />
                    <b>{g.title}</b>
                    <span className="ap-muted">{n}/{g.rows.length} đã chọn</span>
                  </label>
                  {g.rows.map((r) => {
                    const quota = quotaByValue?.get(r.value);
                    return (
                      <label key={r.value} className={`ap-row${r.expired ? ' is-expired' : ''}`}>
                        <Checkbox checked={selectedSet.has(r.value)} onChange={(e) => toggle(r.value, e.target.checked)} />
                        <span className="ap-name" title={r.name}>{r.name}</span>
                        {r.coAdmin && <span className="ap-tag" title="Trang có nhiều Via cùng quản trị">2 Via</span>}
                        {r.expired && <span className="ap-exp">Hết cookie</span>}
                        {quota && (
                          <span
                            className={`ap-quota${quota.current >= quota.target ? ' is-ok' : ''}`}
                            title={`Hôm nay ${quota.current}/${quota.target} bài (đã đăng + đang chờ)`}
                          >
                            {quota.current}/{quota.target}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
