# CET-6 Tracker

个人六级纸背复习网站。使用 React、TypeScript、Vite、Supabase 和 GitHub Pages。

## 即刻开始

1. 打开已部署的页面，或在本项目执行 `npm ci` 和 `npm run dev`。
2. 同时选择压缩包里的 `cet6.json` 和 `writing_additions.json`。两份原始文件也在本机的 `private-materials/`。
3. 从「今日学习」开始，或在打印中心选择日期和版式后生成预览。选择「独立参考答案」会沿用同一试卷的题序。系统打印对话框可另存 PDF。

本地模式通过 IndexedDB 保存题库与记录。浏览器清理站点数据会清除本地记录，可在设置导出 JSON 备份。开通同步后，可从设置将本浏览器在未登录时记录的进度合并到当前账号。旧版 `study.html` 的复习记录需要原浏览器导出才能迁移。

## 启用跨设备同步

1. 在 [Supabase 控制台](https://supabase.com/dashboard/projects) 创建独立的 Free 项目。打开 SQL Editor，执行 [数据库初始化 SQL](supabase/migrations/20261127000000_init.sql)。
2. 在 Authentication → Users 创建一个邮箱与密码账号，并确认该邮箱。可关闭项目的公开注册。网站使用管理员预先创建的账号。
3. 在 GitHub 仓库的 Settings → Secrets and variables → Actions → Variables 添加 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_PUBLISHABLE_KEY`。本地开发时可将同名变量放在 `.env.local`。仅使用项目的 Publishable Key。
4. 在 Settings → Pages 选择 GitHub Actions，运行 Deploy CET-6 Tracker。Pages 站点的构建产物只包含界面代码。访问范围由 Supabase 身份认证与 RLS 控制。
5. 登录网站，在设置同时选取两份原始 JSON。应用会上传至当前账号目录，另一设备登录后可读取。按需在设置填入个人 Collegiate API Key，它仅保存在本次页面内存。
6. 用两个浏览器登录同一账号验证合并。用另一测试账号确认学习记录和私有题库无法跨账号读取。

词卡与模块记录按事件保存，设备重试以同一事件 ID 去重。重新连接时先读取已有云记录，再上传本机待同步事件。按学习时取得的时间与事件 ID 重放。首次计划使用日期作为共享 ID，跨设备首次创建以云端首个写入为准，冲突的离线卡合并进当前初版计划。手动调整会生成新版本。已打开的页面支持离线记录，完整离线重启依赖浏览器是否仍有页面资源缓存。

## 验证命令

`npm test` 运行日程、复习和合并逻辑测试。将原始包在本地解压到 `private-materials/` 后，可运行 `npm run verify:materials` 核对 ID、数量、双语内容和题源。用 `npm run build` 和 `npm run verify:dist` 检查生产构建。

浏览器验收脚本通过 `CET6_PLAYWRIGHT_PACKAGE` 读取本机 Playwright，`CET6_CHROMIUM` 可指定 Chromium。同步脚本用 `VITE_SUPABASE_URL=https://cet6-test.invalid` 和测试用 Publishable Key 构建到 `test-results/cloud-dist`，再运行 `node tests/cloud-browser.mjs`。本地 RLS 验证可用 `CET6_PGLITE_PACKAGE` 指向本机 PGlite 后执行 `node tests/rls.mjs`。

资料仅供个人复习。原始培训资料及其衍生文件须保存在私人账户下。`private-materials/`、`.env.local` 和生成的测试打印件均不纳入公开仓库。
