import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Play,
  Square,
  RotateCcw,
  Search,
  CheckSquare,
  RefreshCw,
  Bookmark,
  BookmarkPlus,
  Trash2,
  X,
  ChevronsUpDown,
  FolderTree,
  Layers,
  ListPlus,
} from 'lucide-react';
import type {
  CaseStatus,
  RunCaseResult,
  ScannedTestCase,
  TestPreset,
} from '@shared/types';

interface Props {
  cases: ScannedTestCase[];
  presets: TestPreset[];
  checkedIds: Set<string>;
  onToggleChecked: (ids: string[], checked: boolean) => void;
  onReplaceChecked: (ids: string[]) => void;
  selectedCaseKey: string | null;
  onSelectCase: (caseKey: string) => void;
  runCaseMap: Map<string, RunCaseResult>;
  isRunning: boolean;
  queuedCount?: number;
  scanning: boolean;
  onRunSelected: () => void;
  onRunCasesDirect: (targetCases: ScannedTestCase[], label?: string) => void;
  onStopRun: () => void;
  onRerunFailed: () => void;
  onRescan: () => void;
  onCreatePreset: (name: string, description: string, caseKeys: string[]) => Promise<void>;
  onDeletePreset: (presetId: string) => Promise<void>;
  failedCount: number;
}

type TypeFilter = 'all' | 'e2e' | 'api' | 'failed' | 'checked';
type GroupMode = 'module' | 'file';

function StatusDot({ status }: { status?: CaseStatus }) {
  if (!status || status === 'pending') {
    return <span className="h-2 w-2 shrink-0 rounded-full bg-slate-600" title="未执行" />;
  }
  if (status === 'running') {
    return <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400" title="执行中" />;
  }
  if (status === 'passed') {
    return <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" title="通过" />;
  }
  if (status === 'failed' || status === 'timedOut') {
    return <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500" title="失败" />;
  }
  return <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" title={status} />;
}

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

export const CaseTreeSidebar: React.FC<Props> = ({
  cases,
  presets,
  checkedIds,
  onToggleChecked,
  onReplaceChecked,
  selectedCaseKey,
  onSelectCase,
  runCaseMap,
  isRunning,
  queuedCount = 0,
  scanning,
  onRunSelected,
  onRunCasesDirect,
  onStopRun,
  onRerunFailed,
  onRescan,
  onCreatePreset,
  onDeletePreset,
  failedCount,
}) => {
  const [search, setSearch] = useState('');
  const [domainFilter, setDomainFilter] = useState<string>('AUTO');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [groupMode, setGroupMode] = useState<GroupMode>('module');
  const [showSetup, setShowSetup] = useState(false);

  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [didInitCollapse, setDidInitCollapse] = useState(false);

  // Selected items drawer & Save Preset inline dialog
  const [showSelectedDrawer, setShowSelectedDrawer] = useState(false);
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [presetDesc, setPresetDesc] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetsExpanded, setPresetsExpanded] = useState(true);

  // Distinct business domains (excluding setup counts)
  const domains = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of cases) {
      if (getKind(c) === 'setup') continue;
      const d = getDomain(c);
      counts.set(d, (counts.get(d) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [cases]);

  // Auto-select the primary business domain when multiple domains exist
  const effectiveDomain = useMemo(() => {
    if (domainFilter === 'ALL') return 'ALL';
    if (domainFilter !== 'AUTO' && domains.some(([d]) => d === domainFilter)) {
      return domainFilter;
    }
    if (domains.length > 1) return domains[0][0];
    return 'ALL';
  }, [domainFilter, domains]);

  // Reset domain & initial collapse when workspace cases reload
  useEffect(() => {
    setDomainFilter('AUTO');
    setDidInitCollapse(false);
  }, [cases.length]);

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
      if (typeFilter === 'failed') {
        const st = runCaseMap.get(c.caseKey)?.status;
        if (st !== 'failed' && st !== 'timedOut') return false;
      }
      if (!kw) return true;
      return (
        c.title.toLowerCase().includes(kw) ||
        (c.moduleTitle || '').toLowerCase().includes(kw) ||
        c.file.toLowerCase().includes(kw) ||
        c.suitePath.some((s) => s.toLowerCase().includes(kw))
      );
    });
  }, [domainScopedCases, typeFilter, checkedIds, runCaseMap, search]);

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

  // Auto-collapse when there are many groups (> 8) so 1000+ cases stay super clean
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
    if (allCollapsed) {
      setCollapsedGroups(new Set());
    } else {
      setCollapsedGroups(new Set(grouped.map((g) => g.groupKey)));
    }
  };

  const toggleGroupCollapse = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const checkedCases = useMemo(
    () => cases.filter((c) => checkedIds.has(c.id)),
    [cases, checkedIds]
  );

  const visibleIds = filteredCases.map((c) => c.id);
  const allVisibleChecked =
    visibleIds.length > 0 && visibleIds.every((id) => checkedIds.has(id));

  const resolvePresetCases = (preset: TestPreset): ScannedTestCase[] => {
    const keySet = new Set(preset.caseKeys);
    return cases.filter((c) => keySet.has(c.caseKey));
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
    <aside className="relative flex h-full w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/85">
      {/* Top Domain Switcher (when folder has multiple project domains) */}
      {domains.length > 1 && (
        <div className="flex items-center gap-1 border-b border-slate-800 bg-slate-950/60 px-2.5 py-2">
          {domains.map(([domain, count]) => (
            <button
              key={domain}
              onClick={() => {
                setDomainFilter(domain);
                setDidInitCollapse(false);
              }}
              className={`flex-1 truncate rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                effectiveDomain === domain
                  ? 'bg-blue-600/25 text-blue-200 ring-1 ring-blue-500/50'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
              title={`${domain} (${count} 条业务用例)`}
            >
              {domain} <span className="opacity-75">({count})</span>
            </button>
          ))}
          <button
            onClick={() => {
              setDomainFilter('ALL');
              setDidInitCollapse(false);
            }}
            className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
              effectiveDomain === 'ALL'
                ? 'bg-slate-700 text-slate-100'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            全部
          </button>
        </div>
      )}

      {/* Saved Test Presets (测试套餐) */}
      {presets.length > 0 && (
        <div className="border-b border-slate-800 bg-slate-950/40 px-2.5 py-2">
          <button
            onClick={() => setPresetsExpanded((v) => !v)}
            className="flex w-full items-center justify-between text-[11px] font-semibold text-amber-300/90"
          >
            <span className="inline-flex items-center gap-1">
              <Bookmark className="h-3.5 w-3.5" /> 常用测试套餐 ({presets.length})
            </span>
            {presetsExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            )}
          </button>

          {presetsExpanded && (
            <div className="mt-1.5 max-h-32 space-y-1 overflow-y-auto">
              {presets.map((p) => {
                const matched = resolvePresetCases(p);
                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-1 rounded-md border border-slate-800 bg-slate-900/90 px-2 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-slate-200" title={p.description || p.name}>
                        {p.name}
                      </div>
                      <div className="text-[10px] text-slate-500">{matched.length} 条用例</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        onClick={() => onReplaceChecked(matched.map((m) => m.id))}
                        className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                        title="勾选此套餐包含的用例"
                      >
                        勾选
                      </button>
                      <button
                        disabled={isRunning || matched.length === 0}
                        onClick={() => onRunCasesDirect(matched, p.name)}
                        className="rounded bg-blue-600/80 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-blue-500 disabled:opacity-40"
                        title="一键直接运行此套餐"
                      >
                        ▶ 跑
                      </button>
                      <button
                        onClick={() => onDeletePreset(p.id)}
                        className="p-0.5 text-slate-500 hover:text-rose-400"
                        title="删除套餐"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Search & Human-Readable Type Filters */}
      <div className="space-y-2 border-b border-slate-800 p-2.5">
        <div className="relative">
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

        {/* Chinese Type Filter Pills */}
        <div className="flex flex-wrap gap-1 text-[10.5px]">
          {(
            [
              ['all', `全部 (${kindCounts.all})`],
              ['e2e', `页面流程 (${kindCounts.e2e})`],
              ['api', `接口校验 (${kindCounts.api})`],
              ['failed', `失败 (${failedCount})`],
              ['checked', `已选 (${checkedIds.size})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTypeFilter(key)}
              className={`rounded-full px-2 py-0.5 font-medium transition ${
                typeFilter === key
                  ? key === 'failed'
                    ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-500/50'
                    : 'bg-blue-600/25 text-blue-300 ring-1 ring-blue-500/50'
                  : 'bg-slate-800/90 text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Toolbar: Select All / Group Mode / Collapse / Refresh */}
        <div className="flex items-center justify-between text-[10.5px] text-slate-400">
          <div className="flex items-center gap-2">
            <button
              onClick={() => onToggleChecked(visibleIds, !allVisibleChecked)}
              className="inline-flex items-center gap-1 text-slate-300 hover:text-blue-300"
            >
              <CheckSquare className="h-3 w-3" />
              {allVisibleChecked ? '取消全选' : '全选可见'}
            </button>
            <button
              onClick={() => setGroupMode((m) => (m === 'module' ? 'file' : 'module'))}
              className="inline-flex items-center gap-0.5 hover:text-slate-200"
              title="切换按中文业务模块分组 / 按测试文件分组"
            >
              {groupMode === 'module' ? (
                <>
                  <Layers className="h-3 w-3 text-blue-400" /> 按模块
                </>
              ) : (
                <>
                  <FolderTree className="h-3 w-3 text-amber-400" /> 按文件
                </>
              )}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={toggleAllCollapse}
              className="inline-flex items-center gap-0.5 hover:text-slate-200"
              title={allCollapsed ? '展开全部分组' : '折叠全部分组'}
            >
              <ChevronsUpDown className="h-3 w-3" />
              {allCollapsed ? '展开' : '折叠'}
            </button>
            <button
              onClick={onRescan}
              disabled={scanning}
              className="inline-flex items-center gap-0.5 hover:text-slate-200 disabled:opacity-50"
              title="重新扫描文件夹最新用例"
            >
              <RefreshCw className={`h-3 w-3 ${scanning ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Grouped Chinese Module Tree */}
      <div className="flex-1 overflow-y-auto p-2">
        {scanning ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-slate-400">
            <RefreshCw className="h-5 w-5 animate-spin text-blue-400" />
            <span>正在扫描文件夹中的测试用例...</span>
          </div>
        ) : grouped.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            {cases.length === 0
              ? '暂未扫描到测试用例，请点击刷新按钮。'
              : '没有匹配当前筛选条件的测试用例。'}
          </div>
        ) : (
          <div className="space-y-1.5">
            {grouped.map((g) => {
              // Auto-expand while searching or viewing checked/failed
              const forceOpen =
                Boolean(search.trim()) || typeFilter === 'checked' || typeFilter === 'failed';
              const isCollapsed = !forceOpen && collapsedGroups.has(g.groupKey);
              const groupIds = g.items.map((i) => i.id);
              const checkedInGroup = groupIds.filter((id) => checkedIds.has(id)).length;
              const allChecked = checkedInGroup === groupIds.length;
              const someChecked = checkedInGroup > 0 && !allChecked;

              return (
                <div
                  key={g.groupKey}
                  className={`rounded-lg border transition ${
                    checkedInGroup > 0
                      ? 'border-blue-500/40 bg-blue-950/20'
                      : 'border-slate-800/80 bg-slate-950/40'
                  }`}
                >
                  <div className="flex items-start gap-1.5 px-2 py-1.5 text-xs">
                    <button
                      onClick={() => toggleGroupCollapse(g.groupKey)}
                      className="mt-0.5 text-slate-500 hover:text-slate-300"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <input
                      type="checkbox"
                      checked={allChecked}
                      ref={(el) => {
                        if (el) el.indeterminate = someChecked;
                      }}
                      onChange={(e) => onToggleChecked(groupIds, e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-600 bg-slate-900 accent-blue-500"
                    />
                    <div
                      onClick={() => toggleGroupCollapse(g.groupKey)}
                      className="min-w-0 flex-1 cursor-pointer"
                      title={`${g.title}\n${g.subtitle}`}
                    >
                      <div className="flex items-center gap-1">
                        {g.kindBadge && (
                          <span
                            className={`shrink-0 rounded px-1 py-0.2 text-[9.5px] font-semibold ${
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
                        <span className="truncate font-medium text-slate-200">{g.title}</span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-500">
                        <span className="truncate">{g.subtitle}</span>
                        <span className="ml-1 shrink-0 font-mono">
                          {checkedInGroup > 0 ? `${checkedInGroup}/${g.items.length}` : `${g.items.length} 条`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="space-y-0.5 border-t border-slate-800/60 px-1.5 py-1">
                      {g.items.map((item) => {
                        const runInfo = runCaseMap.get(item.caseKey);
                        const isSelected = selectedCaseKey === item.caseKey;
                        return (
                          <div
                            key={item.id}
                            onClick={() => onSelectCase(item.caseKey)}
                            className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs transition ${
                              isSelected
                                ? 'bg-blue-600/20 text-blue-100 ring-1 ring-blue-500/40'
                                : 'text-slate-300 hover:bg-slate-800/80'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checkedIds.has(item.id)}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => onToggleChecked([item.id], e.target.checked)}
                              className="h-3.5 w-3.5 shrink-0 rounded border-slate-600 bg-slate-900 accent-blue-500"
                            />
                            <StatusDot status={runInfo?.status} />
                            <span className="min-w-0 flex-1 truncate" title={item.title}>
                              {item.title}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Subtle Setup Toggle at Bottom of Tree */}
        <div className="mt-3 flex justify-center pb-1">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10.5px] text-slate-500 hover:text-slate-300">
            <input
              type="checkbox"
              checked={showSetup}
              onChange={(e) => setShowSetup(e.target.checked)}
              className="accent-blue-500"
            />
            显示技术前置鉴权脚本 (setup)
          </label>
        </div>
      </div>

      {/* Pop-up Selected Cases Drawer */}
      {showSelectedDrawer && checkedCases.length > 0 && (
        <div className="absolute bottom-24 left-2 right-2 z-30 flex max-h-64 flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2 text-xs">
            <span className="font-semibold text-slate-200">
              当前已选 ({checkedCases.length} 条)
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  onReplaceChecked([]);
                  setShowSelectedDrawer(false);
                }}
                className="text-[11px] text-rose-400 hover:text-rose-300"
              >
                清空全部
              </button>
              <button
                onClick={() => setShowSelectedDrawer(false)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="flex-1 divide-y divide-slate-800/70 overflow-y-auto px-2 py-1">
            {checkedCases.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-2 py-1.5 text-[11px]">
                <span className="truncate text-slate-200" title={c.title}>
                  {c.title}
                </span>
                <button
                  onClick={() => onToggleChecked([c.id], false)}
                  className="shrink-0 text-slate-500 hover:text-rose-400"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Inline Save As Preset Dialog */}
      {showSavePreset && (
        <form
          onSubmit={handleSavePresetSubmit}
          className="border-t border-blue-500/30 bg-slate-900 p-2.5 text-xs space-y-2"
        >
          <div className="flex items-center justify-between font-semibold text-blue-300">
            <span>存为常用测试套餐（含 {checkedCases.length} 条）</span>
            <button
              type="button"
              onClick={() => setShowSavePreset(false)}
              className="text-slate-400 hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <input
            autoFocus
            required
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="套餐名称，如：核心主流程冒烟"
            className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
          />
          <input
            value={presetDesc}
            onChange={(e) => setPresetDesc(e.target.value)}
            placeholder="一句话说明（选填）"
            className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setShowSavePreset(false)}
              className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-300"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={savingPreset}
              className="rounded bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {savingPreset ? '保存中...' : '保存套餐'}
            </button>
          </div>
        </form>
      )}

      {/* Sticky Bottom Actions */}
      <div className="space-y-2 border-t border-slate-800 bg-slate-900 p-2.5">
        {checkedCases.length > 0 && !isRunning && (
          <div className="flex items-center justify-between text-[11px]">
            <button
              onClick={() => setShowSelectedDrawer((v) => !v)}
              className="font-medium text-blue-300 hover:text-blue-200"
            >
              已选 {checkedCases.length} 条 {showSelectedDrawer ? '▼' : '▲'}
            </button>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowSavePreset(true)}
                className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200"
                title="把当前勾选的用例存为测试套餐，下次一键跑"
              >
                <BookmarkPlus className="h-3.5 w-3.5" /> 存为套餐
              </button>
              <button
                onClick={() => {
                  onReplaceChecked([]);
                  setShowSelectedDrawer(false);
                }}
                className="text-slate-500 hover:text-rose-400"
              >
                清空
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          {isRunning ? (
            <>
              <button
                onClick={onRunSelected}
                disabled={checkedIds.size === 0}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-40"
                title="当前工作区已有任务正在执行，点击可将所选用例加入排队队列，前序完成后自动运行"
              >
                <ListPlus className="h-3.5 w-3.5" />
                加入队列 ({checkedIds.size})
                {queuedCount > 0 ? ` · 已有${queuedCount}排队` : ''}
              </button>
              <button
                onClick={onStopRun}
                className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg bg-rose-600 px-2.5 py-2 text-xs font-semibold text-white hover:bg-rose-500"
                title="停止当前正在执行的测试任务"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                停止
              </button>
            </>
          ) : (
            <button
              onClick={onRunSelected}
              disabled={checkedIds.size === 0}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              运行选中 ({checkedIds.size})
            </button>
          )}

          {failedCount > 0 && (
            <button
              onClick={onRerunFailed}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
              title={
                isRunning
                  ? '将当前查看结果中的失败用例加入排队队列'
                  : '只重跑当前运行中失败的用例'
              }
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {isRunning ? '失败入队' : '重跑失败'}
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
