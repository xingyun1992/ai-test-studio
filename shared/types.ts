export interface WorkspaceEnvVar {
  key: string;
  value: string;
  enabled: boolean;
  secret?: boolean;
}

export interface WorkspaceEnvProfile {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  envFile: string;
  envVars: WorkspaceEnvVar[];
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Workspace {
  id: string;
  name: string;
  rootPath: string;
  configFile: string;
  envFile?: string;
  envVars?: WorkspaceEnvVar[];
  createdAt: string;
  updatedAt: string;
  lastScannedAt: string | null;
}

export interface WorkspaceOverview extends Workspace {
  configFiles: string[];
  envFiles: string[];
  envProfiles?: WorkspaceEnvProfile[];
  activeEnvCount: number;
  hasPlaywrightPkg: boolean;
  playwrightResolvedFrom?: string | null;
  isMonorepoHoisted?: boolean;
  totalCases: number;
  businessCases: number;
  lastRunStatus?: RunStatus;
  lastRunPassRate?: number;
  lastRunAt?: string | null;
}

export interface TestPreset {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  caseKeys: string[];
  createdAt: string;
  updatedAt: string;
}

export type CaseKind = 'e2e' | 'api' | 'setup' | 'other';

export interface ScannedProject {
  name: string;
  testDir?: string;
  dependencies?: string[];
}

export interface ScannedTestCase {
  id: string;
  caseKey: string;
  projectName: string;
  file: string;
  sourceFile?: string;
  line: number;
  column: number;
  title: string;
  suitePath: string[];
  tags: string[];
  moduleTitle?: string;
  kind?: CaseKind;
  domainGroup?: string;
}

export interface WorkspaceScanResult {
  workspaceId: string;
  scannedAt: string;
  scanVersion?: number;
  configFile: string;
  configFiles: string[];
  projects: ScannedProject[];
  cases: ScannedTestCase[];
}

export interface RunCaseTarget {
  id: string;
  caseKey: string;
  projectName: string;
  file: string;
  sourceFile?: string;
  line: number;
  title: string;
  suitePath: string[];
}

export interface RunOptions {
  headed: boolean;
  slowMo: number;
  traceMode: 'on' | 'retain-on-failure' | 'off';
  workers?: number;
  retries?: number;
  envProfileId?: string;
  envProfileName?: string;
  targets: RunCaseTarget[];
  label?: string;
}

export interface StepRecord {
  id: string;
  parentId: string | null;
  rawTitle: string;
  displayTitle: string;
  category: string;
  status: 'running' | 'passed' | 'failed';
  startTime: number;
  durationMs: number;
  error?: string;
  location?: {
    file: string;
    line: number;
    column: number;
  };
  isBusinessStep: boolean;
}

export interface CaseAnnotation {
  type: string;
  description?: string;
}

export interface CaseAttachment {
  name: string;
  contentType: string;
  filePath?: string;
  url?: string;
  kind: 'screenshot' | 'trace' | 'video' | 'other';
}

export interface CaseScreenshot {
  label: string;
  url: string;
  filePath: string;
  source: 'attachment' | 'trace';
}

export type CaseStatus =
  | 'pending'
  | 'running'
  | 'passed'
  | 'failed'
  | 'timedOut'
  | 'skipped'
  | 'interrupted';

export interface ApiHeaderPair {
  name: string;
  value: string;
}

export interface ApiCallTimings {
  dns?: number;
  connect?: number;
  ssl?: number;
  send?: number;
  wait?: number;
  receive?: number;
}

export interface ApiCallRecord {
  id?: string;
  seq?: number;
  caseId?: string;
  caseTitle?: string;
  method: string;
  path: string;
  url?: string;
  status: number;
  timeMs: number;
  startedAt?: string;
  offsetMs?: number;
  source?: 'browser' | 'api';
}

export interface ApiCallDetail extends ApiCallRecord {
  id: string;
  seq: number;
  caseId: string;
  caseTitle: string;
  url: string;
  statusText: string;
  startedAt: string;
  startedTimestampMs: number;
  offsetMs: number;
  source: 'browser' | 'api';
  requestMimeType?: string;
  responseMimeType?: string;
  requestSize?: number;
  responseSize?: number;
  queryParams: ApiHeaderPair[];
  requestHeaders: ApiHeaderPair[];
  responseHeaders: ApiHeaderPair[];
  requestBody: string | null;
  requestBodyTruncated?: boolean;
  responseBody: string | null;
  responseBodyTruncated?: boolean;
  timings?: ApiCallTimings;
  bizSuccess?: boolean;
  bizMessage?: string;
}

export interface RunApiCallsResponse {
  runId: string;
  total: number;
  failedCount: number;
  bizFailedCount: number;
  avgTimeMs: number;
  maxTimeMs: number;
  cases: Array<{
    caseId: string;
    caseTitle: string;
    apiCount: number;
    failedCount: number;
  }>;
  calls: ApiCallDetail[];
}

export interface CaseQualityAudit {
  apiCount: number;
  failedApiCount: number;
  consoleErrorCount: number;
  avgApiTimeMs: number;
  maxApiTimeMs: number;
  slowestApis: ApiCallRecord[];
  keyWriteApis: ApiCallRecord[];
  failedApis: ApiCallRecord[];
  consoleErrors: string[];
}

export interface CaseMilestoneSnapshot {
  label: string;
  routePath: string;
  offsetMs: number;
  snapshotName: string;
  pageId: string;
  traceZipUrl: string;
  viewport: {
    width: number;
    height: number;
  };
  fallbackImgUrl?: string;
}

export interface CaseFailureTimelineItem {
  text: string;
  status: 'passed' | 'failed';
  durationMs: number;
  location?: string;
}

export interface CaseFailurePageContext {
  url?: string;
  heading?: string;
  activeTab?: string;
  pageKindHint?: string;
  visibleButtons?: string[];
}

export interface CaseFailureDiagnosis {
  headline: string;
  category: string;
  expected: string;
  actual: string;
  timeline: CaseFailureTimelineItem[];
  pageContext?: CaseFailurePageContext;
  suggestions: string[];
  codeLocation?: {
    file: string;
    line: number;
    snippet?: string;
    callerFile?: string;
    callerLine?: number;
  };
  failureScreenshotUrl?: string;
}

export interface CaseBusinessDoc {
  isSetup: boolean;
  featureName: string;
  goal: string;
  objectives: string[];
  flowSteps: string[];
  verifiedChecks: Array<{
    text: string;
    status: 'passed' | 'failed';
  }>;
  audit?: CaseQualityAudit;
  milestones?: CaseMilestoneSnapshot[];
  failureDiagnosis?: CaseFailureDiagnosis;
}

export interface RunCaseResult {
  id: string;
  caseKey: string;
  projectName: string;
  file: string;
  sourceFile?: string;
  line: number;
  title: string;
  suitePath: string[];
  status: CaseStatus;
  durationMs: number;
  startedAt?: number;
  finishedAt?: number;
  errorMessage?: string;
  errorStack?: string;
  friendlyError?: string;
  annotations: CaseAnnotation[];
  attachments: CaseAttachment[];
  screenshots: CaseScreenshot[];
  tracePath?: string;
  steps: StepRecord[];
  logs: string[];
  isNewFailure?: boolean;
  businessDoc?: CaseBusinessDoc;
}

export interface ModuleBreakdown {
  moduleName: string;
  file: string;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  running: number;
}

export interface RunSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  running: number;
  remaining: number;
  passRate: number;
  durationMs: number;
  newFailures: number;
  conclusionText: string;
  copyableReportText: string;
  moduleBreakdown: ModuleBreakdown[];
}

export type RunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'stopped' | 'error';

export type TriggerSource = 'manual' | 'schedule' | 'rerun' | 'resume';

export interface TaskQueueItem {
  id: string;
  workspaceId: string;
  workspaceName: string;
  configFile: string;
  status: RunStatus;
  label?: string;
  envProfileName?: string;
  triggeredBy?: string;
  triggerSource?: TriggerSource;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number;
  queuePosition: number | null;
  total: number;
  completed: number;
  passed: number;
  failed: number;
  skipped: number;
  running: number;
  remaining: number;
  passRate: number;
  currentCaseKey?: string;
  currentCaseTitle?: string;
  currentStepTitle?: string;
}

export interface TestRunRecord {
  id: string;
  workspaceId: string;
  workspaceName: string;
  configFile: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number;
  envProfileId?: string;
  envProfileName?: string;
  triggeredBy?: string;
  triggerSource?: TriggerSource;
  artifactsCleanedAt?: string | null;
  options: RunOptions;
  cases: RunCaseResult[];
  summary: RunSummary;
  rawLogs: string[];
}

export interface RunListItem {
  id: string;
  workspaceId: string;
  workspaceName: string;
  configFile: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  passRate: number;
  newFailures: number;
  label?: string;
  envProfileName?: string;
  triggeredBy?: string;
  triggerSource?: TriggerSource;
  artifactsCleanedAt?: string | null;
}

export interface FsEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  hasPlaywrightConfig?: boolean;
}

export interface TraceFrameItem {
  index: number;
  sha1: string;
  wallTime: number;
  offsetMs: number;
  width: number;
  height: number;
  url: string;
}

export interface TraceSnapshotItem {
  index: number;
  snapshotName: string;
  pageId: string;
  wallTime: number;
  offsetMs: number;
  frameUrl: string;
  renderKey: string;
  viewport: {
    width: number;
    height: number;
  };
  point?: {
    x: number;
    y: number;
  };
}

export interface TraceFramesResponse {
  runId: string;
  caseId: string;
  startWallTime: number;
  endWallTime: number;
  durationMs: number;
  traceZipUrl?: string;
  hasDomViewer: boolean;
  frames: TraceFrameItem[];
  snapshots: TraceSnapshotItem[];
}

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
  disabled?: boolean;
  createdAt: string;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  user: AuthUser | null;
  usingDefaultAdmin?: boolean;
  defaultUsername?: string;
}

export interface EnvFileContentResponse {
  fileName: string;
  rawContent: string;
  vars: WorkspaceEnvVar[];
  exists: boolean;
}

export type WebhookProvider = 'feishu' | 'dingtalk' | 'wecom' | 'custom';

export interface NotificationWebhook {
  id: string;
  name: string;
  provider: WebhookProvider;
  url: string;
  secret?: string;
  notifyOn: 'all' | 'failed';
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledJob {
  id: string;
  workspaceId: string;
  workspaceName?: string;
  name: string;
  cronExpr: string;
  presetId: string;
  presetName?: string;
  envProfileId?: string;
  envProfileName?: string;
  headed: boolean;
  workers?: number;
  retries?: number;
  traceMode: 'on' | 'retain-on-failure' | 'off';
  enabled: boolean;
  webhookId?: string;
  lastRunAt: string | null;
  lastRunId: string | null;
  lastStatus: RunStatus | null;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RetentionPolicy {
  autoCleanEnabled: boolean;
  retentionDays: number;
  keepRecentRuns: number;
  lastCleanedAt?: string | null;
  lastFreedBytes?: number;
}

export interface DiskUsageSummary {
  totalBytes: number;
  runCountOnDisk: number;
  cleanedRunsCount: number;
  topRuns: Array<{
    runId: string;
    workspaceName: string;
    startedAt: string;
    bytes: number;
    label?: string;
  }>;
  policy: RetentionPolicy;
}

export interface RunDiffCaseItem {
  caseKey: string;
  title: string;
  file: string;
  projectName: string;
  baseStatus?: CaseStatus;
  compareStatus?: CaseStatus;
  baseDurationMs: number;
  compareDurationMs: number;
  deltaDurationMs: number;
  baseError?: string;
  compareError?: string;
  changeKind: 'regressed' | 'fixed' | 'still_failed' | 'still_passed' | 'added' | 'removed' | 'other';
}

export interface RunDiffResponse {
  baseRun: RunListItem;
  compareRun: RunListItem;
  summary: {
    regressed: number;
    fixed: number;
    stillFailed: number;
    stillPassed: number;
    added: number;
    removed: number;
    slowerCount: number;
    passRateDelta: number;
    durationDeltaMs: number;
  };
  cases: RunDiffCaseItem[];
}

export interface SystemDbInfo {
  engine: 'mysql';
  host: string;
  port: number;
  database: string;
  connected: boolean;
}

export interface ApiTokenItem {
  id: string;
  name: string;
  tokenPrefix: string;
  userId: string;
  username?: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface FlakyCaseItem {
  caseKey: string;
  title: string;
  file: string;
  workspaceId: string;
  workspaceName: string;
  totalRuns: number;
  failedRuns: number;
  passedRuns: number;
  flakyFlips: number;
  failureRate: number;
  avgDurationMs: number;
  lastStatus: CaseStatus;
  lastFailedRunId?: string;
  lastFailedAt?: string;
  lastError?: string;
}

export interface FlakyAnalyticsResponse {
  analyzedRuns: number;
  flakyCount: number;
  topFailingCount: number;
  items: FlakyCaseItem[];
}

export interface WsServerMessage {
  type: 'run:update' | 'run:log' | 'run:complete' | 'tasks:update';
  runId: string;
  workspaceId: string;
  payload: unknown;
}
