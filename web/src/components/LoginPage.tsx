import React, { useState } from 'react';
import {
  Layers,
  Lock,
  User,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type { AuthUser } from '@shared/types';
import { api } from '../api';

interface Props {
  usingDefaultAdmin?: boolean;
  defaultUsername?: string;
  onSuccess: (user: AuthUser) => void;
}

export const LoginPage: React.FC<Props> = ({
  usingDefaultAdmin = false,
  defaultUsername = 'admin',
  onSuccess,
}) => {
  const [username, setUsername] = useState(defaultUsername || 'admin');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('请输入账号和密码');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const { user } = await api.login({
        username: username.trim(),
        password,
        remember,
      });
      onSuccess(user);
    } catch (err) {
      setError((err as Error).message || '登录失败，请检查账号和密码');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      {/* Left System Identity Column */}
      <div className="hidden w-[44%] flex-col justify-between border-r border-slate-800/80 bg-slate-900/50 p-12 lg:flex">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-lg shadow-blue-600/20">
            <Layers className="h-5 w-5" />
          </span>
          <div>
            <div className="text-base font-bold tracking-tight text-slate-100">AI Test Studio</div>
            <div className="text-xs text-slate-400">自动化测试管理平台</div>
          </div>
        </div>

        <div className="max-w-md space-y-6">
          <h1 className="text-3xl font-bold leading-snug tracking-tight text-slate-50">
            多项目自动化测试、实时追踪与验收报告一体化平台
          </h1>
          <p className="text-sm leading-relaxed text-slate-400">
            统一管理多个 Playwright 项目目录与环境配置，按需勾选用例发起任务，实时观察中文执行步骤、高清 DOM 快照与接口灰盒审计。
          </p>

          <div className="space-y-3 border-t border-slate-800/80 pt-6 text-xs text-slate-300">
            <div className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
              <span>项目管理：集中接入本地测试目录、配置文件与 .env 环境编辑</span>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
              <span>测试任务：聚焦勾选范围，实时查看进行中、通过与失败用例</span>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>测试报告：自动沉淀历史趋势，一键导出中文 HTML / Markdown</span>
            </div>
          </div>
        </div>

        <div className="text-xs text-slate-500">
          AI Test Studio · 本地私有化测试平台
        </div>
      </div>

      {/* Right Login Form Column */}
      <div className="flex flex-1 flex-col items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm space-y-7">
          {/* Mobile Brand */}
          <div className="flex items-center gap-2.5 lg:hidden">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Layers className="h-4 w-4" />
            </span>
            <div>
              <div className="text-sm font-bold text-slate-100">AI Test Studio</div>
              <div className="text-[11px] text-slate-400">自动化测试管理平台</div>
            </div>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-xl font-bold tracking-tight text-slate-100">登录控制台</h2>
            <p className="text-xs text-slate-400">输入账号密码进入项目管理与测试任务工作台</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300" htmlFor="studio-username">
                账号
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                <input
                  id="studio-username"
                  autoFocus
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="请输入账号"
                  className="w-full rounded-lg border border-slate-700/90 bg-slate-900 py-2.5 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500/40"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300" htmlFor="studio-password">
                密码
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                <input
                  id="studio-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码"
                  className="w-full rounded-lg border border-slate-700/90 bg-slate-900 py-2.5 pl-9 pr-10 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500/40"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-2.5 rounded p-0.5 text-slate-500 hover:text-slate-300"
                  title={showPassword ? '隐藏密码' : '显示密码'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs">
              <label className="inline-flex cursor-pointer items-center gap-2 text-slate-400 hover:text-slate-300">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 accent-blue-600"
                />
                <span>14 天内保持登录</span>
              </label>
            </div>

            {error && (
              <div className="flex items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在验证...</span>
                </>
              ) : (
                <>
                  <span>登录进入平台</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          {usingDefaultAdmin && (
            <div className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-900/70 px-3.5 py-3 text-xs text-slate-400">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
              <div className="space-y-1">
                <div className="font-medium text-slate-300">初始管理员账号</div>
                <div>
                  账号：<code className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">{defaultUsername}</code>
                  <span className="mx-1.5 text-slate-600">|</span>
                  密码：<code className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">admin123</code>
                </div>
                <div className="text-[11px] text-slate-500">
                  登录后可在左下角账号菜单中随时修改密码。
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
