import React, { useMemo, useState, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Form,
  Select,
  Tag,
  Tooltip,
  Alert,
  Popconfirm,
  Input,
  InputNumber,
  Modal,
  Switch,
  App,
  TimePicker,
  Segmented,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import AccountPicker, { type AccountQuota } from './AccountPicker';
import {
  AppstoreOutlined,
  SendOutlined,
  ClockCircleOutlined,
  CheckCircleOutlined,
  SettingOutlined,
  PlusOutlined,
  DeleteOutlined,
  ThunderboltOutlined,
  WarningOutlined,
  ReloadOutlined,
  SyncOutlined,
  EditOutlined,
  KeyOutlined,
  CloseOutlined,
  ThunderboltFilled,
  SafetyCertificateOutlined,
  SaveOutlined,
  DeploymentUnitOutlined,
  BarChartOutlined,
  AimOutlined,
} from '@ant-design/icons';
import type { FormInstance } from 'antd';
import type { SocialAccount, PostMode } from './types';
import { stripAccentsLower, interleaveAccountsAcrossVias } from './shared';
import api from '../../config/axios';

interface GroupClusterPreset {
  id: string;
  name: string;
  groupIds: string[];
  staggerMinutes: number;
}

const GROUP_CLUSTERS_STORAGE_KEY = 'autopost_group_clusters';

const DEFAULT_GROUP_CLUSTERS: GroupClusterPreset[] = [
  {
    id: 'econ-3',
    name: '📊 3 Nhóm Kinh Tế',
    groupIds: ['442952455895343', '414495725353336', '391775555405184'],
    staggerMinutes: 5,
  },
  {
    id: 'cat-island',
    name: '🐱 Đảo Mèo',
    groupIds: ['263510030791508'],
    staggerMinutes: 20,
  },
];

const filterOptionByLabel = (input: string, option: any): boolean => {
  const label = String(option?.filterLabel || option?.label || '').toLowerCase();
  const query = input.toLowerCase();
  if (label.includes(query)) return true;
  return stripAccentsLower(label).includes(stripAccentsLower(query));
};

interface ComposeTargetSectionProps {
  form: FormInstance<any>;
  postMode: PostMode;
  groupStaggerInterval: number;
  setGroupStaggerInterval: React.Dispatch<React.SetStateAction<number>>;
  groupTimingMode: 'SPREAD_DAY' | 'STAGGER';
  setGroupTimingMode: React.Dispatch<React.SetStateAction<'SPREAD_DAY' | 'STAGGER'>>;
  groupSpreadStart: Dayjs;
  setGroupSpreadStart: React.Dispatch<React.SetStateAction<Dayjs>>;
  groupSpreadEnd: Dayjs;
  setGroupSpreadEnd: React.Dispatch<React.SetStateAction<Dayjs>>;
  validLinkCount: number;
  setQuickCookieModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setQuickCookieTargetId: React.Dispatch<React.SetStateAction<number>>;
  playwrightAccounts: SocialAccount[];
  personalAccountTargets: SocialAccount[];
  accountTargetValue: (account: SocialAccount) => string;
  pageCountByCUser: Map<string, number>;
  viaNameOf: (account: SocialAccount) => string;
  coAdminViasByPageName: Map<string, string[]>;
  groupAccountsWithId: SocialAccount[];
  selectedTargetAccount: SocialAccount;
  isCurrentTargetExpired: boolean;
  hasMultipleGroupsSelected: boolean;
  setIsMultiDistributeActive: React.Dispatch<React.SetStateAction<boolean>>;
  setMultiSelectedTargets: React.Dispatch<React.SetStateAction<string[]>>;
  setDistributionStrategy: React.Dispatch<React.SetStateAction<"ROUND_ROBIN" | "DAILY_QUOTA" | "STAGGERED" | "ALL_PAGES">>;
  distributionStrategy: "ROUND_ROBIN" | "DAILY_QUOTA" | "STAGGERED" | "ALL_PAGES";
  staggerIntervalMinutes: number;
  setStaggerIntervalMinutes: React.Dispatch<React.SetStateAction<number>>;
  isAnonymous: boolean;
  setIsAnonymous: React.Dispatch<React.SetStateAction<boolean>>;
  setGroupDistributionMode: React.Dispatch<React.SetStateAction<"PAGE_PER_GROUP" | "ROUND_ROBIN_POSTS" | "CROSS_ALL">>;
  groupDistributionMode: "PAGE_PER_GROUP" | "ROUND_ROBIN_POSTS" | "CROSS_ALL";
  activeSelectedGroupIds: string[];
  activeSelectedFanpageIds: string[];
  validPersonalVias: SocialAccount[];
  twoMainVias: SocialAccount[];
  twoMainViasDisplayNames: string;
  isTwoViaActive: boolean;
  handleQuickSelectTwoVias: () => void;
  handleQuickSelectAllVias: () => void;
  handleQuickSelectAllPages: () => void;
  selectedCoAdminPageNames: string[];
  isAllCoAdminsSelected: boolean;
  handleAutoSelectBothViasForSelectedPages: () => void;
  handleResetToSingleTarget: () => void;
  savedPresets: { id: string; name: string; postMode: "GROUP_ONLY" | "FANPAGE_ONLY" | "FANPAGE_AND_GROUP"; groupDistributionMode: "PAGE_PER_GROUP" | "ROUND_ROBIN_POSTS" | "CROSS_ALL"; selectedFanpageIds: string[]; selectedGroupIds: string[]; isAnonymous?: boolean; }[];
  selectedPresetId: string;
  setSelectedPresetId: React.Dispatch<React.SetStateAction<string>>;
  setSavePresetModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setNewPresetName: React.Dispatch<React.SetStateAction<string>>;
  setManagePresetsModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setEditingPreset: React.Dispatch<React.SetStateAction<{ id: string; name: string; }>>;
  setEditingPresetName: React.Dispatch<React.SetStateAction<string>>;
  applyPreset: (preset: { id: string; name: string; postMode: "GROUP_ONLY" | "FANPAGE_ONLY" | "FANPAGE_AND_GROUP"; groupDistributionMode: "PAGE_PER_GROUP" | "ROUND_ROBIN_POSTS" | "CROSS_ALL"; selectedFanpageIds: string[]; selectedGroupIds: string[]; isAnonymous?: boolean; }) => void;
  handleUpdatePresetWithCurrent: (presetId: string) => void;
  handleDeletePreset: (presetId: string, e?: React.MouseEvent<Element, MouseEvent>) => void;
  handleAutoSpreadPagesForGroups: () => void;
  unifiedAccountOptions: any[];
  accountQuotaByValue?: Map<string, AccountQuota>;
  unifiedGroupOptions: { value: string; filterLabel: string; label: React.JSX.Element; }[];
  calculatedTotalQueueCount: number;
  setGroupCheckModalVisible: React.Dispatch<React.SetStateAction<boolean>>;
}

// Bước "Chọn nơi xuất bản" của form soạn bài — tách từ PlaywrightPoster, state vẫn nằm ở trang cha
export default function ComposeTargetSection({
  form,
  postMode,
  groupStaggerInterval,
  setGroupStaggerInterval,
  groupTimingMode,
  setGroupTimingMode,
  groupSpreadStart,
  setGroupSpreadStart,
  groupSpreadEnd,
  setGroupSpreadEnd,
  validLinkCount,
  setQuickCookieModalOpen,
  setQuickCookieTargetId,
  playwrightAccounts,
  personalAccountTargets,
  accountTargetValue,
  pageCountByCUser,
  viaNameOf,
  coAdminViasByPageName,
  groupAccountsWithId,
  selectedTargetAccount,
  isCurrentTargetExpired,
  hasMultipleGroupsSelected,
  setIsMultiDistributeActive,
  setMultiSelectedTargets,
  setDistributionStrategy,
  distributionStrategy,
  staggerIntervalMinutes,
  setStaggerIntervalMinutes,
  isAnonymous,
  setIsAnonymous,
  setGroupDistributionMode,
  groupDistributionMode,
  activeSelectedGroupIds,
  activeSelectedFanpageIds,
  validPersonalVias,
  twoMainVias,
  twoMainViasDisplayNames,
  isTwoViaActive,
  handleQuickSelectTwoVias,
  handleQuickSelectAllVias,
  handleQuickSelectAllPages,
  selectedCoAdminPageNames,
  isAllCoAdminsSelected,
  handleAutoSelectBothViasForSelectedPages,
  handleResetToSingleTarget,
  savedPresets,
  selectedPresetId,
  setSelectedPresetId,
  setSavePresetModalOpen,
  setNewPresetName,
  setManagePresetsModalOpen,
  setEditingPreset,
  setEditingPresetName,
  applyPreset,
  handleUpdatePresetWithCurrent,
  handleDeletePreset,
  handleAutoSpreadPagesForGroups,
  unifiedAccountOptions,
  accountQuotaByValue,
  unifiedGroupOptions,
  calculatedTotalQueueCount,
  setGroupCheckModalVisible,
}: ComposeTargetSectionProps) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();

  const [groupClusters, setGroupClusters] = useState<GroupClusterPreset[]>(() => {
    try {
      const raw = localStorage.getItem(GROUP_CLUSTERS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return DEFAULT_GROUP_CLUSTERS;
  });
  const [clusterModalOpen, setClusterModalOpen] = useState(false);
  // Danh sách tài khoản đã chọn: mặc định thu gọn (6 thẻ + "+N"), bấm để xem hết
  const [clusterNameInput, setClusterNameInput] = useState('');
  const [clusterStaggerInput, setClusterStaggerInput] = useState<number>(20);

  const persistGroupClusters = (next: GroupClusterPreset[]) => {
    try {
      localStorage.setItem(GROUP_CLUSTERS_STORAGE_KEY, JSON.stringify(next));
    } catch {}
    api.post(`/settings/${GROUP_CLUSTERS_STORAGE_KEY}`, { value: JSON.stringify(next) }).catch(() => {});
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await api.get(`/settings/${GROUP_CLUSTERS_STORAGE_KEY}`);
        if (!active) return;
        const rawVal = res.data?.value;
        if (rawVal && typeof rawVal === 'string' && rawVal.trim()) {
          const parsed = JSON.parse(rawVal);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setGroupClusters(parsed);
            try { localStorage.setItem(GROUP_CLUSTERS_STORAGE_KEY, JSON.stringify(parsed)); } catch {}
            return;
          }
        }
        api.post(`/settings/${GROUP_CLUSTERS_STORAGE_KEY}`, { value: JSON.stringify(groupClusters) }).catch(() => {});
      } catch {}
    })();
    return () => { active = false; };
  }, []);

  const handleSaveGroupCluster = () => {
    const cleanName = clusterNameInput.trim();
    if (!cleanName) {
      message.warning('Vui lòng nhập tên cụm nhóm!');
      return;
    }
    if (activeSelectedGroupIds.length === 0) {
      message.warning('Chưa có nhóm nào được chọn!');
      return;
    }
    const nextCluster: GroupClusterPreset = {
      id: `cluster_${Date.now()}`,
      name: cleanName,
      groupIds: [...activeSelectedGroupIds],
      staggerMinutes: Math.max(1, clusterStaggerInput || 20),
    };
    setGroupClusters((prev) => {
      const next = [...prev, nextCluster];
      persistGroupClusters(next);
      return next;
    });
    setClusterModalOpen(false);
    setClusterNameInput('');
    message.success(`⭐ Đã lưu cụm "${cleanName}" (${activeSelectedGroupIds.length} nhóm, ${nextCluster.staggerMinutes}p/bài)!`);
  };

  const handleDeleteGroupCluster = (clusterId: string) => {
    setGroupClusters((prev) => {
      const next = prev.filter((c) => c.id !== clusterId);
      persistGroupClusters(next);
      return next;
    });
    message.success('Đã xóa cụm nhóm!');
  };

  const accountByTargetValue = useMemo(() => {
    const map = new Map<string, SocialAccount>();
    playwrightAccounts.forEach((a) => map.set(accountTargetValue(a), a));
    personalAccountTargets.forEach((a) => map.set(accountTargetValue(a), a));
    return map;
  }, [playwrightAccounts, personalAccountTargets, accountTargetValue]);

  const selectedViaBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    activeSelectedFanpageIds.forEach((val) => {
      const acc = accountByTargetValue.get(val);
      if (!acc) return;
      const rawViaName = viaNameOf(acc) || acc.pageName || acc.platformAccountId;
      const cleanViaName = rawViaName.replace(/^👤\s*Nick Cá Nhân\s*\((.*)\)$/, '$1').trim();
      counts.set(cleanViaName, (counts.get(cleanViaName) || 0) + 1);
    });
    return Array.from(counts.entries()).map(([viaName, count]) => ({ viaName, count }));
  }, [activeSelectedFanpageIds, accountByTargetValue, viaNameOf]);

  const canBalancePagesAcrossVias = validPersonalVias.length >= 2 && playwrightAccounts.length >= 2;
  const isSingleViaConcentrated =
    canBalancePagesAcrossVias &&
    selectedViaBreakdown.length === 1 &&
    (activeSelectedFanpageIds.length >= 2 || activeSelectedGroupIds.length >= 2);

  const handleBalancePagesAcrossVias = () => {
    const targetCount = Math.max(activeSelectedFanpageIds.length, activeSelectedGroupIds.length, 2);
    const balanced = interleaveAccountsAcrossVias(playwrightAccounts, targetCount);
    if (balanced.length === 0) {
      message.warning('Không tìm thấy Fanpage hợp lệ để cân bằng!');
      return;
    }
    const vals = balanced.map((a) => accountTargetValue(a));
    form.setFieldValue('targetFanpageId', vals);
    setMultiSelectedTargets(vals);
    setIsMultiDistributeActive(vals.length > 1);
    setDistributionStrategy('ROUND_ROBIN');
    if (activeSelectedGroupIds.length > 0) {
      setGroupDistributionMode('PAGE_PER_GROUP');
    }
    message.success(`⚖️ Đã chọn ${vals.length} Page chia đều qua các Via để chạy song song!`);
  };
  return (
    <section id="poster-step-2" className="poster-form-section">
      <div className="poster-section-heading">
        <span className="poster-step-number">2</span>
        <div>
          <h2>Chọn nơi xuất bản</h2>
        </div>
      </div>

      {/* Cảnh báo hết cookie hiện ở banner đầu trang (DashboardLayout) — không lặp ở đây */}

      {/* THANH COMBO THƯỜNG DÙNG (SPEED PRESETS BAR) */}
      <div className="poster-preset-bar">
        {/* Khối chọn cấu hình */}
        <div className="flex items-center gap-2.5 flex-wrap flex-1 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-blue-500/10 text-blue-400 border border-blue-500/20 flex items-center justify-center shrink-0">
            <AppstoreOutlined className="text-xs" />
          </div>
          <span className="text-xs font-semibold text-slate-300 shrink-0">Cấu hình lưu sẵn:</span>
          <Select
            value={selectedPresetId}
            placeholder={savedPresets.length === 0 ? "Chưa có cấu hình nào được lưu" : "Chọn cấu hình để áp dụng nhanh..."}
            className="poster-preset-select"
            size="middle"
            allowClear
            popupMatchSelectWidth={false}
            styles={{ popup: { root: { minWidth: 380, maxWidth: '92vw' } } }}
            disabled={savedPresets.length === 0}
            onChange={(val) => {
              setSelectedPresetId(val || null);
              const matched = savedPresets.find((p) => p.id === val);
              if (matched) applyPreset(matched);
            }}
            optionRender={(option) => {
              const p = savedPresets.find((item) => item.id === option.value);
              if (!p) return option.label;
              return (
                <div className="flex items-center justify-between gap-2.5 py-1 group">
                  <div className="min-w-0 flex-1 flex items-center gap-2">
                    <span className="truncate text-[13px] font-semibold text-slate-100">
                      {p.name}
                    </span>
                    <span className="shrink-0 text-[11px] px-1.5 py-0.5 rounded-md bg-slate-800/90 text-slate-300 border border-slate-700/70">
                      {p.selectedGroupIds.length > 0 ? `${p.selectedGroupIds.length} nhóm` : 'Tự chọn'} • {p.selectedFanpageIds.length} page
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <Tooltip title="Đổi tên cấu hình">
                      <Button
                        size="small"
                        type="text"
                        icon={<EditOutlined className="text-xs text-sky-400" />}
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingPreset({ id: p.id, name: p.name });
                          setEditingPresetName(p.name);
                        }}
                        className="!p-1 h-7 w-7 text-slate-300 hover:text-white hover:bg-slate-700"
                      />
                    </Tooltip>
                    <Tooltip title="Xóa cấu hình">
                      <Popconfirm
                        title="Xóa cấu hình này?"
                        onConfirm={(e) => {
                          e?.stopPropagation();
                          handleDeletePreset(p.id);
                        }}
                        okText="Xóa"
                        cancelText="Hủy"
                        okButtonProps={{ danger: true, size: 'small' }}
                        cancelButtonProps={{ size: 'small' }}
                      >
                        <Button
                          size="small"
                          type="text"
                          icon={<DeleteOutlined className="text-xs text-rose-400" />}
                          onClick={(e) => e.stopPropagation()}
                          className="!p-1 h-7 w-7 text-slate-300 hover:text-rose-300 hover:bg-rose-950/40"
                        />
                      </Popconfirm>
                    </Tooltip>
                  </div>
                </div>
              );
            }}
            options={savedPresets.map((p) => ({
              value: p.id,
              label: `${p.name} (${p.selectedGroupIds.length > 0 ? `${p.selectedGroupIds.length} nhóm` : 'Tự chọn nhóm'} • ${p.selectedFanpageIds.length} page)`,
            }))}
          />

          {/* Khi đang chọn một preset, hiển thị nút Cập nhật nhanh với thiết lập hiện tại */}
          {selectedPresetId && (
            <Tooltip title="Lưu các Nhóm và Page đang tick chọn hiện tại vào cấu hình này">
              <Button
                size="middle"
                icon={<SaveOutlined className="text-emerald-400 text-xs" />}
                onClick={() => handleUpdatePresetWithCurrent(selectedPresetId)}
                className="text-xs font-semibold rounded-lg bg-emerald-950/40 border-emerald-600/50 text-emerald-300 hover:text-white hover:bg-emerald-800/60 shrink-0"
              >
                Cập nhật
              </Button>
            </Tooltip>
          )}
        </div>

        {/* Khối các nút hành động */}
        <div className="flex items-center gap-2 flex-wrap">
          {activeSelectedGroupIds.length > 0 && (
            <Button
              size="middle"
              icon={<SendOutlined className="text-sky-400 text-xs" />}
              onClick={handleAutoSpreadPagesForGroups}
              className="text-xs font-medium rounded-lg bg-slate-800 border-slate-700 text-slate-300 hover:text-white shrink-0"
              title="Tự động bốc số Page bằng đúng số lượng nhóm đã chọn"
            >
              Rải Page đều Nhóm
            </Button>
          )}
          <Tooltip title="Xem, sửa tên, cập nhật hoặc xóa các cấu hình đã lưu">
            <Button
              size="middle"
              icon={<SettingOutlined className="text-slate-300 text-xs" />}
              onClick={() => setManagePresetsModalOpen(true)}
              className="text-xs font-medium rounded-lg bg-slate-800 border-slate-700 text-slate-300 hover:text-white shrink-0"
            >
              Quản lý cấu hình
            </Button>
          </Tooltip>
          <Button
            size="middle"
            icon={<PlusOutlined />}
            onClick={() => {
              if (activeSelectedGroupIds.length === 0 && activeSelectedFanpageIds.length === 0) {
                message.warning('Vui lòng chọn ít nhất 1 nhóm hoặc 1 Page trước khi lưu!');
                return;
              }
              setNewPresetName(`Combo ${activeSelectedGroupIds.length} Nhóm • ${activeSelectedFanpageIds.length} Page`);
              setSavePresetModalOpen(true);
            }}
            className="shrink-0"
          >
            Lưu cấu hình
          </Button>
        </div>
      </div>

      {/* BƯỚC 2: KHUNG ĐIỀU KHIỂN XUẤT BẢN */}
      <div className="space-y-4">
        {/* Lưới 2 cột trực quan: Cột trái chọn Nhóm, Cột phải chọn Người đăng */}
        <div className={postMode !== 'FANPAGE_ONLY' ? 'grid grid-cols-1 xl:grid-cols-2 gap-4 items-start' : 'space-y-4'}>
          {/* NẾU LÀ GROUP_ONLY HOẶC FANPAGE_AND_GROUP: HIỂN THỊ KHUNG CHỌN NHÓM ĐẦU TIÊN ĐỂ LUỒNG TỰ NHIÊN HƠN */}
          {(postMode === 'GROUP_ONLY' || postMode === 'FANPAGE_AND_GROUP') && (
            <div className="poster-tcard">
              <div className="poster-tcard-body">
                <div className="poster-tcard-head">
                  <div className="poster-tcard-title">
                    <span>Nhóm nhận bài</span>
                    <em className={activeSelectedGroupIds.length > 0 ? 'is-on' : ''}>
                      {activeSelectedGroupIds.length}/{groupAccountsWithId.length}
                    </em>
                  </div>

                  <div className="poster-tcard-actions">
                    <Button
                      size="small"
                      type="text"
                      icon={<ReloadOutlined />}
                      onClick={() => {
                        queryClient.invalidateQueries({ queryKey: ['socialAccounts'] });
                        message.success('Đã tải lại danh sách nhóm mới nhất!');
                      }}
                      className="poster-tcard-iconbtn"
                      title="Làm mới danh sách nhóm"
                      aria-label="Làm mới danh sách nhóm"
                    />
                    <Button
                      size="small"
                      icon={<SafetyCertificateOutlined />}
                      onClick={() => setGroupCheckModalVisible(true)}
                      className="shrink-0"
                      title="Kiểm tra tư cách thành viên & tự cho nhiều Page vào Group"
                      aria-label="Kiểm tra và tự vào nhóm"
                    >
                      <span className="hidden sm:inline">Kiểm tra & vào nhóm</span>
                    </Button>
                  </div>
                </div>

                <div className="poster-clusters">
                  <span className="poster-quickpick-label">Cụm nhóm</span>
                  {groupClusters.map((preset) => {
                    const isPresetActive =
                      activeSelectedGroupIds.length === preset.groupIds.length &&
                      preset.groupIds.every((id) => activeSelectedGroupIds.includes(id));
                    return (
                      <div
                        key={preset.id}
                        className={`poster-cluster${isPresetActive ? ' is-active' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            const fieldName = postMode === 'GROUP_ONLY' ? 'targetGroupId' : 'groupNames';
                            form.setFieldsValue({ [fieldName]: [...preset.groupIds] });
                            setGroupStaggerInterval(preset.staggerMinutes);
                            message.success(`Đã chọn ${preset.name} (${preset.staggerMinutes}p/bài)!`);
                          }}
                          className="poster-cluster-main"
                          title={`${preset.groupIds.length} nhóm — giãn cách ${preset.staggerMinutes} phút/bài`}
                        >
                          {preset.name.replace(/^[\p{Extended_Pictographic}️\s]+/u, '')} <em>{preset.staggerMinutes}p</em>
                        </button>
                        <Popconfirm
                          title={`Xóa cụm "${preset.name}"?`}
                          onConfirm={() => handleDeleteGroupCluster(preset.id)}
                          okText="Xóa"
                          cancelText="Hủy"
                          okButtonProps={{ danger: true, size: 'small' }}
                          cancelButtonProps={{ size: 'small' }}
                        >
                          <button
                            type="button"
                            onClick={(e) => e.stopPropagation()}
                            className="poster-cluster-x"
                            title="Xóa cụm nhóm"
                            aria-label={`Xóa cụm ${preset.name}`}
                          >
                            <CloseOutlined className="text-[10px]" />
                          </button>
                        </Popconfirm>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      if (activeSelectedGroupIds.length === 0) {
                        message.warning('Hãy chọn ít nhất 1 nhóm trước khi lưu cụm!');
                        return;
                      }
                      setClusterNameInput(`Cụm ${activeSelectedGroupIds.length} nhóm`);
                      setClusterStaggerInput(groupStaggerInterval || 20);
                      setClusterModalOpen(true);
                    }}
                    className="poster-quickpick-btn is-add"
                    title="Lưu danh sách nhóm đang chọn cùng giãn cách mặc định thành nút chọn nhanh"
                  >
                    <PlusOutlined className="text-[10px]" />
                    <span>Lưu cụm</span>
                  </button>
                </div>

                <Form.Item
                  name={postMode === 'GROUP_ONLY' ? 'targetGroupId' : 'groupNames'}
                  rules={[{ required: true, message: 'Vui lòng chọn ít nhất 1 nhóm nhận bài' }]}
                  className="!mb-0"
                >
                  <Select
                    mode="multiple"
                    size="large"
                    placeholder="Tìm nhóm theo tên hoặc ID"
                    showSearch
                    allowClear
                    optionFilterProp="filterLabel"
                    filterOption={filterOptionByLabel}
                    className="w-full"
                    options={unifiedGroupOptions}
                  />
                </Form.Item>

                {unifiedGroupOptions.length === 0 && (
                  <div className="mt-2.5 p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/30 flex items-center justify-between gap-3 text-xs text-emerald-200">
                    <span>Chưa có Nhóm Facebook nào trong danh sách. Hãy vào <b>Quản lý Nhóm</b> để khai báo các nhóm cần đăng.</span>
                    <Button size="small" type="primary" href="/groups" className="bg-emerald-600 hover:bg-emerald-500 rounded-lg text-xs font-semibold shrink-0">
                      Khai báo Nhóm ngay →
                    </Button>
                  </div>
                )}
              </div>

              {/* Đăng ẩn danh (chỉ với GROUP_ONLY) */}
              {postMode === 'GROUP_ONLY' && (
                <div className={`poster-anon-row${isAnonymous ? ' is-on' : ''}`}>
                  <div className="min-w-0">
                    <div className="poster-anon-title">Đăng ẩn danh vào nhóm</div>
                    <div className="poster-anon-sub">
                      {isAnonymous
                        ? `Đang ẩn tên ${selectedTargetAccount?.pageName ? selectedTargetAccount.pageName.replace(/^👤\s*Nick Cá Nhân\s*\((.*)\)$/, '$1') : 'nick cá nhân'} — bài hiện là "Thành viên ẩn danh"`
                        : 'Bài hiện là "Thành viên ẩn danh", không lộ tài khoản thật'}
                    </div>
                  </div>
                  <Switch checked={isAnonymous} onChange={(checked) => setIsAnonymous(checked)} />
                </div>
              )}
            </div>
          )}

        {/* KHUNG CHỌN TÀI KHOẢN ĐẠI DIỆN ĐĂNG BÀI */}
        <div className="poster-tcard poster-tcard-body">
          {/* Header: Tiêu đề & Trạng thái phân bổ đang kích hoạt + Nút reset */}
            <div className="poster-tcard-head">
              <div>
                <div>
                  <div className="poster-tcard-title">
                    <span>
                      {postMode === 'FANPAGE_ONLY'
                        ? 'Tài khoản đăng'
                        : postMode === 'FANPAGE_AND_GROUP'
                        ? 'Fanpage đăng bài'
                        : 'Tài khoản đăng'}
                    </span>
                    {activeSelectedFanpageIds.length > 0 && (
                      <em className="is-on">
                        {isTwoViaActive ? '2 Via' : activeSelectedFanpageIds.length}
                      </em>
                    )}
                  </div>
                </div>
              </div>

            </div>

          {postMode === 'GROUP_ONLY' && (
            <div className="poster-tcard-hint">Nhóm không cho Page đăng thì tự chuyển sang nick cá nhân.</div>
          )}

          {/* Chọn nhanh: một hàng chip cùng kiểu, chữ ngắn */}
          {(() => {
            const chip = (on: boolean) => `poster-quickpick-btn${on ? ' is-active' : ''}`;
            const hasCoAdminPages = playwrightAccounts.some((a) => {
              const norm = (a.pageName || a.platformAccountId).trim().toLowerCase();
              return (coAdminViasByPageName.get(norm) || []).length > 1 && a.tokenStatus !== 'EXPIRED';
            });
            const selectCoAdminPages = () => {
              const sharedVals = playwrightAccounts
                .filter((a) => {
                  const norm = (a.pageName || a.platformAccountId).trim().toLowerCase();
                  const coAdmins = coAdminViasByPageName.get(norm) || [];
                  return coAdmins.length > 1 && a.tokenStatus !== 'EXPIRED';
                })
                .map((a) => accountTargetValue(a));
              if (sharedVals.length === 0) {
                message.warning('Không tìm thấy Page đồng quản trị nào!');
                return;
              }
              form.setFieldValue('targetFanpageId', sharedVals);
              setIsMultiDistributeActive(true);
              setMultiSelectedTargets(sharedVals);
              setDistributionStrategy('ROUND_ROBIN');
              setGroupDistributionMode('PAGE_PER_GROUP');
              message.success('Đã bật chia bài cho các Page có nhiều Via đồng quản trị');
            };
            return (
              <div className="poster-quickpick">
                <span className="poster-quickpick-label">Chọn nhanh</span>
                <button
                  type="button"
                  onClick={handleResetToSingleTarget}
                  className={chip(activeSelectedFanpageIds.length === 1 && !isTwoViaActive)}
                  title="Đăng bằng 1 tài khoản"
                >
                  1 tài khoản
                </button>
                {playwrightAccounts.length > 0 && (
                  <button
                    type="button"
                    onClick={handleQuickSelectAllPages}
                    className={chip(false)}
                    title={`Chia đều bài cho ${playwrightAccounts.length} Fanpage`}
                  >
                    Tất cả Page ({playwrightAccounts.length})
                  </button>
                )}
                {validPersonalVias.length > 0 && (
                  <button
                    type="button"
                    onClick={handleQuickSelectAllVias}
                    className={chip(false)}
                    title={`Chia đều bài cho ${validPersonalVias.length} Nick Via`}
                  >
                    Tất cả Via ({validPersonalVias.length})
                  </button>
                )}
                {validPersonalVias.length >= 2 && (
                  <button
                    type="button"
                    onClick={handleQuickSelectTwoVias}
                    className={chip(isTwoViaActive)}
                    title="2 Nick Via chạy song song, chống spam"
                  >
                    2 Via song song
                  </button>
                )}
                {canBalancePagesAcrossVias && (
                  <button
                    type="button"
                    onClick={handleBalancePagesAcrossVias}
                    className={chip(selectedViaBreakdown.length >= 2 && activeSelectedFanpageIds.length >= 2 && !isTwoViaActive)}
                    title="Chọn Page chia đều luân phiên giữa các Via để không bị dồn hết vào 1 Via"
                  >
                    Cân bằng Page các Via
                  </button>
                )}
                {hasCoAdminPages && (
                  <button
                    type="button"
                    onClick={selectCoAdminPages}
                    className={chip(false)}
                    title="Chọn các Page có nhiều Via cùng quản trị để chia bài song song"
                  >
                    Co-Admin
                  </button>
                )}
              </div>
            );
          })()}

          {/* Dòng 2: Ô Select tìm kiếm thông minh */}
          <div>
            <Form.Item
              name="targetFanpageId"
              rules={[{ required: true, message: 'Vui lòng chọn ít nhất 1 nơi xuất bản' }]}
              className="!mb-0"
            >
              <AccountPicker
                pages={playwrightAccounts}
                personals={personalAccountTargets}
                accountTargetValue={accountTargetValue}
                viaNameOf={viaNameOf}
                coAdminViasByPageName={coAdminViasByPageName}
                quotaByValue={accountQuotaByValue}
                onSelectionChange={(list) => {
                  setIsMultiDistributeActive(list.length > 1);
                  setMultiSelectedTargets(list);
                  if (list.length > 1) {
                    setGroupDistributionMode('PAGE_PER_GROUP');
                  }
                }}
              />
            </Form.Item>

            {unifiedAccountOptions.length === 0 && (
              <div className="mt-2.5 p-3 rounded-xl bg-blue-950/40 border border-blue-500/30 flex items-center justify-between gap-3 text-xs text-blue-200">
                <span>Chưa có Fanpage hoặc Nick Via cá nhân nào kết nối. Vui lòng vào <b>Quản lý kết nối</b> để thêm tài khoản trước khi đăng.</span>
                <Button size="small" type="primary" href="/connections" className="bg-blue-600 hover:bg-blue-500 rounded-lg text-xs font-semibold shrink-0">
                  Thêm kết nối ngay →
                </Button>
              </div>
            )}

            {selectedViaBreakdown.length > 0 && isSingleViaConcentrated && (
              <div className={`poster-via-line${isSingleViaConcentrated ? ' is-warn' : ''}`}>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="poster-via-label">Phân bổ Via</span>
                  {selectedViaBreakdown.map((item, idx) => (
                    <span key={item.viaName} className="font-semibold">
                      {idx > 0 && <span className="poster-via-sep">·</span>}
                      {item.viaName} ({item.count})
                    </span>
                  ))}
                </div>
                {isSingleViaConcentrated && (
                  <button
                    type="button"
                    onClick={handleBalancePagesAcrossVias}
                    className="poster-via-link"
                  >
                    Chia đều sang {validPersonalVias.length} Via →
                  </button>
                )}
              </div>
            )}

            {/* Báo hiệu và nút hỗ trợ thông minh khi chọn Page đồng quản trị (Co-admin) */}
            {selectedCoAdminPageNames.length > 0 && !isAllCoAdminsSelected && (
              <div className="poster-via-line">
                <span>
                  <b>{selectedCoAdminPageNames.join(', ')}</b> có 2 Via quản lý
                </span>
                <button type="button" onClick={handleAutoSelectBothViasForSelectedPages} className="poster-via-link">
                  Chạy song song
                </button>
              </div>
            )}

            {selectedCoAdminPageNames.length > 0 && isAllCoAdminsSelected && (
              <div className="poster-via-line is-ok">
                <span>
                  Đang chạy song song 2 Via cho <b>{selectedCoAdminPageNames.join(', ')}</b>
                </span>
                <button type="button" onClick={handleResetToSingleTarget} className="poster-via-link is-quiet">
                  Tắt
                </button>
              </div>
            )}
          </div>
        </div>

          {/* FANPAGE_ONLY + nhiều page: chia link cho các page hay mỗi page đăng hết */}
          {postMode === 'FANPAGE_ONLY' && activeSelectedFanpageIds.length > 1 && (() => {
            const pageN = activeSelectedFanpageIds.length;
            const linkN = validLinkCount || 0;
            const perPage = linkN > 0 ? (linkN / pageN) : 0;
            const perPageText = perPage === 0 ? '' : Number.isInteger(perPage) ? `${perPage}` : `${Math.floor(perPage)}–${Math.ceil(perPage)}`;
            return (
              <div className="poster-split">
                <div className="poster-split-head">
                  <span>Chia link cho {pageN} page</span>
                  {linkN > 0 && (
                    <span className={`poster-split-total${distributionStrategy === 'ALL_PAGES' ? ' is-warn' : ''}`}>
                      {linkN} link → {distributionStrategy === 'ALL_PAGES' ? linkN * pageN : linkN} lượt đăng
                    </span>
                  )}
                </div>
                <Segmented
                  block
                  value={distributionStrategy === 'STAGGERED' ? 'ROUND_ROBIN' : distributionStrategy}
                  onChange={(v) => setDistributionStrategy(v as typeof distributionStrategy)}
                  options={[
                    { value: 'ROUND_ROBIN', label: 'Chia đều' },
                    { value: 'DAILY_QUOTA', label: 'Ưu tiên page thiếu bài' },
                    { value: 'ALL_PAGES', label: 'Mỗi page đăng hết' },
                  ]}
                />
                <div className="poster-split-hint">
                  {distributionStrategy === 'ALL_PAGES'
                    ? `Mỗi page đăng đủ ${linkN || 'tất cả'} link${linkN ? ` (${linkN} × ${pageN} = ${linkN * pageN} bài)` : ''}. Các page cùng Via sẽ đăng lần lượt, giãn cách theo lịch.`
                    : distributionStrategy === 'DAILY_QUOTA'
                      ? 'Link dồn cho page còn thiếu chỉ tiêu hôm nay trước, mỗi link chỉ đăng 1 page.'
                      : `Mỗi link đăng 1 page, xoay vòng${perPageText ? `: mỗi page khoảng ${perPageText} link` : ''}.`}
                </div>
              </div>
            );
          })()}
        </div>

        {/* Chế độ phân bổ Nhóm & Page linh hoạt khi chọn N Nhóm và N Page */}
        {(postMode === 'GROUP_ONLY' || postMode === 'FANPAGE_AND_GROUP') && activeSelectedGroupIds.length > 0 && (
          <div className="p-4 sm:p-5 rounded-2xl border border-slate-700/80 bg-slate-900/80 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-indigo-600/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shrink-0">
                  <DeploymentUnitOutlined className="text-base" />
                </div>
                <span className="text-sm font-bold text-slate-100 whitespace-nowrap">Chia Page vào {activeSelectedGroupIds.length} Nhóm</span>
              </div>
              <Segmented
                value={groupDistributionMode}
                onChange={(v) => setGroupDistributionMode(v as typeof groupDistributionMode)}
                className="shrink-0"
                options={[
                  { value: 'PAGE_PER_GROUP', label: '1 Page / Nhóm', title: 'Mỗi nhóm 1 Page, các Page luân phiên (khuyên dùng)' },
                  { value: 'ROUND_ROBIN_POSTS', label: 'Xoay vòng', title: 'Mỗi bài chỉ vào 1 nhóm, xoay vòng các nhóm' },
                  { value: 'CROSS_ALL', label: 'Tất cả × Tất cả', title: 'Mỗi bài được mọi Page đăng vào mọi nhóm' },
                ]}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                {groupDistributionMode === 'PAGE_PER_GROUP'
                  ? `Mỗi bài vào đủ ${activeSelectedGroupIds.length} nhóm, chia đều qua ${Math.max(1, activeSelectedFanpageIds.length)} Page`
                  : groupDistributionMode === 'ROUND_ROBIN_POSTS'
                    ? `Mỗi bài vào 1 nhóm, xoay vòng ${activeSelectedGroupIds.length} nhóm`
                    : `Mỗi bài do ${Math.max(1, activeSelectedFanpageIds.length)} Page đăng vào ${activeSelectedGroupIds.length} nhóm`}
              </span>
              <span className={groupDistributionMode === 'CROSS_ALL' ? 'text-amber-300' : 'text-slate-300'}>
                {validLinkCount || 0} bài → {calculatedTotalQueueCount} lượt đăng
              </span>
            </div>

            {/* Cấu hình phân bổ thời gian cho Nhóm: Rải đều cả ngày vs Cuốn chiếu nối đuôi */}
            {activeSelectedGroupIds.length > 0 && (
              <div className="pt-3 border-t border-slate-800 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-purple-500/20 border border-purple-500/30 flex items-center justify-center shrink-0 text-purple-300">
                      <ClockCircleOutlined className="text-sm" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-slate-200">
                        {hasMultipleGroupsSelected ? 'Giờ đăng giữa các nhóm' : 'Giờ đăng vào nhóm'}
                      </div>
                    </div>
                  </div>

                  <Segmented
                    size="small"
                    value={groupTimingMode}
                    onChange={(v) => setGroupTimingMode(v as typeof groupTimingMode)}
                    className="self-start sm:self-auto shrink-0"
                    options={[
                      { value: 'SPREAD_DAY', label: 'Rải đều', title: 'Rải đều các nhóm trong khung giờ' },
                      { value: 'STAGGER', label: `Nối đuôi (${groupStaggerInterval}p)`, title: 'Nối đuôi nhau, cách nhau vài phút' },
                    ]}
                  />
                </div>

                {groupTimingMode === 'SPREAD_DAY' ? (
                  <div className="bg-slate-950/60 p-3 rounded-xl border border-purple-500/20 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs text-purple-200">
                        <span className="font-semibold text-slate-300">Khung giờ rải:</span>
                        <span>Từ</span>
                        <TimePicker
                          format="HH:mm"
                          size="small"
                          value={groupSpreadStart}
                          onChange={(t) => t && setGroupSpreadStart(t)}
                          className="w-24 bg-slate-900 border-purple-500/30"
                        />
                        <span>Đến</span>
                        <TimePicker
                          format="HH:mm"
                          size="small"
                          value={groupSpreadEnd}
                          onChange={(t) => t && setGroupSpreadEnd(t)}
                          className="w-24 bg-slate-900 border-purple-500/30"
                        />
                      </div>

                      <div className="flex items-center gap-1 text-xs">
                        <Button
                          size="small"
                          type="text"
                          className="!text-xs !px-2 !h-7 text-purple-300 hover:text-white"
                          onClick={() => {
                            setGroupSpreadStart(dayjs().startOf('day').add(8, 'hour').add(30, 'minute'));
                            setGroupSpreadEnd(dayjs().startOf('day').add(22, 'hour').add(30, 'minute'));
                          }}
                        >
                          Cả ngày (08:30 - 22:30)
                        </Button>
                        <Button
                          size="small"
                          type="text"
                          className="!text-xs !px-2 !h-7 text-purple-300 hover:text-white"
                          onClick={() => {
                            setGroupSpreadStart(dayjs().add(5, 'minute'));
                            setGroupSpreadEnd(dayjs().add(6, 'hour'));
                          }}
                        >
                          6 tiếng tới
                        </Button>
                      </div>
                    </div>

                    {(() => {
                      const numGroups = Math.max(1, activeSelectedGroupIds.length);
                      const postCount = Math.max(1, validLinkCount || 1);
                      const totalSpanMins = Math.max(30, groupSpreadEnd.diff(groupSpreadStart, 'minute'));
                      const avgGapMins = Math.max(1, Math.floor(totalSpanMins / Math.max(1, postCount)));
                      const hours = Math.floor(avgGapMins / 60);
                      const mins = avgGapMins % 60;
                      const gapText = hours > 0 ? `${hours}h${mins > 0 ? `${mins}p` : ''}` : `${mins} phút`;
                      return (
                        <div className="text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-500/20 px-3 py-2 rounded-lg flex items-center gap-1.5">
                          <CheckCircleOutlined className="text-emerald-400 shrink-0" />
                          <span>
                            Dự kiến: <b>{postCount} bài</b> rải đều cho <b>{numGroups} nhóm</b> từ {groupSpreadStart.format('HH:mm')} đến {groupSpreadEnd.format('HH:mm')}.
                            {numGroups === 1
                              ? ` Mỗi bài cách nhau ~${gapText} (an toàn tuyệt đối cho nhóm).`
                              : ` Trung bình cách ~${gapText}/bài, cùng 1 nhóm đảm bảo tối thiểu ${groupStaggerInterval || 20} phút.`}
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <div className="bg-slate-950/70 p-3 rounded-xl border border-purple-500/30 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-semibold text-purple-200 shrink-0">
                          Giãn cách bài:
                        </span>
                        {[5, 10, 15, 20, 30, 60].map((mins) => {
                          const active = groupStaggerInterval === mins;
                          return (
                            <button
                              key={mins}
                              type="button"
                              onClick={() => setGroupStaggerInterval(mins)}
                              className={`px-2 py-0.5 rounded-lg text-xs font-semibold transition-all border cursor-pointer ${
                                active
                                  ? 'bg-purple-600/30 border-purple-400 text-purple-200 ring-1 ring-purple-500/40 shadow-sm font-bold'
                                  : 'bg-slate-800 text-slate-400 border-slate-700 hover:border-slate-600 hover:text-slate-200'
                              }`}
                            >
                              {mins}p {mins === 5 ? '⚡ 5 phút' : mins === 20 ? '⭐ Khuyên dùng' : ''}
                            </button>
                          );
                        })}
                        <InputNumber
                          min={1}
                          max={1440}
                          value={groupStaggerInterval}
                          onChange={(val) => setGroupStaggerInterval(val || 20)}
                          addonAfter="phút/bài"
                          className="w-28 !text-xs"
                          size="small"
                        />
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-400 italic flex items-center gap-1">
                      <span>💡 Mỗi bài đăng vào Nhóm cách nhau <b>{groupStaggerInterval} phút</b> (khuyên dùng 20p để tránh bị Facebook đánh dấu spam hoặc admin nhóm chặn).</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <Modal
        title="Lưu cụm nhóm chọn nhanh"
        open={clusterModalOpen}
        onCancel={() => setClusterModalOpen(false)}
        onOk={handleSaveGroupCluster}
        okText="Lưu cụm"
        cancelText="Hủy"
        width={420}
      >
        <div className="space-y-3 py-2 text-xs">
          <div className="text-slate-300">
            Đang chọn <b>{activeSelectedGroupIds.length} nhóm</b>. Sau khi lưu, bạn có thể bấm 1 lần để chọn lại cụm nhóm và giãn cách này.
          </div>
          <div>
            <div className="font-semibold text-slate-200 mb-1">Tên cụm nhóm:</div>
            <Input
              value={clusterNameInput}
              onChange={(e) => setClusterNameInput(e.target.value)}
              placeholder="VD: 🐶 Đảo Chó, 📊 Nhóm Kinh Tế..."
              onPressEnter={handleSaveGroupCluster}
            />
          </div>
          <div>
            <div className="font-semibold text-slate-200 mb-1">Giãn cách mặc định (phút/bài):</div>
            <InputNumber
              min={1}
              max={1440}
              value={clusterStaggerInput}
              onChange={(val) => setClusterStaggerInput(val || 20)}
              addonAfter="phút/bài"
              className="w-full"
            />
          </div>
        </div>
      </Modal>
    </section>
  );
}
