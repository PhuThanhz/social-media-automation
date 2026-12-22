import { memo } from 'react';
import type React from 'react';
import { Button, Input, Select, Checkbox, Progress, DatePicker, Dropdown, Modal, InputNumber, Drawer, Segmented, Spin, App } from 'antd';
import { SearchOutlined, MoreOutlined, PlayCircleOutlined, FileTextOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import type { ScrapeAccountOption } from './shared';

const REWRITE_MODES = [
  { value: 'REWRITE', label: 'Viết lại hoàn toàn', hint: 'Đổi câu chữ và cấu trúc, giữ nguyên ý và số liệu gốc.' },
  { value: 'HOOK', label: 'Thêm câu mở đầu gây tò mò', hint: 'Chèn 1–2 câu mở đầu, giữ nguyên thân bài.' },
  { value: 'ENGAGEMENT', label: 'Kêu gọi bình luận', hint: 'Thêm câu hỏi mở để người đọc nêu ý kiến.' },
  { value: 'STORYTELLING', label: 'Kể thành câu chuyện', hint: 'Chuyển nội dung sang giọng kể tự nhiên.' },
  { value: 'SHORTEN', label: 'Rút gọn', hint: 'Giữ chi tiết chính, bỏ phần rườm rà.' },
] as const;

interface GroupHunterDrawerProps {
  groupHunterDrawerVisible: boolean;
  setGroupHunterDrawerVisible: React.Dispatch<React.SetStateAction<boolean>>;
  groupHunterTarget: string;
  setGroupHunterTarget: React.Dispatch<React.SetStateAction<string>>;
  groupHunterLimit: number;
  setGroupHunterLimit: React.Dispatch<React.SetStateAction<number>>;
  groupHunterDateRange: [Dayjs, Dayjs];
  setGroupHunterDateRange: React.Dispatch<React.SetStateAction<[Dayjs, Dayjs]>>;
  groupHunterMediaFilter: "ALL" | "MEDIA_ONLY" | "IMAGE_ONLY" | "VIDEO_ONLY";
  setGroupHunterMediaFilter: React.Dispatch<React.SetStateAction<"ALL" | "MEDIA_ONLY" | "IMAGE_ONLY" | "VIDEO_ONLY">>;
  setGroupHunterSkipImported: React.Dispatch<React.SetStateAction<boolean>>;
  groupHunterSkipImported: boolean;
  setGroupHunterAutoSchedule: React.Dispatch<React.SetStateAction<boolean>>;
  groupHunterAutoSchedule: boolean;
  groupHunterInterval: number;
  setGroupHunterInterval: React.Dispatch<React.SetStateAction<number>>;
  groupHunterLoading: boolean;
  groupHunterResults: { id: string; url: string; author: string; caption: string; previewCover: string; images: string[]; mediaType: "IMAGE" | "VIDEO" | "TEXT"; mediaCount: number; postKind?: "POST" | "REEL" | "VIDEO"; isAlreadyImported?: boolean; postedTime?: string; postedAt?: number; dateUnknown?: boolean; aiCurated?: boolean; aiScore?: number; qualityVerdict?: string; viralAngle?: string; suggestedHook?: string; isSpam?: boolean; originalCaption?: string; aiRewritten?: boolean; }[];
  setGroupHunterResults: React.Dispatch<React.SetStateAction<{ id: string; url: string; author: string; caption: string; previewCover: string; images: string[]; mediaType: "IMAGE" | "VIDEO" | "TEXT"; mediaCount: number; postKind?: "POST" | "REEL" | "VIDEO"; isAlreadyImported?: boolean; postedTime?: string; postedAt?: number; dateUnknown?: boolean; aiCurated?: boolean; aiScore?: number; qualityVerdict?: string; viralAngle?: string; suggestedHook?: string; isSpam?: boolean; originalCaption?: string; aiRewritten?: boolean; }[]>>;
  groupHunterAiCurating: boolean;
  setGroupHunterAiOnlyQuality: React.Dispatch<React.SetStateAction<boolean>>;
  groupHunterAiOnlyQuality: boolean;
  groupHunterScheduleMode: "INTERVAL" | "GOLDEN_HOURS";
  setGroupHunterScheduleMode: React.Dispatch<React.SetStateAction<"INTERVAL" | "GOLDEN_HOURS">>;
  setGroupHunterBatchAiOpen: React.Dispatch<React.SetStateAction<boolean>>;
  groupHunterBatchAiOpen: boolean;
  groupHunterBatchAiMode: "HOOK" | "REWRITE" | "ENGAGEMENT" | "STORYTELLING" | "SHORTEN";
  setGroupHunterBatchAiMode: React.Dispatch<React.SetStateAction<"HOOK" | "REWRITE" | "ENGAGEMENT" | "STORYTELLING" | "SHORTEN">>;
  groupHunterBatchAiLoading: boolean;
  setGroupHunterBatchAiProgress: React.Dispatch<React.SetStateAction<{ current: number; total: number; }>>;
  groupHunterBatchAiProgress: { current: number; total: number; };
  setGroupHunterPreviewItem: React.Dispatch<any>;
  groupHunterPreviewItem: any;
  groupHunterGroupName: string;
  groupHunterCustomName: string;
  setGroupHunterCustomName: React.Dispatch<React.SetStateAction<string>>;
  groupHunterSelectedIds: Set<string>;
  setGroupHunterSelectedIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  favoriteGroupSearch: string;
  setFavoriteGroupSearch: React.Dispatch<React.SetStateAction<string>>;
  setFavoriteGroupsExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  favoriteGroupsExpanded: boolean;
  setFavoriteGroupCategoryFilter: React.Dispatch<React.SetStateAction<"PHIM" | "GENERAL" | "ALL">>;
  favoriteGroupCategoryFilter: "PHIM" | "GENERAL" | "ALL";
  favoriteGroups: { name: string; url: string; }[];
  handleAddFavoriteGroup: (urlToAdd?: string, nameToAdd?: string) => void;
  handleRemoveFavoriteGroup: (urlToRemove: string) => void;
  handleRenameFavoriteGroup: (urlToRename: string, currentName: string) => void;
  handleHuntFacebookGroup: () => Promise<void>;
  handleGeminiCurateGroupPosts: () => Promise<void>;
  handleApplyGroupHunterHook: (item: any) => void;
  handleCleanSpamFromSelectedPosts: () => void;
  handleExecuteGroupHunterBatchAi: () => Promise<void>;
  filteredGroupHunterPosts: { id: string; url: string; author: string; caption: string; previewCover: string; images: string[]; mediaType: "IMAGE" | "VIDEO" | "TEXT"; mediaCount: number; postKind?: "POST" | "REEL" | "VIDEO"; isAlreadyImported?: boolean; postedTime?: string; postedAt?: number; dateUnknown?: boolean; aiCurated?: boolean; aiScore?: number; qualityVerdict?: string; viralAngle?: string; suggestedHook?: string; isSpam?: boolean; originalCaption?: string; aiRewritten?: boolean; }[];
  handleImportGroupHunterPosts: () => void;
  handleImportAndSwipeGroupHunterPosts: () => void;
  allFavoriteGroups: { name: string; url: string; isConnected?: boolean; category: "PHIM" | "GENERAL"; }[];
  filteredFavoriteGroups: { name: string; url: string; isConnected?: boolean; category: "PHIM" | "GENERAL"; }[];
  visibleFavoriteGroups: { name: string; url: string; isConnected?: boolean; category: "PHIM" | "GENERAL"; }[];
  groupScanViaId: number | null;
  scrapeAccountOptions: ScrapeAccountOption[];
  setGroupHunterScrapeAccountId: (id: number | null) => void;
}

// Drawer quét bài viết từ Facebook Group / Fanpage — tách từ PlaywrightPoster, state vẫn nằm ở trang cha
function GroupHunterDrawer({
  groupHunterDrawerVisible,
  setGroupHunterDrawerVisible,
  groupHunterTarget,
  setGroupHunterTarget,
  groupHunterLimit,
  setGroupHunterLimit,
  groupHunterDateRange,
  setGroupHunterDateRange,
  groupHunterMediaFilter,
  setGroupHunterMediaFilter,
  setGroupHunterSkipImported,
  groupHunterSkipImported,
  setGroupHunterAutoSchedule,
  groupHunterAutoSchedule,
  groupHunterInterval,
  setGroupHunterInterval,
  groupHunterLoading,
  groupHunterResults,
  setGroupHunterResults,
  groupHunterAiCurating,
  setGroupHunterAiOnlyQuality,
  groupHunterAiOnlyQuality,
  groupHunterScheduleMode,
  setGroupHunterScheduleMode,
  setGroupHunterBatchAiOpen,
  groupHunterBatchAiOpen,
  groupHunterBatchAiMode,
  setGroupHunterBatchAiMode,
  groupHunterBatchAiLoading,
  setGroupHunterBatchAiProgress,
  groupHunterBatchAiProgress,
  setGroupHunterPreviewItem,
  groupHunterPreviewItem,
  groupHunterGroupName,
  groupHunterCustomName,
  setGroupHunterCustomName,
  groupHunterSelectedIds,
  setGroupHunterSelectedIds,
  favoriteGroupSearch,
  setFavoriteGroupSearch,
  setFavoriteGroupsExpanded,
  favoriteGroupsExpanded,
  setFavoriteGroupCategoryFilter,
  favoriteGroupCategoryFilter,
  favoriteGroups,
  handleAddFavoriteGroup,
  handleRemoveFavoriteGroup,
  handleRenameFavoriteGroup,
  handleHuntFacebookGroup,
  handleGeminiCurateGroupPosts,
  handleApplyGroupHunterHook,
  handleCleanSpamFromSelectedPosts,
  handleExecuteGroupHunterBatchAi,
  filteredGroupHunterPosts,
  handleImportGroupHunterPosts,
  handleImportAndSwipeGroupHunterPosts,
  allFavoriteGroups,
  filteredFavoriteGroups,
  visibleFavoriteGroups,
  groupScanViaId,
  scrapeAccountOptions,
  setGroupHunterScrapeAccountId,
}: GroupHunterDrawerProps) {
  const { message } = App.useApp();
  // Chỉ đếm bài đang chọn VÀ đang hiển thị — đây cũng là số bài thực sự được import/duyệt
  const visibleSelectedCount = filteredGroupHunterPosts.reduce((n, it) => n + (groupHunterSelectedIds.has(it.id) ? 1 : 0), 0);
  const hiddenByFilterCount = groupHunterResults.length - filteredGroupHunterPosts.length;
  const allSelected = filteredGroupHunterPosts.length > 0 && visibleSelectedCount === filteredGroupHunterPosts.length;
  const hasPhim = allFavoriteGroups.some((g) => g.category === 'PHIM');
  const importedCount = groupHunterResults.filter((it) => it.isAlreadyImported).length;
  const countBy = (test: (it: (typeof groupHunterResults)[number]) => boolean) => groupHunterResults.filter(test).length;
  const cleanName = (name: string) => name.replace(/^\[🎬 Phim\]\s*/, '');
  const toggle = (id: string) => setGroupHunterSelectedIds((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const canSave = !!groupHunterTarget.trim() && !favoriteGroups.some((g) => g.url === groupHunterTarget.trim());
  return (
    <Drawer
      rootClassName="gh-drawer"
      title="Quét bài từ Group / Fanpage"
      placement="right"
      size="large"
      open={groupHunterDrawerVisible}
      onClose={() => setGroupHunterDrawerVisible(false)}
      styles={{ wrapper: { width: '100vw', maxWidth: '100vw' } }}
      footer={groupHunterResults.length > 0 ? (
        <div className="gh-footer">
          <span className="gh-count">Đã chọn <b>{visibleSelectedCount}</b> / {filteredGroupHunterPosts.length} bài</span>
          <Button disabled={visibleSelectedCount === 0} onClick={handleImportAndSwipeGroupHunterPosts}>Duyệt từng bài</Button>
          <Button type="primary" disabled={visibleSelectedCount === 0} onClick={handleImportGroupHunterPosts}>
            {visibleSelectedCount > 0 ? `Đưa ${visibleSelectedCount} bài vào lịch đăng` : 'Đưa vào lịch đăng'}
          </Button>
        </div>
      ) : null}
    >
      <div className="gh">
        <section className="gh-form">
          <div className="gh-main-row">
            <Input
              size="large"
              className="gh-url"
              placeholder="Dán link Group, link Fanpage hoặc ID nhóm"
              value={groupHunterTarget}
              onChange={(e) => setGroupHunterTarget(e.target.value)}
              onPressEnter={handleHuntFacebookGroup}
              allowClear
            />
            <Button type="primary" size="large" loading={groupHunterLoading} onClick={handleHuntFacebookGroup} className="gh-scan">
              {groupHunterLoading ? 'Đang quét' : 'Quét bài'}
            </Button>
          </div>
          <div className="gh-options">
            <label className="gh-field">
              <span>Số bài</span>
              <InputNumber min={1} max={groupHunterDateRange ? 200 : 60} value={groupHunterLimit} onChange={(val) => setGroupHunterLimit(Number(val) || 20)} />
            </label>
            <div className="gh-field">
              <span>Ngày đăng</span>
              <DatePicker.RangePicker
                value={groupHunterDateRange}
                onChange={(vals) => setGroupHunterDateRange(vals && vals[0] && vals[1] ? [vals[0], vals[1]] : null)}
                format="DD/MM/YYYY"
                allowClear
                disabledDate={(d) => d.isAfter(dayjs(), 'day')}
                placeholder={['Mới nhất', 'Hôm nay']}
                presets={[
                  { label: 'Hôm nay', value: [dayjs().startOf('day'), dayjs().startOf('day')] },
                  { label: 'Hôm qua', value: [dayjs().subtract(1, 'day').startOf('day'), dayjs().subtract(1, 'day').startOf('day')] },
                  { label: '3 ngày gần đây', value: [dayjs().subtract(2, 'day').startOf('day'), dayjs().startOf('day')] },
                  { label: '7 ngày gần đây', value: [dayjs().subtract(6, 'day').startOf('day'), dayjs().startOf('day')] },
                ]}
              />
            </div>
            <div className="gh-field gh-field-via">
              <span>Via quét</span>
              <Select
                value={scrapeAccountOptions.some((o) => o.id === groupScanViaId) ? groupScanViaId : 0}
                popupMatchSelectWidth={false}
                onChange={(val) => setGroupHunterScrapeAccountId(val ? Number(val) : null)}
                options={[
                  { value: 0, label: 'Tự chọn Via đã vào nhóm' },
                  ...scrapeAccountOptions.filter((o) => o.isPersonalVia).map((o) => ({
                    value: o.id,
                    disabled: o.tokenStatus === 'EXPIRED',
                    label: o.tokenStatus === 'EXPIRED' ? `${o.name} (hết cookie)` : o.name,
                  })),
                ]}
              />
            </div>
            {canSave && (
              <div className="gh-field gh-field-save">
                <span>Lưu nhóm để quét lại</span>
                <div className="gh-save">
                  <Input placeholder="Tên dễ nhớ" value={groupHunterCustomName} onChange={(e) => setGroupHunterCustomName(e.target.value)} onPressEnter={() => handleAddFavoriteGroup()} />
                  <Button onClick={() => handleAddFavoriteGroup()}>Lưu</Button>
                </div>
              </div>
            )}
          </div>
        </section>

        {allFavoriteGroups.length > 0 && (
          <section className="gh-saved">
            <div className="gh-saved-head">
              <h3>Nhóm đã lưu <small>{allFavoriteGroups.length}</small></h3>
              {hasPhim && (
                <Segmented
                  size="small"
                  value={favoriteGroupCategoryFilter}
                  onChange={(v) => setFavoriteGroupCategoryFilter(v as 'ALL' | 'PHIM' | 'GENERAL')}
                  options={[{ value: 'ALL', label: 'Tất cả' }, { value: 'PHIM', label: 'Phim' }, { value: 'GENERAL', label: 'Khác' }]}
                />
              )}
              {allFavoriteGroups.length > 6 && (
                <Input size="small" allowClear className="gh-saved-search" value={favoriteGroupSearch} onChange={(e) => setFavoriteGroupSearch(e.target.value)} placeholder="Tìm nhóm" prefix={<SearchOutlined />} />
              )}
            </div>
            <div className="gh-saved-list">
              {filteredFavoriteGroups.map((g) => {
                const target = groupHunterTarget.trim();
                const groupId = g.url.split('/groups/')[1]?.replace(/\/$/, '');
                const isSelected = !!target && (target === g.url.trim() || (!!groupId && target.includes(groupId)));
                const name = cleanName(g.name);
                return (
                  <div key={g.url} className={`gh-group${isSelected ? ' is-on' : ''}`}>
                    <button type="button" className="gh-group-pick" title={name} onClick={() => { setGroupHunterTarget(g.url); setGroupHunterCustomName(name); }}>
                      {name}
                    </button>
                    <Dropdown
                      trigger={['click']}
                      menu={{
                        items: [{ key: 'rename', label: 'Đổi tên' }, { key: 'open', label: 'Mở trên Facebook' }, { key: 'remove', label: 'Xoá khỏi danh sách', danger: true }],
                        onClick: ({ key }) => {
                          if (key === 'rename') handleRenameFavoriteGroup(g.url, g.name);
                          else if (key === 'open') window.open(g.url, '_blank', 'noreferrer');
                          else handleRemoveFavoriteGroup(g.url);
                        },
                      }}
                    >
                      <button type="button" className="gh-group-more" aria-label={`Tuỳ chọn cho ${name}`}><MoreOutlined /></button>
                    </Dropdown>
                  </div>
                );
              })}
              {filteredFavoriteGroups.length === 0 && <p className="gh-none">Không có nhóm nào khớp.</p>}
            </div>
          </section>
        )}

        {groupHunterLoading && (
          <div className="gh-state">
            <Spin />
            <h3>Đang lấy bài mới nhất</h3>
            <p>Cuộn nhóm và đọc giờ đăng từng bài, thường mất 30 giây đến 2 phút. Đóng cửa sổ này vẫn quét tiếp.</p>
          </div>
        )}

        {!groupHunterLoading && groupHunterResults.length === 0 && (
          <div className="gh-state">
            <h3>Chưa có kết quả</h3>
            <p>Dán link hoặc chọn một nhóm đã lưu, rồi bấm Quét bài.</p>
          </div>
        )}

        {!groupHunterLoading && groupHunterResults.length > 0 && (
          <section className="gh-results">
            <div className="gh-results-head">
              <h3>{filteredGroupHunterPosts.length} bài từ {groupHunterGroupName || 'nhóm'}</h3>
              {hiddenByFilterCount > 0 && <span className="gh-hidden">đang ẩn {hiddenByFilterCount} bài do bộ lọc</span>}
              <Button size="small" onClick={() => setGroupHunterSelectedIds(allSelected ? new Set() : new Set(filteredGroupHunterPosts.map((it) => it.id)))}>
                {allSelected ? 'Bỏ chọn hết' : 'Chọn tất cả'}
              </Button>
            </div>
            <div className="gh-tools">
              <Select
                size="small"
                value={groupHunterMediaFilter}
                onChange={(val) => setGroupHunterMediaFilter(val)}
                popupMatchSelectWidth={false}
                options={[
                  { value: 'ALL', label: `Mọi loại bài (${groupHunterResults.length})` },
                  { value: 'MEDIA_ONLY', label: `Có ảnh hoặc video (${countBy((it) => it.mediaCount > 0)})` },
                  { value: 'IMAGE_ONLY', label: `Chỉ ảnh (${countBy((it) => it.mediaType === 'IMAGE')})` },
                  { value: 'VIDEO_ONLY', label: `Chỉ video (${countBy((it) => it.mediaType === 'VIDEO')})` },
                ]}
              />
              <Checkbox checked={groupHunterSkipImported} onChange={(e) => setGroupHunterSkipImported(e.target.checked)}>Ẩn bài đã có trong lịch ({importedCount})</Checkbox>
              {groupHunterResults.some((it) => it.aiCurated) && (
                <Checkbox checked={groupHunterAiOnlyQuality} onChange={(e) => setGroupHunterAiOnlyQuality(e.target.checked)}>Chỉ bài từ 70 điểm</Checkbox>
              )}
              <Checkbox checked={groupHunterAutoSchedule} onChange={(e) => setGroupHunterAutoSchedule(e.target.checked)}>Tự xếp giờ đăng</Checkbox>
              <span className="gh-tools-gap" />
              <Button size="small" loading={groupHunterAiCurating} onClick={handleGeminiCurateGroupPosts}>AI chấm điểm</Button>
              <Button size="small" disabled={groupHunterSelectedIds.size === 0} onClick={handleCleanSpamFromSelectedPosts} title="Xoá số điện thoại, Zalo, link quảng cáo, số tài khoản và hashtag thừa">Xoá SĐT, link</Button>
              <Button
                size="small"
                disabled={groupHunterSelectedIds.size === 0}
                onClick={() => {
                  setGroupHunterBatchAiProgress({ current: 0, total: groupHunterSelectedIds.size });
                  setGroupHunterBatchAiOpen(true);
                }}
              >
                AI viết lại
              </Button>
            </div>

            <div className="gh-grid">
              {filteredGroupHunterPosts.map((item) => {
                const isChecked = groupHunterSelectedIds.has(item.id);
                const time = item.postedAt && !item.dateUnknown ? dayjs(item.postedAt).format('HH:mm DD/MM') : item.dateUnknown ? 'Không rõ ngày' : item.postedTime;
                const kind = item.mediaType === 'VIDEO' ? (item.postKind === 'REEL' ? 'Reel' : 'Video') : item.mediaType === 'IMAGE' ? `${item.mediaCount} ảnh` : 'Chỉ chữ';
                return (
                  <article key={item.id} className={`gh-post${isChecked ? ' is-on' : ''}`} onClick={() => toggle(item.id)}>
                    <div className="gh-thumb">
                      {item.previewCover ? <img src={item.previewCover} alt="" loading="lazy" /> : item.mediaType === 'VIDEO' ? <PlayCircleOutlined /> : <FileTextOutlined />}
                      <Checkbox checked={isChecked} onClick={(e) => e.stopPropagation()} onChange={() => toggle(item.id)} aria-label="Chọn bài" />
                    </div>
                    <div className="gh-post-body">
                      <div className="gh-post-author">{item.author || 'Thành viên nhóm'}</div>
                      <div className="gh-post-meta">{[time, kind].filter(Boolean).join(' · ')}</div>
                      <p>{item.caption || 'Bài không có chữ'}</p>
                      {(item.isAlreadyImported || item.isSpam || item.aiScore !== undefined) && (
                        <div className="gh-post-flags">
                          {item.isAlreadyImported && <span className="is-warn">Đã có trong lịch</span>}
                          {item.isSpam && <span className="is-err">AI: bài rác</span>}
                          {item.aiCurated && item.aiScore !== undefined && <span>{item.aiScore}/100 điểm</span>}
                        </div>
                      )}
                      {item.suggestedHook && !item.aiRewritten && (
                        <button type="button" className="gh-link gh-hook" title={item.suggestedHook} onClick={(e) => { e.stopPropagation(); handleApplyGroupHunterHook(item); }}>Chèn câu mở đầu: {item.suggestedHook}</button>
                      )}
                      <div className="gh-post-actions">
                        <button type="button" className="gh-link" onClick={(e) => { e.stopPropagation(); setGroupHunterPreviewItem(item); }}>Xem, sửa</button>
                        <a className="gh-link" href={item.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Bài gốc</a>
                        {((item.originalCaption && item.originalCaption !== item.caption) || item.aiRewritten) && <span>Đã sửa</span>}
                      </div>
                    </div>
                  </article>
                );
              })}
              {filteredGroupHunterPosts.length === 0 && <p className="gh-none">Mọi bài quét được đều bị bộ lọc ẩn. Thử chọn “Mọi loại bài”.</p>}
            </div>
          </section>
        )}
      </div>

      <Modal
        title="Viết lại nội dung bằng AI"
        open={groupHunterBatchAiOpen}
        onCancel={() => !groupHunterBatchAiLoading && setGroupHunterBatchAiOpen(false)}
        width={520}
        okText={`Viết lại ${groupHunterBatchAiProgress.total || groupHunterSelectedIds.size} bài`}
        cancelText="Huỷ"
        cancelButtonProps={{ disabled: groupHunterBatchAiLoading }}
        confirmLoading={groupHunterBatchAiLoading}
        onOk={handleExecuteGroupHunterBatchAi}
      >
        <div className="gh-modes" role="radiogroup">
          {REWRITE_MODES.map((m) => (
            <button key={m.value} type="button" role="radio" aria-checked={groupHunterBatchAiMode === m.value} disabled={groupHunterBatchAiLoading} className={groupHunterBatchAiMode === m.value ? 'is-on' : ''} onClick={() => setGroupHunterBatchAiMode(m.value)}>
              <b>{m.label}</b>
              <span>{m.hint}</span>
            </button>
          ))}
        </div>
        {groupHunterBatchAiLoading && (
          <div className="gh-progress">
            <span>Đang viết lại bài {groupHunterBatchAiProgress.current} / {groupHunterBatchAiProgress.total}</span>
            <Progress percent={Math.round((groupHunterBatchAiProgress.current / (groupHunterBatchAiProgress.total || 1)) * 100)} showInfo={false} />
          </div>
        )}
      </Modal>

      {/* Modal Xem & Chỉnh Sửa Trực Tiếp Bài Viết */}
      <Modal
        title="Xem và sửa bài"
        open={Boolean(groupHunterPreviewItem)}
        onCancel={() => setGroupHunterPreviewItem(null)}
        width={700}
        footer={[
          <Button key="close" onClick={() => setGroupHunterPreviewItem(null)}>
            Đóng
          </Button>,
          <Button
            key="cleanSpam"
            onClick={() => {
              if (!groupHunterPreviewItem) return;
              let text = groupHunterPreviewItem.caption || '';
              text = text.replace(/https?:\/\/[^\s]+/gi, '');
              text = text.replace(/(?:zalo|sđt|sdt|hotline|liên hệ|call|lh|tel)[\s:.-]*[0-9]{8,12}/gi, '');
              text = text.replace(/\b0[235789][0-9]{8}\b/g, '');
              text = text.replace(/(?:stk|số tài khoản|ngân hàng|mbbank|vietcombank|techcombank)[\s:.-]*[0-9]{6,16}/gi, '');
              text = text.replace(/(?:vào group|link nhóm|nhóm thảo luận|tele(?:gram)?|theo dõi fanpage)[:\s]+[^\n]+/gi, '');
              text = text.replace(/\n{3,}/g, '\n\n').trim();
              setGroupHunterPreviewItem({ ...groupHunterPreviewItem, caption: text });
              setGroupHunterResults((prev) =>
                prev.map((it) => (it.id === groupHunterPreviewItem.id ? { ...it, caption: text } : it))
              );
              message.success('Đã làm sạch SĐT, link và STK của bài này!');
            }}
          >
            Xoá SĐT, link
          </Button>,
          groupHunterPreviewItem?.suggestedHook && (
            <Button
              key="applyHook"
              onClick={() => {
                if (!groupHunterPreviewItem?.suggestedHook) return;
                const newCaption = `${groupHunterPreviewItem.suggestedHook}\n\n${groupHunterPreviewItem.caption}`;
                setGroupHunterPreviewItem({ ...groupHunterPreviewItem, caption: newCaption, aiRewritten: true });
                setGroupHunterResults((prev) =>
                  prev.map((it) => (it.id === groupHunterPreviewItem.id ? { ...it, caption: newCaption, aiRewritten: true } : it))
                );
                message.success('Đã chèn Hook mở đầu!');
              }}
            >
              Chèn câu mở đầu
            </Button>
          ),
          <Button
            key="save"
            type="primary"
            onClick={() => {
              message.success('Đã lưu cập nhật cho bài viết!');
              setGroupHunterPreviewItem(null);
            }}
          >
            Lưu thay đổi
          </Button>,
        ]}
      >
        {groupHunterPreviewItem && (
          <div className="py-2 space-y-4">
            {/* Ảnh / Video Media Preview */}
            {groupHunterPreviewItem.images && groupHunterPreviewItem.images.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-slate-950 p-2 rounded-xl border border-slate-800 max-h-60 overflow-y-auto">
                {groupHunterPreviewItem.images.map((img: string, i: number) => (
                  <div key={i} className="rounded-lg overflow-hidden bg-slate-900 border border-slate-800 h-28">
                    <img src={img} alt={`media-${i}`} className="w-full h-full object-cover" />
                  </div>
                ))}
              </div>
            ) : groupHunterPreviewItem.previewCover ? (
              <div className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800 max-h-64 flex items-center justify-center">
                <img src={groupHunterPreviewItem.previewCover} alt="cover" className="max-h-64 object-contain" />
              </div>
            ) : null}

            <div className="gh-preview-meta">
              <span>{groupHunterPreviewItem.author || 'Thành viên nhóm'}{groupHunterPreviewItem.postedTime ? ` · ${groupHunterPreviewItem.postedTime}` : ''}</span>
              {groupHunterPreviewItem.url && <a href={groupHunterPreviewItem.url} target="_blank" rel="noreferrer">Mở bài gốc</a>}
            </div>

            {/* Caption Textarea cho phép chỉnh sửa */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-bold text-slate-200">Nội dung</label>
                {groupHunterPreviewItem.caption && (
                  <span className="text-xs text-slate-300">{groupHunterPreviewItem.caption.length} ký tự</span>
                )}
              </div>
              <Input.TextArea
                rows={6}
                value={groupHunterPreviewItem.caption || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  setGroupHunterPreviewItem({ ...groupHunterPreviewItem, caption: val });
                  setGroupHunterResults((prev) =>
                    prev.map((it) => (it.id === groupHunterPreviewItem.id ? { ...it, caption: val } : it))
                  );
                }}
                className="bg-slate-950 border-slate-800 text-slate-200 rounded-xl"
                placeholder="Nhập nội dung bài viết..."
              />
            </div>
          </div>
        )}
      </Modal>
    </Drawer>
  );
}

// Đang đóng thì bỏ qua các lần render lại theo trang cha (gõ phím, poll...); đang mở thì render như cũ
export default memo(GroupHunterDrawer, (prev, next) => !prev.groupHunterDrawerVisible && !next.groupHunterDrawerVisible);
