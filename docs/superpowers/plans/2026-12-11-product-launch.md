# Product Launch 实施计划

Spec: `docs/superpowers/specs/2026-12-11-product-launch-design.md`
Branch: `feature/product-launch`。只做到 dev(`egznnbjmicebbhwasloy`),prod 不动。

Owner 要求一口气做完,所以这份计划只列步骤与文件,不逐行贴代码。

## 1. 数据库

- `supabase/migration-2026-12-15-product-launch.sql`:capability helper、10 张表、
  stamp trigger、RLS、bucket `launch-files` 与 storage policy、全部 RPC、任务指派通知
  trigger、模板种子。可重复执行。
- `supabase/migration-2026-12-15-product-launch-cron.sql`:pg_cron `launch-daily`。
- `supabase/verify-2026-12-15-product-launch.sql`:回滚事务里走完整条流程 + 权限检查。
- 在 dev 执行并跑 verify。

## 2. 前端基础

- `src/shared/types/index.ts`:加 `manage_launches`(类型、列表、六个角色默认值)。
- `src/shared/lib/nav.ts` + `Sidebar.tsx`:Work → Product Launch(`view_team`),图标。
- `src/App.tsx`:三条路由。
- `src/features/launches/types.ts`、`logic.ts`(+ `logic.test.ts`)、`api.ts`。

## 3. 页面

- `Launches.tsx`(tab 外壳)、`PipelineTab.tsx`、`IdeasTab.tsx`、`TemplatesTab.tsx`
- `LaunchDetail.tsx` + 分区组件:`StageBar`、`TestingSection`、`TasksSection`、`ReviewSection`
- `MyLaunchTasks.tsx`、`TaskDrawer.tsx`(留言 + 附件,两处共用)、`FileList.tsx`
- 弹窗:`SlotsModal`、`IdeaModal`、`SelectIdeaModal`
- Profile 页顶部的 `MyLaunchTasksCard`

## 4. 验证

- `npm test`、`npm run build`(真实的 `tsc -b`)、`npm run lint`(只看新文件)。
- dev 浏览器:manager 走完整条流程;staff 看 `/launches/my-tasks`。
- 清掉 dev 上的测试数据,提交,推送分支,开 PR(不合并)。
