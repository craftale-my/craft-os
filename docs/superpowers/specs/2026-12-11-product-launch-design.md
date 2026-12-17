# Product Launch 设计

Status: Approved by owner 2026-12-11(对话中逐项确认;owner 要求直接做到底)
Date: 2026-12-11
Base branch: `origin/main`(17821c8)
Work branch: `feature/product-launch`(worktree `.claude/worktrees/product-launch`)

## 背景

公司每 6 周推出一款新品,品类是甜品、饮料、食物。现在这个流程靠会议和聊天记录推进,
没有一个地方能回答「下一档推什么、现在卡在哪、谁该做什么」。

Owner 给出的流程:

1. Market Research
2. Discussion:在 Product & Marketing 会议上讨论
3. Approval
4. Development:做出产品并 Testing,不通过就调整,直到 Approve
5. 准备上市,两队并行
   - Operation:SOP、Training、采购 Ingredient、上传各 Channel(含 POS)、Product Costing 及 Info
   - Marketing:Product Photo、Marketing Content / Video Shoot、Menu 设计、Poster、KOL
6. Review Meeting:Campaign 结束(6 周后)复盘并出 Report

本设计在 Work 模块下新增独立的 **Product Launch**,不依赖也不改动现有 Tasks / Projects。

## 与 owner 确认的决策

| 问题 | 决定 |
|---|---|
| 形态 | 独立模块,有自己的阶段、审批、任务、报告 |
| 使用者 | 管理层(`view_team`)+ 被指派任务的人;一线员工只看到指派给自己的任务 |
| 审批人 | 两个关卡分开指定(立项、Testing),每款新品可改 |
| Testing 记录 | 每一轮:结果 + 照片 + 意见,保留全部历史 |
| 准备任务 | 模板 + 可调整;期限按上市日期倒推;模板由有 `manage_launches` 的人维护 |
| Review | 自动从 POS 带出销量、营业额、毛利;POS 未接上时手动填并标明来源;记录去留决定 |
| Research / Discussion | 候选池:平时累积点子,会议上挑一款放入档期 |
| 6 周节奏 | 固定档期,每 6 周一格,日期可手动挪 |

## 我代为决定的小事(owner 不在,按「小事自己定」处理)

| 事项 | 决定 | 理由 |
|---|---|---|
| 一线员工的入口 | 不加侧栏项;通知铃铛直达 `/launches/my-tasks`,Profile 页顶部在有未完成任务时显示一张卡 | 店员侧栏正好 9 页(`FLAT_NAV_MAX`),再加一页会多出一层模块切换器;绝大多数店员平时没有新品任务 |
| 立项被拒 | Launch 标为 `cancelled` 留作记录,候选回到 `open`,档期空出 | 候选可以下一轮再议,拒绝理由不丢 |
| 同时只有一轮 Testing 待审 | 上一轮未决定前不能提交下一轮 | 避免审批人不知道该看哪一轮 |
| 谁能提交 Testing 轮次 | 任何管理层 | 研发的人不一定有 `manage_launches` |
| 谁能替审批人按 | Owner 可以代批两个关卡 | 审批人休假时流程不卡死 |
| 毛利可见范围 | 只有 `manage_launches` 的人看得到成本和毛利 | 成本在别处由 `manage_procurement` 把关,这两组默认角色重合(owner / admin / manager) |
| 毛利算法 | 销量 × 各 variant 配方的标准成本,不含 add-on | Menu Costing 的 variant 成本是现成口径;配方不全时毛利显示为未知,不给假数字 |
| Review 销量范围 | 所有门店,从实际上市日起 42 天(营业日 06:00 切日) | 与 POS Reports 同一口径 |
| 进入 Review | 每天一次的排程把上市满 42 天的 Launch 推进到 `review` 并通知 | Owner 要求系统提醒 |
| 任务逾期通知 | 每项任务只通知一次(到期次日) | 每天重复提醒会被无视 |
| 附件 | 一个私有 bucket `launch-files`,经 signed URL 读取 | 新品上市前要保密,不能像 `task-attachments` 那样公开 |
| 档期生成 | 给定首个上市日期和数量,每 42 天一档;不自动无限延伸 | 明确、可预期;年底再生成下一年 |

## 一、权限

新增 capability `manage_launches`:建档期、把候选放入档期、改审批人、改模板、Go live、
填 Review、关闭。默认 owner / admin / manager 为 true,其余 false。加入 `Capability`、
`CAPABILITIES`、`DEFAULT_SYSTEM_ROLE_CAPS` 三处,Settings → System Roles 自动出现。

| 身份 | 能做什么 |
|---|---|
| `manage_launches` | 全部 |
| 管理层(`view_team`) | 看全部;提候选、改自己的候选;提交 Testing 轮次;勾选 / 留言 / 上传任何任务;增改任务 |
| 该 Launch 的 Lead | 额外可以 Go live、填 Review |
| 审批人 | 在自己的关卡批准或退回 |
| 被指派任务的一线员工 | 只读得到指派给自己的任务(连同新品名与上市日期),可勾选、留言、上传 |

SQL 侧:`has_launch_cap(p_cap)`(同 `has_calendar_cap` 的形状)与 `launch_is_member()`
(在职且 `has_task_cap('view_team')`)。RLS 是安全边界,前端的 `can()` 只是界面门禁。

## 二、数据

全部新表,前缀 `launch_`。

| 表 | 用途 | 要点 |
|---|---|---|
| `launch_settings` | 单行设定 | 默认立项审批人、默认 Testing 审批人 |
| `launch_slots` | 档期 | `launch_date` 唯一;`note` |
| `launch_ideas` | 候选池 | `title`、`category`(dessert / drink / food)、`notes`、`status`(open / selected / dropped)、`proposed_by` |
| `launches` | 一款进入流程的新品 | `slot_id`、`idea_id`、`name`、`category`、`stage`、`discussion_notes`、`lead_id`、两位审批人、立项决定(人、时间、意见)、`launched_on`、`menu_product_id` |
| `launch_test_rounds` | Testing 轮次 | `round_no`、`notes`、`result`(pending / passed / failed)、`feedback`、决定人与时间 |
| `launch_task_templates` | 任务模板 | `team`(operation / marketing)、`title`、`days_before`、`default_assignee_id`、`position`、`is_active` |
| `launch_tasks` | 准备任务 | `team`、`title`、`notes`、`assigned_to`、`due_date`、`done`、`done_at`、`done_by`、`position`、`overdue_notified_at` |
| `launch_task_comments` | 任务留言 | |
| `launch_files` | 附件纪录 | `owner_kind`(idea / test_round / task / review)、`owner_id`、`storage_path`、档名等 |
| `launch_reviews` | Review 报告,每个 Launch 一行 | 销量、营业额、成本、`sales_source`(manual / pos)、统计区间、三段文字、`decision`(permanent / retire / extend)、决定人 |

`launches.stage`:`approval → development → preparation → live → review → closed`,另有
`cancelled`。一个档期同时只能有一个未取消的 Launch(partial unique index)。

模板的初始内容是 owner 列的 10 项,倒推天数是我给的起步值,可在 Templates 页改:

| Team | Task | 上市前天数 |
|---|---|---|
| Operation | Write the SOP | 14 |
| Operation | Train the outlet teams | 7 |
| Operation | Order the ingredients | 10 |
| Operation | Add to POS and delivery channels | 3 |
| Operation | Finish product costing and info | 14 |
| Marketing | Product photo | 14 |
| Marketing | Marketing content and video shoot | 10 |
| Marketing | Menu design | 10 |
| Marketing | Poster | 7 |
| Marketing | Contact KOLs | 14 |

## 三、流程与写入口

阶段变化一律走 security definer RPC:它们检查身份、改阶段、写通知,三件事在同一个
事务里。表上的直接写入只留给不改变阶段的编辑。

| RPC | 谁 | 做什么 |
|---|---|---|
| `launch_generate_slots(first, count)` | manage | 每 42 天一档,已存在的日期跳过 |
| `launch_move_slot(slot, new_date, shift_tasks)` | manage | 改档期日期;`shift_tasks` 为真时未完成任务的期限同步顺移 |
| `launch_select_idea(idea, slot, …)` | manage | 建 Launch(`approval`),候选标 `selected`,通知立项审批人 |
| `launch_decide_concept(launch, approve, note)` | 立项审批人 / owner | 通过 → `development`;退回 → `cancelled`,候选回 `open`;通知 Lead |
| `launch_add_test_round(launch, notes)` | 管理层 | 新一轮(pending),通知 Testing 审批人 |
| `launch_decide_test(round, pass, feedback)` | Testing 审批人 / owner | 不通过 → 留在 `development`;通过 → `preparation` 并按模板生成任务;通知 Lead |
| `launch_go_live(launch, date)` | manage / Lead | → `live`,记 `launched_on` |
| `launch_sales(launch)` | 管理层 | 读 POS:销量、营业额;有 `manage_launches` 时加上成本 |
| `launch_close(launch, decision)` | manage | 写去留决定,→ `closed` |
| `launch_task_set_done(task, done)` | 管理层 / 被指派人 | 勾选 |
| `my_launch_tasks()` | 任何在职员工 | 指派给自己的任务 + 新品名 + 上市日期 |
| `launch_daily()` | pg_cron,每天 04:10 MYT | 上市满 42 天 → `review` 并通知;到期未完成的任务通知一次 |

任务被指派(新增或改人)时由 trigger 通知被指派人,链接到 `/launches/my-tasks`。

Review 报告的文字与数字直接写 `launch_reviews`(RLS:manage 或 Lead)。按 **Pull from POS**
时前端调用 `launch_sales` 并把结果连同 `sales_source = 'pos'` 存下;手改数字则存成
`manual`。新品要先关联一个 POS 菜单项(`menu_product_id`)才能拉数。

## 四、页面

路由都在 `/launches` 下。侧栏 Work → **Product Launch**(`view_team`)。

- **`/launches`**,三个 tab
  - **Pipeline**:按日期列出档期,每格显示新品名、品类、阶段、任务进度;落后时标红
    (见下);空档显示 `No product yet` 与 `Choose an idea`。顶部 `Add slots`。
  - **Ideas**:候选卡片,可按品类筛选;`Add idea`;候选详情里有笔记与附件。
  - **Templates**(只有 `manage_launches`):任务模板与两位默认审批人。
- **`/launches/:id`**:阶段进度条 + 分区:Overview(Lead、审批人、讨论结论、关联的
  POS 菜单项)、Approval、Testing(各轮,含照片)、Tasks(Operation / Marketing 两组清单)、
  Review。每个分区只在流程走到时出现可操作的按钮。
- **`/launches/my-tasks`**:任何员工;自己被指派的任务,按期限排序,可勾选、留言、上传。

「落后」的定义(纯函数,有单测):

| 阶段 | 落后条件 |
|---|---|
| 空档 | 距上市不足 42 天还没有新品 |
| `approval` | 距上市不足 35 天 |
| `development` | 距上市不足 21 天 |
| `preparation` | 有任务过期未完成,或已过上市日还没 Go live |
| `review` | 进入 Review 超过 14 天未关闭 |

## 五、通知

沿用 `notifications` 表(`subject_staff_id` / `subject_date` 留 null,不互相顶掉)。

| event_type | 给谁 | 何时 |
|---|---|---|
| `launch_approval_requested` | 立项审批人 | 候选放入档期 |
| `launch_concept_decided` | Lead | 立项通过或退回 |
| `launch_test_requested` | Testing 审批人 | 提交一轮 Testing |
| `launch_test_decided` | Lead | 一轮 Testing 有结果 |
| `launch_task_assigned` | 被指派人 | 任务被指派 |
| `launch_task_overdue` | 被指派人 + Lead | 任务过期(一次) |
| `launch_review_due` | Lead + 有 `manage_launches` 的人 | 上市满 42 天 |

操作人自己不通知自己。

## 六、这一版不做

- 自动在 Calendar 建会议;SOP 关联 Handbook;采购关联 Procurement;自动在 POS 建菜单项。
  这些先由任务提醒人去做。
- Testing 评分表、品类轮替规则、多人会签。
- Feedme 销量导入(Feedme 没有 API);POS 上线前销量手动填。
- Add-on 成本计入毛利。

## 七、测试

- 纯逻辑单测:档期日期生成、任务期限倒推与顺移、落后判定、Review 到期日、毛利计算。
- SQL verify 脚本(`verify-…-product-launch.sql`):用 dev 的测试账号在一个回滚的事务里
  走完整条流程,并检查一线员工读不到 `launches`、读不到别人的任务。
- 浏览器在 dev 上走一遍:manager 建档期 → 候选 → 审批 → Testing → 任务 → Go live →
  Review;staff 账号看 `/launches/my-tasks`。

## 八、上线顺序(这次只做到 dev)

1. dev:SQL → 验证 → 浏览器检查。**本次完成到这里。**
2. prod(等 owner):SQL(含 bucket 与 cron)→ 合并 PR → 确认 Vercel 部署。
