import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Play,
  SlidersHorizontal,
  History,
  RefreshCw,
  Search,
  X,
  CheckSquare,
  Layers,
  FolderTree,
  ChevronsUpDown,
  ChevronDown,
  ChevronRight,
  Bookmark,
  BookmarkPlus,
  Trash2,
  MonitorPlay,
  Gauge,
  Film,
  FileCode2,
  ListPlus,
} from 'lucide-react';
import type {
  RunListItem,
  ScannedTestCase,
  TestPreset,
  WorkspaceOverview,
  WorkspaceScanResult,
} from '@shared/types';
import { ProjectEnvPanel } from './ProjectEnvPanel';
import { TabHistoryView } from './TabHistoryView';

export type ProjectDetailTab = 'cases' | 'env' | 'history';

interface Props {
  workspace: WorkspaceOverview;
  initialTab: ProjectDetailTab;
  scan: WorkspaceScanResult | null;
  scanning: boolean;
  presets: TestPreset[];
  runs: RunListItem[];
  wsHasRunning: boolean;
  wsQueuedCount: number;
  headed: boolean;
  slowMo: number;
  traceMode: 'on' | 'retain-on-failure';
  workers?: number;
  retries?: number;
  onToggleHeaded: () => void;
  onToggleSlowMo: () => void;
  onToggleTraceMode: () => void;
  onChangeWorkers: (workers: number | undefined) => void;
  onChangeRetries: (retries: number | undefined) => void;
  onBack: () => void;
  onSwitchConfig: (nextConfig: string) => void;
  onRescan: () => void;
  onEnvSaved: (rescan: boolean) => Promise<void> | void;
  onStartTest: (
    targetCases: ScannedTestCase[],
    opts?: { label?: string; envProfileId?: string; envProfileName?: string }
  ) => Promise<void> | void;
  onCreatePreset: (name: string, description: string, caseKeys: string[]) => Promise<void>;
  onDeletePreset: (presetId: string) => Promise<void>;
  onOpenRun: (runId: string, targetTab: 1 | 2 | 3) => void;
  onUpdateRunLabel: (runId: string, label: string) => Promise<void>;
  onDeleteRun: (runId: string) => Promise<void>;
  onStopRun: (runId: string) => void;
}

type TypeFilter = 'all' | 'e2e' | 'api' | 'checked';
type GroupMode = 'module' | 'file';

function getKind(c: ScannedTestCase): 'e2e' | 'api' | 'setup' | 'other' {
  if (c.kind) return c.kind;
  const p = c.projectName.toLowerCase();
  const f = c.file.toLowerCase();
  if (p.includes('setup') || f.includes('.setup.')) return 'setup';
  if (p.includes('api') || f.includes('/api/')) return 'api';
  if (p.includes('e2e') || f.includes('/e2e/')) return 'e2e';
  return 'other';
}

function getDomain(c: ScannedTestCase): string {
  if (c.domainGroup) return c.domainGroup;
  const clean = c.projectName.replace(/[-_](?:e2e|api|setup)$/i, '').trim();
  if (!clean || clean === 'default') return '默认项目';
  if (clean.toLowerCase() === 'demo') return 'Demo 演练';
  return clean.toUpperCase();
}

export const ProjectDetailView: React.FC<Props> = ({
  workspace,
  initialTab,
  scan,
  scanning,
  presets,
  runs,
  wsHasRunning,
  wsQueuedCount,
  headed,
  slowMo,
  traceMode,
  workers,
  retries,
  onToggleHeaded,
  onToggleSlowMo,
  onToggleTraceMode,
  onChangeWorkers,
  onChangeRetries,
  onBack,
  onSwitchConfig,
  onRescan,
  onEnvSaved,
  onStartTest,
  onCreatePreset,
  onDeletePreset,
  onOpenRun,
  onUpdateRunLabel,
  onDeleteRun,
  onStopRun,
}) => {
  const [tab, setTab] = useState<ProjectDetailTab>(initialTab);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [taskLabel, setTaskLabel] = useState('');
  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const [starting, setStarting] = useState(false);

  const [search, setSearch] = useState('');
  const [domainFilter, setDomainFilter] = useState<string>('AUTO');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [groupMode, setGroupMode] = useState<GroupMode>('module');
  const [showSetup, setShowSetup] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [didInitCollapse, setDidInitCollapse] = useState(false);

  // Preset save state
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [presetDesc, setPresetDesc] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, workspace.id]);

  useEffect(() => {
    setCheckedIds(new Set());
    setTaskLabel('');
    setDomainFilter('AUTO');
    setDidInitCollapse(false);
    const defaultProfile = (workspace.envProfiles || []).find((p) => p.isDefault);
    setSelectedProfileId(defaultProfile?.id || '');
  }, [workspace.id]);

  const envProfiles = workspace.envProfiles || [];
  const selectedProfile = useMemo(
    () => envProfiles.find((p) => p.id === selectedProfileId) || null,
    [envProfiles, selectedProfileId]
  );

  const cases = scan?.cases || [];

  const domains = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of cases) {
      if (getKind(c) === 'setup') continue;
      const d = getDomain(c);
      counts.set(d, (counts.get(d) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [cases]);

  const effectiveDomain = useMemo(() => {
    if (domainFilter === 'ALL') return 'ALL';
    if (domainFilter !== 'AUTO' && domains.some(([d]) => d === domainFilter)) {
      return domainFilter;
    }
    if (domains.length > 1) return domains[0][0];
    return 'ALL';
  }, [domainFilter, domains]);

  const domainScopedCases = useMemo(() => {
    return cases.filter((c) => {
      const k = getKind(c);
      if (!showSetup && k === 'setup') return false;
      if (effectiveDomain !== 'ALL' && getDomain(c) !== effectiveDomain) return false;
      return true;
    });
  }, [cases, showSetup, effectiveDomain]);

  const kindCounts = useMemo(() => {
    let e2e = 0;
    let api = 0;
    for (const c of domainScopedCases) {
      const k = getKind(c);
      if (k === 'e2e') e2e += 1;
      else if (k === 'api') api += 1;
    }
    return { all: domainScopedCases.length, e2e, api };
  }, [domainScopedCases]);

  const filteredCases = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return domainScopedCases.filter((c) => {
      const k = getKind(c);
      if (typeFilter === 'e2e' && k !== 'e2e') return false;
      if (typeFilter === 'api' && k !== 'api') return false;
      if (typeFilter === 'checked' && !checkedIds.has(c.id)) return false;
      if (!kw) return true;
      return (
        c.title.toLowerCase().includes(kw) ||
        (c.moduleTitle || '').toLowerCase().includes(kw) ||
        c.file.toLowerCase().includes(kw) ||
        c.suitePath.some((s) => s.toLowerCase().includes(kw))
      );
    });
  }, [domainScopedCases, typeFilter, checkedIds, search]);

  const grouped = useMemo(() => {
    const map = new Map<
      string,
      {
        groupKey: string;
        title: string;
        subtitle: string;
        kindBadge: string;
        items: ScannedTestCase[];
      }
    >();
    for (const c of filteredCases) {
      const k = getKind(c);
      const fileShort = c.file.split('/').pop() || c.file;
      const modTitle = c.moduleTitle || c.suitePath[0] || fileShort;
      const groupKey =
        groupMode === 'module'
          ? `${k}::${modTitle}::${c.file}`
          : `${c.projectName}::${c.file}`;
      if (!map.has(groupKey)) {
        map.set(groupKey, {
          groupKey,
          title: groupMode === 'module' ? modTitle : fileShort,
          subtitle:
            groupMode === 'module'
              ? fileShort
              : `${c.projectName || '默认项目'} · ${modTitle}`,
          kindBadge: k === 'e2e' ? 'UI' : k === 'api' ? 'API' : k === 'setup' ? '前置' : '',
          items: [],
        });
      }
      map.get(groupKey)!.items.push(c);
    }
    return Array.from(map.values());
  }, [filteredCases, groupMode]);

  useEffect(() => {
    if (didInitCollapse || grouped.length === 0) return;
    if (grouped.length > 8) {
      setCollapsedGroups(new Set(grouped.map((g) => g.groupKey)));
    } else {
      setCollapsedGroups(new Set());
    }
    setDidInitCollapse(true);
  }, [grouped, didInitCollapse]);

  const allCollapsed =
    grouped.length > 0 && grouped.every((g) => collapsedGroups.has(g.groupKey));

  const toggleAllCollapse = () => {
    if (allCollapsed) setCollapsedGroups(new Set());
    else setCollapsedGroups(new Set(grouped.map((g) => g.groupKey)));
  };

  const toggleGroupCollapse = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleChecked = (ids: string[], checked: boolean) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const visibleIds = filteredCases.map((c) => c.id);
  const allVisibleChecked =
    visibleIds.length > 0 && visibleIds.every((id) => checkedIds.has(id));

  const checkedCases = useMemo(
    () => cases.filter((c) => checkedIds.has(c.id)),
    [cases, checkedIds]
  );

  const resolvePresetCases = (preset: TestPreset): ScannedTestCase[] => {
    const keySet = new Set(preset.caseKeys);
    return cases.filter((c) => keySet.has(c.caseKey));
  };

  const handleLaunchSelected = async () => {
    if (checkedCases.length === 0) return;
    setStarting(true);
    try {
      await onStartTest(checkedCases, {
        label: taskLabel.trim() || undefined,
        envProfileId: selectedProfile?.id,
        envProfileName: selectedProfile?.name,
      });
    } finally {
      setStarting(false);
    }
  };

  const handleSavePresetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetName.trim() || checkedCases.length === 0) return;
    setSavingPreset(true);
    try {
      await onCreatePreset(
        presetName.trim(),
        presetDesc.trim(),
        checkedCases.map((c) => c.caseKey)
      );
      setPresetName('');
      setPresetDesc('');
      setShowSavePreset(false);
    } finally {
      setSavingPreset(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-950">
      {/* Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-slate-900/60 px-5 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 transition hover:border-slate-600 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回项目
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-bold text-slate-100">{workspace.name}</h1>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                {workspace.businessCases} 条业务用例
              </span>
            </div>
            <div className="truncate font-mono text-[10.5px] text-slate-500" title={workspace.rootPath}>
              {workspace.rootPath}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs text-slate-300">
            <FileCode2 className="h-3.5 w-3.5 text-slate-500" />
            {workspace.configFiles.length > 1 ? (
              <select
                value={workspace.configFile}
                onChange={(e) => onSwitchConfig(e.target.value)}
                className="bg-transparent font-mono text-[11px] text-slate-200 focus:outline-none"
              >
                {workspace.configFiles.map((cf) => (
                  <option key={cf} value={cf} className="bg-slate-900">
                    {cf}
                  </option>
                ))}
              </select>
            ) : (
              <span className="font-mono text-[11px]">{workspace.configFile}</span>
            )}
          </div>

          <button
            onClick={onRescan}
            disabled={scanning}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 transition hover:border-slate-600 hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? '扫描中...' : '重新扫描'}
          </button>
        </div>
      </header>

      {/* Sub-navigation Tabs */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/40 px-5">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setTab('cases')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
              tab === 'cases'
                ? 'border-blue-500 text-slate-100'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Play className="h-3.5 w-3.5" />
            开始测试（勾选用例）
          </button>

          <button
            onClick={() => setTab('env')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
              tab === 'env'
                ? 'border-blue-500 text-slate-100'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            环境变量与 .env 配置
            {(workspace.envFile || workspace.activeEnvCount > 0) && (
              <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.2 font-mono text-[10px] text-emerald-300">
                {workspace.envFile || `${workspace.activeEnvCount} 项`}
              </span>
            )}
          </button>

          <button
            onClick={() => setTab('history')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
              tab === 'history'
                ? 'border-blue-500 text-slate-100'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            项目运行记录
            <span className="rounded-full bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] text-slate-400">
              {runs.length}
            </span>
          </button>
        </div>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-hidden">
        {tab === 'cases' && (
          <div className="flex h-full overflow-hidden">
            {/* Left/Main Case Selection Area */}
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              {/* Filter Bar */}
              <div className="space-y-2.5 border-b border-slate-800/80 bg-slate-900/30 px-5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Domain switcher */}
                    {domains.length > 1 && (
                      <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
                        {domains.map(([domain, count]) => (
                          <button
                            key={domain}
                            onClick={() => {
                              setDomainFilter(domain);
                              setDidInitCollapse(false);
                            }}
                            className={`rounded-md px-2.5 py-1 font-medium transition ${
                              effectiveDomain === domain
                                ? 'bg-blue-600/25 text-blue-200'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {domain} ({count})
                          </button>
                        ))}
                        <button
                          onClick={() => {
                            setDomainFilter('ALL');
                            setDidInitCollapse(false);
                          }}
                          className={`rounded-md px-2 py-1 font-medium transition ${
                            effectiveDomain === 'ALL'
                              ? 'bg-slate-700 text-white'
                              : 'text-slate-500 hover:text-slate-300'
                          }`}
                        >
                          全部
                        </button>
                      </div>
                    )}

                    {/* Type Filter Pills */}
                    <div className="flex flex-wrap items-center gap-1 text-[11px]">
                      {(
                        [
                          ['all', `全部 (${kindCounts.all})`],
                          ['e2e', `页面流程 (${kindCounts.e2e})`],
                          ['api', `接口校验 (${kindCounts.api})`],
                          ['checked', `已勾选 (${checkedIds.size})`],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          onClick={() => setTypeFilter(key)}
                          className={`rounded-full px-2.5 py-1 font-medium transition ${
                            typeFilter === key
                              ? 'bg-blue-600/25 text-blue-300 ring-1 ring-blue-500/50'
                              : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Search */}
                  <div className="relative w-64">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="搜索中文模块、用例名或编号..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                    />
                    {search && (
                      <button
                        onClick={() => setSearch('')}
                        className="absolute right-2 top-2 text-slate-500 hover:text-slate-300"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => toggleChecked(visibleIds, !allVisibleChecked)}
                      className="inline-flex items-center gap-1 font-medium text-slate-300 hover:text-blue-300"
                    >
                      <CheckSquare className="h-3.5 w-3.5" />
                      {allVisibleChecked ? '取消全选可见' : `全选可见 (${visibleIds.length})`}
                    </button>
                    <button
                      onClick={() => setGroupMode((m) => (m === 'module' ? 'file' : 'module'))}
                      className="inline-flex items-center gap-1 hover:text-slate-200"
                    >
                      {groupMode === 'module' ? (
                        <>
                          <Layers className="h-3.5 w-3.5 text-blue-400" /> 按中文模块分组
                        </>
                      ) : (
                        <>
                          <FolderTree className="h-3.5 w-3.5 text-amber-400" /> 按测试文件分组
                        </>
                      )}
                    </button>
                    <button
                      onClick={toggleAllCollapse}
                      className="inline-flex items-center gap-1 hover:text-slate-200"
                    >
                      <ChevronsUpDown className="h-3.5 w-3.5" />
                      {allCollapsed ? '展开全部' : '折叠全部'}
                    </button>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-500 hover:text-slate-300">
                    <input
                      type="checkbox"
                      checked={showSetup}
                      onChange={(e) => setShowSetup(e.target.checked)}
                      className="accent-blue-500"
                    />
                    显示技术前置脚本 (setup)
                  </label>
                </div>
              </div>

              {/* Saved Presets Strip */}
              {presets.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-800/70 bg-slate-950/60 px-5 py-2 text-xs">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300/90">
                    <Bookmark className="h-3.5 w-3.5" /> 测试套餐：
                  </span>
                  {presets.map((p) => {
                    const matched = resolvePresetCases(p);
                    return (
                      <div
                        key={p.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px]"
                      >
                        <span className="font-medium text-slate-200" title={p.description || p.name}>
                          {p.name}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">({matched.length})</span>
                        <button
                          onClick={() => setCheckedIds(new Set(matched.map((m) => m.id)))}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                        >
                          勾选
                        </button>
                        <button
                          disabled={matched.length === 0}
                          onClick={() =>
                            onStartTest(matched, {
                              label: p.name,
                              envProfileId: selectedProfile?.id,
                              envProfileName: selectedProfile?.name,
                            })
                          }
                          className="rounded bg-blue-600/80 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-blue-500 disabled:opacity-40"
                        >
                          直接跑
                        </button>
                        <button
                          onClick={() => onDeletePreset(p.id)}
                          className="text-slate-500 hover:text-rose-400"
                          title="删除套餐"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Module / Case Tree */}
              <div className="flex-1 overflow-y-auto px-5 py-4">
                {scanning ? (
                  <div className="flex flex-col items-center justify-center gap-2.5 py-20 text-xs text-slate-400">
                    <RefreshCw className="h-6 w-6 animate-spin text-blue-400" />
                    <span>正在扫描项目中的测试用例...</span>
                  </div>
                ) : grouped.length === 0 ? (
                  <div className="py-16 text-center text-xs text-slate-500">
                    {cases.length === 0
                      ? '暂未扫描到测试用例，请点击右上角「重新扫描」或检查环境变量配置。'
                      : '当前筛选条件下没有匹配的测试用例。'}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {grouped.map((g) => {
                      const forceOpen = Boolean(search.trim()) || typeFilter === 'checked';
                      const isCollapsed = !forceOpen && collapsedGroups.has(g.groupKey);
                      const groupIds = g.items.map((i) => i.id);
                      const checkedInGroup = groupIds.filter((id) => checkedIds.has(id)).length;
                      const allChecked = checkedInGroup === groupIds.length;
                      const someChecked = checkedInGroup > 0 && !allChecked;

                      return (
                        <div
                          key={g.groupKey}
                          className={`rounded-xl border transition ${
                            checkedInGroup > 0
                              ? 'border-blue-500/40 bg-blue-950/15'
                              : 'border-slate-800/90 bg-slate-900/45'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 px-3.5 py-2.5 text-xs">
                            <button
                              onClick={() => toggleGroupCollapse(g.groupKey)}
                              className="text-slate-500 hover:text-slate-200"
                            >
                              {isCollapsed ? (
                                <ChevronRight className="h-4 w-4" />
                              ) : (
                                <ChevronDown className="h-4 w-4" />
                              )}
                            </button>
                            <input
                              type="checkbox"
                              checked={allChecked}
                              ref={(el) => {
                                if (el) el.indeterminate = someChecked;
                              }}
                              onChange={(e) => toggleChecked(groupIds, e.target.checked)}
                              className="h-3.5 w-3.5 shrink-0 accent-blue-500"
                            />
                            <div
                              onClick={() => toggleGroupCollapse(g.groupKey)}
                              className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                {g.kindBadge && (
                                  <span
                                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                      g.kindBadge === 'UI'
                                        ? 'bg-blue-500/20 text-blue-300'
                                        : g.kindBadge === 'API'
                                        ? 'bg-violet-500/20 text-violet-300'
                                        : 'bg-slate-800 text-slate-400'
                                    }`}
                                  >
                                    {g.kindBadge}
                                  </span>
                                )}
                                <span className="truncate font-semibold text-slate-200">
                                  {g.title}
                                </span>
                                <span className="hidden truncate font-mono text-[10.5px] text-slate-500 sm:inline">
                                  {g.subtitle}
                                </span>
                              </div>
                              <span className="shrink-0 font-mono text-[11px] text-slate-400">
                                {checkedInGroup > 0
                                  ? `已选 ${checkedInGroup} / ${g.items.length}`
                                  : `${g.items.length} 条`}
                              </span>
                            </div>
                          </div>

                          {!isCollapsed && (
                            <div className="divide-y divide-slate-800/50 border-t border-slate-800/70 px-3 py-1">
                              {g.items.map((item) => {
                                const isChecked = checkedIds.has(item.id);
                                return (
                                  <label
                                    key={item.id}
                                    className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs transition ${
                                      isChecked
                                        ? 'bg-blue-600/15 text-blue-100'
                                        : 'text-slate-300 hover:bg-slate-800/60'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={(e) => toggleChecked([item.id], e.target.checked)}
                                      className="h-3.5 w-3.5 shrink-0 accent-blue-500"
                                    />
                                    <span className="min-w-0 flex-1 truncate" title={item.title}>
                                      {item.title}
                                    </span>
                                    <span className="shrink-0 font-mono text-[10px] text-slate-500">
                                      L{item.line}
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right Sticky Launch Sidebar */}
            <aside className="flex w-80 shrink-0 flex-col border-l border-slate-800/90 bg-slate-900/65">
              <div className="border-b border-slate-800 px-4 py-3">
                <div className="text-xs font-bold text-slate-100">测试任务配置</div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  勾选左侧用例后点击下方「开始测试」，将直接进入实时执行页面
                </p>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
                {/* Task Label */}
                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-slate-300">
                    任务名称 / 版本备注（选填）
                  </label>
                  <input
                    value={taskLabel}
                    onChange={(e) => setTaskLabel(e.target.value)}
                    placeholder="例如：质检模块回归 / v2.5 冒烟"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                {/* Run Options */}
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-slate-300">执行参数</div>
                  <div className="grid grid-cols-1 gap-1.5">
                    <button
                      type="button"
                      onClick={onToggleHeaded}
                      className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition ${
                        headed
                          ? 'border-blue-500/50 bg-blue-500/15 text-blue-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <MonitorPlay className="h-3.5 w-3.5" />
                        浏览器显示模式
                      </span>
                      <span className="font-semibold">{headed ? '显示窗口' : '无头模式'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={onToggleSlowMo}
                      className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition ${
                        slowMo > 0
                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Gauge className="h-3.5 w-3.5" />
                        运行速度
                      </span>
                      <span className="font-semibold">{slowMo > 0 ? '慢动作 0.8s' : '全速运行'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={onToggleTraceMode}
                      className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition ${
                        traceMode === 'on'
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Film className="h-3.5 w-3.5" />
                        Trace 与高清快照
                      </span>
                      <span className="font-semibold">
                        {traceMode === 'on' ? '全程录制' : '仅失败录制'}
                      </span>
                    </button>
                  </div>

                  {/* Concurrency (workers) & Retries */}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <label className="mb-1 block text-[10.5px] text-slate-400">并发数 (Workers)</label>
                      <select
                        value={workers ?? ''}
                        onChange={(e) =>
                          onChangeWorkers(e.target.value ? Number(e.target.value) : undefined)
                        }
                        className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="">默认配置</option>
                        <option value="1">1 并发（串行）</option>
                        <option value="2">2 并发</option>
                        <option value="4">4 并发</option>
                        <option value="8">8 并发</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[10.5px] text-slate-400">失败自动重试</label>
                      <select
                        value={retries ?? ''}
                        onChange={(e) =>
                          onChangeRetries(e.target.value !== '' ? Number(e.target.value) : undefined)
                        }
                        className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="">默认配置</option>
                        <option value="0">不重试 (0)</option>
                        <option value="1">重试 1 次</option>
                        <option value="2">重试 2 次</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Active Env Profile Selector */}
                <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-slate-300">运行环境方案</span>
                    <button
                      type="button"
                      onClick={() => setTab('env')}
                      className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300"
                    >
                      去配置 →
                    </button>
                  </div>
                  {envProfiles.length > 0 ? (
                    <select
                      value={selectedProfileId}
                      onChange={(e) => setSelectedProfileId(e.target.value)}
                      className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-violet-500 focus:outline-none"
                    >
                      <option value="">
                        项目默认环境（{workspace.envFile || '无 .env'}
                        {workspace.activeEnvCount > 0 ? ` + ${workspace.activeEnvCount} 项` : ''}）
                      </option>
                      {envProfiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {p.envFile ? ` (${p.envFile})` : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="truncate font-mono text-[10.5px] text-slate-500">
                      {workspace.envFile || '项目默认'}
                      {workspace.activeEnvCount > 0 ? ` + ${workspace.activeEnvCount} 覆盖` : ''}
                    </div>
                  )}
                </div>

                {/* Selected Cases Preview */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-200">
                      已勾选用例 ({checkedCases.length})
                    </span>
                    {checkedCases.length > 0 && (
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setShowSavePreset((v) => !v)}
                          className="inline-flex items-center gap-0.5 text-amber-300 hover:text-amber-200"
                        >
                          <BookmarkPlus className="h-3.5 w-3.5" /> 存套餐
                        </button>
                        <button
                          type="button"
                          onClick={() => setCheckedIds(new Set())}
                          className="text-slate-500 hover:text-rose-400"
                        >
                          清空
                        </button>
                      </div>
                    )}
                  </div>

                  {showSavePreset && checkedCases.length > 0 && (
                    <form
                      onSubmit={handleSavePresetSubmit}
                      className="space-y-2 rounded-lg border border-blue-500/35 bg-slate-950 p-2.5"
                    >
                      <input
                        autoFocus
                        required
                        value={presetName}
                        onChange={(e) => setPresetName(e.target.value)}
                        placeholder="套餐名称，如：核心冒烟"
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                      />
                      <input
                        value={presetDesc}
                        onChange={(e) => setPresetDesc(e.target.value)}
                        placeholder="说明（选填）"
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setShowSavePreset(false)}
                          className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-400"
                        >
                          取消
                        </button>
                        <button
                          type="submit"
                          disabled={savingPreset}
                          className="rounded bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          {savingPreset ? '保存中...' : '保存'}
                        </button>
                      </div>
                    </form>
                  )}

                  {checkedCases.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/40 px-3 py-5 text-center text-[11px] text-slate-500">
                      请在左侧勾选至少 1 条用例或整个模块
                    </div>
                  ) : (
                    <div className="max-h-56 divide-y divide-slate-800/60 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60">
                      {checkedCases.slice(0, 60).map((c) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                        >
                          <span className="truncate text-slate-300" title={c.title}>
                            {c.title}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleChecked([c.id], false)}
                            className="shrink-0 text-slate-500 hover:text-rose-400"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                      {checkedCases.length > 60 && (
                        <div className="px-2.5 py-1.5 text-center text-[10.5px] text-slate-500">
                          还有 {checkedCases.length - 60} 条已选用例...
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Primary CTA Footer */}
              <div className="border-t border-slate-800 bg-slate-900 p-4">
                <button
                  type="button"
                  disabled={checkedCases.length === 0 || starting}
                  onClick={handleLaunchSelected}
                  className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    wsHasRunning
                      ? 'bg-amber-600 hover:bg-amber-500'
                      : 'bg-blue-600 hover:bg-blue-500'
                  }`}
                >
                  {wsHasRunning ? (
                    <>
                      <ListPlus className="h-4 w-4" />
                      加入排队队列 ({checkedCases.length} 条)
                      {wsQueuedCount > 0 ? ` · 已有${wsQueuedCount}排队` : ''}
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      {starting ? '正在启动...' : `开始测试 (${checkedCases.length} 条)`}
                    </>
                  )}
                </button>
              </div>
            </aside>
          </div>
        )}

        {tab === 'env' && <ProjectEnvPanel workspace={workspace} onSaved={onEnvSaved} />}

        {tab === 'history' && (
          <TabHistoryView
            runs={runs}
            activeRunId={null}
            onOpenRun={onOpenRun}
            onUpdateLabel={onUpdateRunLabel}
            onDeleteRun={onDeleteRun}
            onStopRun={onStopRun}
          />
        )}
      </div>
    </div>
  );
};
