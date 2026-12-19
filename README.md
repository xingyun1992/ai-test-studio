<div align="center">

# AI Test Studio

**多项目 Playwright 自动化测试管理平台（MySQL + 实时监控 + 定时巡检 + 验收报告）**

账号权限登录 · 左菜单右工作台 · 在线读写 `.env` 与多环境方案 · 勾选范围实时追踪 · 原地断点续跑与失败复测 · 定时 Cron 巡检与群通知 · 报告对比与不稳定用例分析

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.5-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![MySQL](https://img.shields.io/badge/MySQL-8.0%2B-4479A1?logo=mysql&logoColor=white)](https://www.mysql.com/)
[![Playwright](https://img.shields.io/badge/Playwright-Compatible-2EAD33?logo=playwright&logoColor=white)](https://playwright.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-Personal%20Free%20%7C%20Commercial-blue.svg)](./LICENSE)

</div>

---

## ✨ 为什么做 AI Test Studio？

Playwright 原生能力非常强，但在真实团队协作中仍有几个痛点：

- **非研发同学上手门槛高**：需要记命令行、找文件路径、看英文底层 locator 日志；
- **多仓库/多环境切换繁琐**：不同项目各自散落，切换 `playwright*.config.ts` 或 `.env` 环境配置很麻烦；
- **测试报告难以直接对外交付**：发给产品、测试或客户时，缺少“测了什么目标、走了哪些业务步骤、接口是否异常、关键页面是否正常”的一站式中文验收视角。

**AI Test Studio** 是一个与具体业务测试仓库**完全解耦**的本地 Web 工作台：只需选择一个本地 Playwright 文件夹，即可自动扫描用例树、勾选/保存测试套餐、可视化执行并沉淀历史趋势，最终一键导出可直接发群的中文结论或单文件离线高清 HTML 报告。

---

## 📸 界面预览

### 1. 执行过程：实时中文步骤流 + 1440×900 高清矢量 DOM 回放
左侧按业务模块 / 文件分组展示用例树与常用「测试套餐」；右侧提供顶部胶片时间轴、执行前/中/后精准定位，以及与 Playwright 官方 Trace Viewer 同源的 **高清矢量 DOM 快照回放**（并支持一键唤起官方 Trace Viewer 深入排错）。

![执行过程与高清 DOM 回放](./docs/screenshots/01-execution-replay.png)

### 2. 本次测试目录与结论：一键复制发群
自动汇总业务用例通过率、模块覆盖、测试目标、验收标准、流程节点与核心检查点，点击 **「一键复制结论发群」** 即可直接粘贴到飞书 / 企微 / 钉钉群汇报。

![测试目录与自动中文结论](./docs/screenshots/02-summary-conclusion.png)

### 3. 测试结果与报告导出：质量门禁 + 灰盒接口审计
自动从 Playwright Trace 中解析全链路网络请求与前端控制台日志，统计 **后端接口调用次数 / HTTP≥400 异常接口 / 前端 Console 报错 / 最慢接口 Top 5**，支持一键导出包含 1440×900 高清关键画面截图的 **单文件离线中文 HTML 报告** 与 **Markdown 报告**。

![质量门禁与灰盒接口审计报告](./docs/screenshots/03-report-audit.png)

### 4. 历史测试记录：SQLite 本地沉淀与通过率趋势
所有测试记录自动保存在本地 SQLite 数据库中，支持可视化通过率趋势柱状图、版本备注标签、任意历史场次回放与报告再次导出，并自动标注 **较上次新增失败** 的回归用例。

![历史测试记录与趋势分析](./docs/screenshots/04-history-trend.png)

---

## 🚀 核心特性

| 能力模块 | 说明 |
| :--- | :--- |
| **多文件夹工作区 & Monorepo 兼容** | 支持系统原生弹窗或内置目录浏览器添加任意本地 Playwright 项目；自动向上解析 Monorepo 根目录依赖，并支持同一仓库多份 `playwright*.config.{ts,js,mjs,cjs}` 快速切换。 |
| **工作区环境变量托管** | 支持自动关联项目 `.env*` 文件、一键导入与表格/文本双模式编辑自定义 KV 变量，自动对 `PASSWORD` / `TOKEN` / `SECRET` 等敏感字段脱敏显示，仅存于本机数据库，不污染目标代码仓。 |
| **零侵入实时中文步骤** | 运行时动态挂载内置 `studio-reporter.cjs`，无需改动原仓库代码；自动将底层 Playwright 动作（导航、点击、输入、断言等）翻译为可读中文步骤；已写 `test.step('中文')` 与注释的用例自动呈现业务流程。 |
| **高清矢量 DOM 回放 & 胶片时间轴** | 复用目标项目内置 `playwright-core` Trace Viewer 渲染引擎，实现无压缩矢量 DOM 双缓冲无闪烁回放，支持键盘 `←` / `→` / `Space` 逐帧回放与步骤联动。 |
| **灰盒质量门禁与接口性能审计** | 自动统计页面 Console 报错与后端 JSON/API 请求耗时，高亮 `>500ms` 慢接口与 `HTTP >= 400` 异常请求，输出关键业务写接口链路。 |
| **一键导出离线高清报告** | 导出单文件离线中文 HTML（内嵌无头 Chromium 渲染的 1440×900 高清关键节点截图，双击即看、支持打印/转 PDF）或 Markdown 报告。 |
| **测试套餐 & 失败重跑** | 支持将高频回归用例保存为「测试套餐」一键勾选/执行，支持仅重跑上次失败用例。 |
| **账号登录与团队协作** | 内置账号密码登录、登录防爆破限流、成员管理（管理员/普通成员）与触发人留痕；支持本机与局域网模式（`0.0.0.0`），并支持 URL 路由直达与分享任务/报告链接。 |
| **MySQL 持久化 & 一键迁移** | 使用 `mysql2` 连接池与 MySQL 自动建库建表，大批量执行期间自动节流写入；提供 `npm run migrate:mysql` 从旧版 SQLite (`data/studio.db`) 一键无损迁移历史数据。 |
| **在线 `.env` 编辑 & 多环境方案** | 在项目页直接扫描、读取并在线修改保存本地 `.env*` 文件，同时支持多套环境方案（测试/预发/多租户）与覆盖变量，发起测试或定时巡检时一键下拉切换。 |
| **勾选范围实时监控 & 原地续跑/复测** | 左侧仅展示当前任务勾选的用例及「进行中 / 成功 / 失败 / 等待」状态，支持自动跟随与上下失败快速定位；断点续跑、重跑失败与单条复测均原地回写原任务，完整保留已通过用例的结果与报告。 |
| **定时巡检 & 飞书/钉钉/企微通知** | 内置 5 段 Cron 定时调度引擎，结合测试套餐自动巡检，结果自动推送飞书（含加签）、钉钉（含加签）、企业微信或自定义 Webhook。 |
| **报告横向对比 & 不稳定用例榜** | 支持任意两份历史报告 Diff（标出新增回归失败、已修复、耗时显著变慢），并提供「不稳定用例 / 失败热榜」自动识别高频抖动（Flaky）用例。 |
| **CI/CD API 令牌触发** | 支持在「系统管理」签发 `ats_...` API 令牌，通过 `POST /api/ci/trigger` 轻松接入 Jenkins / GitLab CI / GitHub Actions。 |
| **磁盘大文件自动治理** | 实时统计 Trace/截图磁盘占用 Top 10，支持配置保留天数与每项目最少保留次数自动清理大附件，同时完整保留 MySQL 报告与趋势数据。 |

---

## 🛠️ 快速开始

### 环境要求

- **Node.js >= 22.5**
- **MySQL 8.0+**（本机或局域网/远程 MySQL 服务，启动时会自动建库建表）
- 待测项目文件夹已安装 `@playwright/test`（或位于已安装 Playwright 的 Monorepo 下）

### 配置 MySQL（首次启动前）

复制根目录的 [`.env.example`](./.env.example) 为 `.env`，填写你的 MySQL 连接信息：

```env
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD=your_password
MYSQL_DATABASE=ai_test_studio
```

> 默认管理员账号：`admin` / `admin123`（可在登录后左下角修改密码，或通过 `.env` 的 `STUDIO_ADMIN_USER` / `STUDIO_ADMIN_PASSWORD` 指定）。
> 如之前使用过旧版 SQLite（`data/studio.db`），配置好 `.env` 后执行 `npm run migrate:mysql` 即可一键无损迁移全部项目、套餐与历史记录。

### 方式一：Windows 一键启动（推荐）

克隆仓库后，直接双击根目录的 [`start-studio.bat`](./start-studio.bat)：

```bash
git clone https://github.com/xingyun1992/ai-test-studio.git
```

脚本会自动完成依赖安装、前后端构建、拉起本地服务并打开浏览器 `http://127.0.0.1:9527`，启动时可选择：
1. **本机模式**（`127.0.0.1:9527`，默认）
2. **局域网协作模式**（`0.0.0.0:9527`，自动打印局域网访问地址）

### 方式二：命令行启动（Windows / macOS / Linux 通用）

```bash
git clone https://github.com/xingyun1992/ai-test-studio.git
cd ai-test-studio

# 安装依赖
npm install

# 构建前端与后端
npm run build

# 启动服务（默认 http://127.0.0.1:9527）
npm start
```

### 开发模式

```bash
# 终端 1：启动后端服务（热重载）
npm run dev:server

# 终端 2：启动前端 Vite 开发服务器（http://127.0.0.1:5173，已自动代理 /api 与 /ws）
npm run dev:web

# 类型检查
npm run typecheck
```

### 可选启动环境变量

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `STUDIO_HOST` | `127.0.0.1` | 监听地址，设为 `0.0.0.0` 开启局域网协作 |
| `STUDIO_PORT` | `9527` | 服务端口 |
| `STUDIO_DATA_DIR` | `./data` | 本地 SQLite 数据库与运行产物（Trace / 截图）存储目录 |
| `STUDIO_NO_OPEN` | `0` | 设为 `1` 时 `start-studio.bat` 不自动拉起浏览器 |

---

## 💡 进阶：解锁更丰富的业务验收报告（完全可选）

普通 Playwright 仓库**无需任何改造**即可直接使用全部功能。如果你的测试用例同时使用了以下标准 Playwright 语法，AI Test Studio 会自动提取并生成结构化的业务验收说明：

```ts
test('ORDER-01 创建并审核新订单', async ({ page }, testInfo) => {
  // 可选：通过标准 testInfo.annotations 声明业务目标、合格标准与验收项
  testInfo.annotations.push(
    { type: '测试目标', description: '验证管理员创建并自动审核订单的端到端闭环' },
    { type: '合格标准', description: '1. 表单校验正常 | 2. 提交后落库并展示已审核状态' },
    { type: '验收项：订单落库', description: '列表顶部可见新订单且金额计算准确' }
  );

  // 可选：使用中文 test.step 组织业务步骤，报告中会自动生成可视化流程链路
  await test.step('登录后台并进入订单管理', async () => {
    await page.goto('/login');
    // ...
  });
});
```

---

## 🏗️ 项目结构

```text
ai-test-studio/
├── reporter/
│   └── studio-reporter.cjs     # 零侵入 Playwright 自定义 Reporter（NDJSON 实时事件流）
├── server/
│   ├── index.ts                # Express 5 + WebSocket 服务、Trace Viewer 静态托管与导出 API
│   ├── db.ts                   # Node 内置 SQLite 持久化层（工作区 / 扫描缓存 / 运行记录 / 套餐）
│   └── services/
│       ├── playwright-scanner.ts   # 用例扫描、Monorepo 依赖探测与本地目录浏览
│       ├── playwright-runner.ts    # 用例执行调度、实时事件推流与产物归档
│       ├── step-translator.ts      # 底层 Playwright 动作中文翻译与友好错误归因
│       ├── trace-frames.ts         # Trace ZIP 录屏帧与 DOM 快照时间轴解析
│       ├── trace-audit.ts          # 灰盒网络接口审计、性能统计与智能关键节点抽取
│       ├── case-doc-extractor.ts   # 源码 JSDoc / 中文步骤 / Annotation 业务文档提取
│       ├── conclusion-builder.ts   # 自动中文测试结论与发群摘要生成
│       ├── report-exporter.ts      # 单文件离线高清 HTML（Chromium 矢量渲染）与 Markdown 导出
│       └── env-loader.ts           # 工作区 .env 文件解析与运行时环境合并注入
├── shared/
│   ├── types.ts                # 前后端共享 TypeScript 类型定义
│   └── env-utils.ts            # .env 解析、序列化与敏感 Key 识别工具
├── web/                        # React 19 + Vite 6 + Tailwind CSS v4 前端工作台
├── start-studio.bat            # Windows 一键启动脚本
└── LICENSE                     # 个人免费 / 商业授权双许可协议
```

---

## 📄 开源协议与商业授权（License）

本项目采用 **「个人免费 + 商业授权」双许可协议**，详见 [`LICENSE`](./LICENSE)：

- ✅ **个人免费**：个人开发者、学习、学术研究及非商业开源项目可免费使用、修改与分发（须保留原始版权声明与本项目链接）。
- 💼 **商业授权**：任何企业、公司或盈利性组织在内部研发/测试/CI 流程中使用本软件，或将其集成到商业产品、提供 SaaS/外包/托管等商业服务，请事先联系作者获取书面商业授权。

> 商业授权咨询或问题反馈，欢迎通过 GitHub Issues 联系：[https://github.com/xingyun1992/ai-test-studio/issues](https://github.com/xingyun1992/ai-test-studio/issues)
