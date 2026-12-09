#!/usr/bin/env python3
"""Builds supabase/seed-2026-12-10-handbook-hr-sops.sql: the HR SOPs, one article each,
in Chinese and English, in the same six-part shape as the outlet SOPs.

Every step names the Craft OS page and button as the app shows them, and every
number is one the app enforces. Where the app has no rule, the article says so
under "To confirm" rather than inventing a policy.

Edit the text here and re-run; the SQL is generated and only inserts articles
that are not there yet.
"""
import importlib.util
import os

HERE = os.path.dirname(__file__)
spec = importlib.util.spec_from_file_location('sops', os.path.join(HERE, 'handbook-sops.py'))
sops = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sops)

A = []
REFRESH = {2, 5, 15, 16}   # see main(): rewritten in place on the 2026-12-10 refresh
REFRESH_2 = {5}            # rewritten again on the 2026-12-11 refresh


def art(n, audience, zh, en):
    A.append(dict(n=n, cat='HR', audience=audience, image=None, zh=zh, en=en))


# ------------------------------------------------------------------ for every staff member
art(1, 'all',
    zh=dict(title='新员工：账号与个人资料', why='没有账号就不能打卡、看班表和请假。资料不齐，HR 无法为你办理薪资和法定缴纳。',
            who='新员工本人；主管或经理批准账号。', freq='入职第一天。',
            steps=['打开 Craft OS 登录页，点 Request an Account。',
                   '填写 Full Name 和 Email（必填），再选 Branch、Department 和 Employment Type。',
                   '等主管或经理批准。批准后他会给你一个临时密码。',
                   '用临时密码登录，按提示走完三步：Welcome、Your Info、Confirm。',
                   '在 Your Info 填写：姓名、IC 号码、地址、性别、出生日期、联系电话、工作经验、学历。',
                   '登录后到 Profile 修改密码。'],
            extra=('谁能看到你的私人资料', ['IC 号码、出生日期、电话和地址只有你本人、经理和 HR 看得到。', '主管和其他同事看不到。']),
            records=['Craft OS 里的个人资料'],
            notes=['入职要交哪些文件（IC 副本、银行账号、EPF 号码等）以及交给谁。系统目前没有上传文件的地方。']),
    en=dict(title='New staff: your account and profile', why='Without an account you cannot clock in, see the roster or apply for leave. Without your details, HR cannot set up your pay and statutory contributions.',
            who='The new staff member. A supervisor or manager approves the account.', freq='On your first day.',
            steps=['Open the Craft OS sign-in page and tap Request an Account.',
                   'Enter your Full Name and Email (required), then choose your Branch, Department and Employment Type.',
                   'Wait for a supervisor or manager to approve. They will give you a temporary password.',
                   'Sign in with it and complete the three steps: Welcome, Your Info, Confirm.',
                   'Under Your Info, enter your name, IC number, address, gender, date of birth, contact number, working experience and education.',
                   'Once signed in, change your password under Profile.'],
            extra=('Who can see your private details', ['Your IC number, date of birth, phone and address are visible only to you, managers and HR.', 'Supervisors and other colleagues cannot see them.']),
            records=['Your profile in Craft OS'],
            notes=['Which documents to hand in when joining (IC copy, bank account, EPF number and so on), and to whom. The app has nowhere to upload them yet.']))

art(2, 'all',
    zh=dict(title='打卡上下班', why='薪资、迟到记录和公共假期补假都按打卡记录计算。没打卡的班会被系统记为缺勤。',
            who='每一位员工。', freq='每次上班、休息和下班。',
            steps=['到店后打开侧栏的 Attendance，点 Clock In。',
                   '允许 Craft OS 读取位置。你必须在本店 100 米范围内，否则无法打卡。',
                   '点 Open Camera 自拍，再点 Confirm。照片上会印上日期和时间。',
                   '休息时点 Break 1 Clock-Out，回来时点 Break 1 Clock-In。休息超时会被标出来。',
                   '下班时点 Clock Out，同样需要位置和自拍。'],
            extra=('常见情况', ['显示离店太远：走到店内再试。系统没有例外通道。',
                          '显示本店没有设置打卡位置，或位置权限被拒：马上告诉经理。',
                          '夜班过了午夜：在同一页打卡下班，系统会算在前一天。新的一天从早上 6 点开始。',
                          '忘记打卡或记录有错：你不能自己改，当天告诉经理，由他更正。',
                          '忘记打卡下班：班次结束 3 小时后系统会通知你和主管。把实际离开的时间告诉主管，由他补上。系统不会替你填时间。']),
            records=['Attendance 页里的打卡记录'],
            notes=['最早可以提前多久打卡上班。']),
    en=dict(title='Clocking in and out', why='Pay, lateness records and public holiday credits are all worked out from your clock records. A shift with no clock-in is marked absent by the system.',
            who='Every staff member.', freq='Every shift: at the start, at breaks and at the end.',
            steps=['When you arrive, open Attendance in the side menu and tap Clock In.',
                   'Allow Craft OS to read your location. You must be within 100 metres of the outlet, or you cannot clock in.',
                   'Tap Open Camera, take a selfie, then tap Confirm. The date and time are printed on the photo.',
                   'For a break, tap Break 1 Clock-Out, and Break 1 Clock-In when you return. A break that runs over is flagged.',
                   'At the end of the shift tap Clock Out. It needs your location and a selfie too.'],
            extra=('Common situations', ['It says you are too far away: walk into the outlet and try again. There is no override.',
                                         'It says the outlet has no clock-in location, or location access is denied: tell the manager at once.',
                                         'A night shift that runs past midnight: clock out on the same page and it counts for the day before. A new day opens at 6:00 am.',
                                         'You forgot to clock, or a record is wrong: you cannot change it yourself. Tell the manager the same day so they can correct it.',
                                         'You forgot to clock out: 3 hours after the shift ends, the app notifies you and your supervisor. Tell your supervisor the time you actually left so they can enter it. The app never fills in a time for you.']),
            records=['Your clock records on the Attendance page'],
            notes=['How early before a shift you may clock in.']))

art(3, 'all',
    zh=dict(title='迟到与缺勤', why='迟到一分钟也算迟到，系统没有宽限时间。迟到次数会计入每月考核的出勤分。',
            who='每一位员工。', freq='每次迟到或不能来上班时。',
            steps=['知道会迟到或来不了，开工前先打电话或发信息给主管。',
                   '到店后照常 Clock In。迟到时系统会弹出窗口，不能跳过。',
                   '选一个原因：Traffic jam、Transport breakdown、Medical、Work errand、Personal emergency 或 Other。',
                   '迟到超过 15 分钟，还要写一段说明。',
                   '提交后原因不能再改。系统会通知你和你的主管。',
                   '如果迟到有正当理由，请主管或经理在考勤表上点 Excuse。'],
            extra=('系统怎么算', ['迟到：打卡时间晚于班次开始时间，哪怕 1 分钟。',
                            '缺勤：班次结束时还没有打卡记录，系统自动记为缺勤，并标上 Auto。',
                            '已批准的假期会显示为请假，不算缺勤。',
                            '每月考核的出勤分从 100 分起，每个未豁免的迟到日扣 10 分。']),
            records=['迟到原因（在打卡记录里）'],
            notes=['迟到或缺勤是否扣薪、怎么扣。系统没有这条规则。', '多少次迟到或无故缺勤会发警告信。系统没有警告信功能。']),
    en=dict(title='Lateness and absence', why='One minute late is late. The system has no grace period. Late days count against the attendance part of your monthly review.',
            who='Every staff member.', freq='Each time you are late or cannot come to work.',
            steps=['If you know you will be late or cannot come, phone or message your supervisor before the shift starts.',
                   'Clock In as usual when you arrive. If you are late, a dialog opens that cannot be skipped.',
                   'Pick a reason: Traffic jam, Transport breakdown, Medical, Work errand, Personal emergency or Other.',
                   'If you are more than 15 minutes late, you must also write an explanation.',
                   'Once submitted, the reason cannot be changed. The system notifies you and your supervisor.',
                   'If you had good cause, ask your supervisor or manager to tap Excuse on the attendance roster.'],
            extra=('How the system counts', ['Late: you clock in after the shift start time, even by 1 minute.',
                                             'Absent: the shift has ended with no clock record. The system marks it absent, with an Auto badge.',
                                             'Approved leave shows as on leave, not absent.',
                                             'The attendance score in the monthly review starts at 100 and loses 10 for each late day that is not excused.']),
            records=['The late reason, kept with the clock record'],
            notes=['Whether pay is deducted for lateness or absence, and how. The app has no such rule.', 'How many late days or unexplained absences lead to a warning letter. The app has no warning letter feature.']))

art(4, 'all',
    zh=dict(title='班表与休息日', why='班表决定你哪天上班、几点上班。迟到和缺勤都按班表计算。',
            who='主管或经理排班；每位员工自己查看。', freq='每周查看一次；班表有变动时再看。',
            steps=['打开侧栏的 Schedule，在 My Upcoming Schedule 看未来 28 天的安排。',
                   '每一天都会显示班次、Rest Day 或假期。显示红色 Not set 表示还没排，提醒主管。',
                   '每周（星期一到星期日）有一天 Rest Day。',
                   '想换班或换休息日，直接找主管。系统里没有员工自己申请换班的功能。',
                   '主管可以申请把你这一周的休息日移到下一周，需要经理批准。'],
            records=['Schedule 页里的班表'],
            notes=['班表最迟提前几天排好。', '换班要提前多久告诉主管。']),
    en=dict(title='Your roster and Rest Day', why='The roster decides which days you work and when you start. Lateness and absence are measured against it.',
            who='A supervisor or manager writes the roster. Each staff member checks their own.', freq='Check once a week, and again when the roster changes.',
            steps=['Open Schedule in the side menu. My Upcoming Schedule shows the next 28 days.',
                   'Every day shows a shift, a Rest Day or leave. A red Not set means the day has not been rostered. Remind your supervisor.',
                   'You have one Rest Day each week (Monday to Sunday).',
                   'To change a shift or your rest day, speak to your supervisor. Staff cannot request a swap in the app.',
                   'A supervisor can ask to move your rest day from this week to next week. A manager must approve it.'],
            records=['The roster on the Schedule page'],
            notes=['How many days ahead the roster must be ready.', 'How much notice to give your supervisor for a change.']))

art(5, 'all',
    zh=dict(title='请假', why='没有批准的假期，没来上班就是缺勤。在系统里申请，才有记录，也才会正确扣减假期余额。',
            who='员工本人申请；主管或经理批准。', freq='每次需要请假时。',
            table=(['假期类型', '系统里的规则'],
                   [['Annual Leave（年假）', '转正后才开始累积，每满一个月累积全年天数的十二分之一。全年天数按年资：未满 2 年 8 天，满 2 年 12 天，满 5 年 16 天。每年 1 月 1 日，余额超过结转上限的部分作废。'],
                    ['Medical Leave（病假）', '按年资：未满 2 年 14 天，满 2 年 18 天，满 5 年 22 天。必须上传 MC。'],
                    ['Emergency Leave（紧急事假）', '来不及提前申请的急事。必须写清楚原因。批准后从年假余额里扣；年假不够的天数算无薪假。'],
                    ['PH Replacement（公共假期补假）', '用你的补假额度，见《公共假期与补假》。'],
                    ['Unpaid Leave（无薪假）', '没有额度上限，由经理决定是否批准。'],
                    ['Maternity / Paternity Leave（产假 / 陪产假）', '产假每次申请最多 98 天，陪产假最多 7 天，由经理批准。']]),
            steps=['打开侧栏的 Leave，查看你的余额。',
                   '点 + Apply Leave。',
                   '选 Leave Type，填 Start Date、End Date 和 Reason。年假、紧急事假和无薪假可以在 Length 选半天（上午或下午）。',
                   '病假必须在 Attachment 上传 MC，否则不能提交。',
                   '点 Submit Request。状态显示为 pending。',
                   '提交后系统会通知你的主管和分店经理。批准或拒绝后你会收到通知。',
                   '批准前想取消，点 Cancel。批准后要改，找主管。'],
            extra=('要知道的事', ['天数按日历日计算，头尾两天都算。', '半天假算 0.5 天。请半天假那天照常打卡上班。', '你上传的 MC 只有你本人和审批的主管、经理能打开。', '年假和补假不能超过可用余额，待批的申请已经先扣掉。', '突然生病：开工前先通知主管，当天或隔天补交申请和 MC。']),
            records=['Leave 页里的申请记录和 MC'],
            notes=['年假要提前几天申请。',
                   '紧急事假一年最多几天。']),
    en=dict(title='Applying for leave', why='A day off without approved leave is an absence. Applying in the app creates the record and deducts the right balance.',
            who='The staff member applies. A supervisor or manager approves.', freq='Each time you need leave.',
            table=(['Leave type', 'The rule in the app'],
                   [['Annual Leave', 'Accrues only after confirmation: one twelfth of the yearly days for each completed month. Yearly days follow length of service: 8 under 2 years, 12 from 2 years, 16 from 5 years. On 1 January, any balance above the carryover cap is forfeited.'],
                    ['Medical Leave', 'By length of service: 14 days under 2 years, 18 from 2 years, 22 from 5 years. An MC must be uploaded.'],
                    ['Emergency Leave', 'For urgent matters you could not apply for ahead. A clear reason is required. Once approved it is taken out of your annual leave; days your balance cannot cover are unpaid.'],
                    ['PH Replacement', 'Uses your PH credits. See "Public holidays and PH Replacement".'],
                    ['Unpaid Leave', 'No limit in the app. The manager decides.'],
                    ['Maternity / Paternity Leave', 'Up to 98 days per request for maternity leave and 7 for paternity leave. The manager approves.']]),
            steps=['Open Leave in the side menu and check your balance.',
                   'Tap + Apply Leave.',
                   'Choose the Leave Type and enter the Start Date, End Date and Reason. For annual, emergency and unpaid leave you can pick a half day (morning or afternoon) under Length.',
                   'For medical leave, upload the MC under Attachment. You cannot submit without it.',
                   'Tap Submit Request. The status shows pending.',
                   'The app notifies your supervisor and the outlet managers. You are notified when it is approved or rejected.',
                   'To withdraw before it is approved, tap Cancel. After approval, speak to your supervisor.'],
            extra=('Good to know', ['Days are calendar days, counting the first and the last.', 'A half day counts as 0.5 day. Clock in as usual on a half-day leave.', 'Only you and the supervisors and managers who approve leave can open your MC.', 'Annual leave and PH Replacement cannot exceed your available balance. Pending requests are already subtracted.', 'If you fall sick suddenly: tell your supervisor before the shift, then submit the request and MC that day or the next.']),
            records=['Your requests and MCs on the Leave page'],
            notes=['How many days of notice annual leave needs.',
                   'The yearly limit for Emergency Leave.']))

art(6, 'all',
    zh=dict(title='公共假期与补假', why='店在公共假期照常营业。你在公假上班，或公假刚好是你的休息日，公司还你一天补假。补假 3 个月不用就过期。',
            who='系统自动发放；员工自己留意到期日；主管排补假。', freq='每个公共假期之后。',
            steps=['公假当天有上班的人照常打卡。没打卡就拿不到补假额度。',
                   '第二天早上，系统自动给你 1 个 PH Replacement 额度。',
                   '公假刚好是你的 Rest Day，也会得到 1 个额度。',
                   '打开侧栏的 Leave 查看额度和到期日。少于 30 天会出现警告标志。',
                   '要用补假：点 + Apply Leave，Leave Type 选 PH Replacement；或请主管直接在班表上排 Public Holiday Replacement。',
                   '额度从公假当天起 3 个月内有效，过期自动作废。'],
            extra=('要知道的事', ['每个公假最多 1 个额度。', '各分店的公假日历可能不同，以本店的为准。', '先到期的额度会先被用掉。', '额度不对，找经理。只有经理可以移除额度，而且必须写原因。']),
            records=['Leave 页里的补假额度'],
            notes=['公假上班的薪资怎么算。系统只给补假，没有加薪规则。']),
    en=dict(title='Public holidays and PH Replacement', why='The outlets open on public holidays. If you work on one, or it falls on your rest day, the company gives you a day back. An unused day expires after 3 months.',
            who='The system grants credits. Each staff member watches the expiry dates. The supervisor rosters the day off.', freq='After each public holiday.',
            steps=['If you work on the holiday, clock in as usual. No clock-in, no credit.',
                   'The next morning the system gives you 1 PH Replacement credit.',
                   'If the holiday falls on your Rest Day, you also get 1 credit.',
                   'Open Leave in the side menu to see your credits and when they expire. A warning sign shows when fewer than 30 days remain.',
                   'To use one: tap + Apply Leave and choose PH Replacement as the Leave Type, or ask your supervisor to roster a Public Holiday Replacement day.',
                   'A credit is valid for 3 months from the holiday, then lapses automatically.'],
            extra=('Good to know', ['One credit per holiday at most.', 'Each outlet has its own holiday calendar. Yours is the one that counts.', 'The credit that expires soonest is used first.', 'If a credit looks wrong, speak to a manager. Only a manager can remove one, and must give a reason.']),
            records=['Your PH credits on the Leave page'],
            notes=['How working on a public holiday is paid. The app grants a replacement day only and has no pay rule.']))

art(7, 'all',
    zh=dict(title='报销', why='为公司垫付的钱要在系统里申请，才有记录，才会退还。',
            who='员工本人申请；主管或经理批准并付款。', freq='每次垫付之后。',
            steps=['付款时拿收据，并拍照。',
                   '打开侧栏的 Claims，点 + Submit Claim。',
                   '选 Claim Type：Transport、Parking、Meal、Medical、Phone、Uniform 或 Other。',
                   '填 Amount (RM)、Date of Expense 和 Description，写清楚买了什么、为什么。',
                   '在 Receipt Photo 上传收据照片。系统不强制，但没有收据的申请可能被拒。',
                   '提交后状态为 pending。批准后变为 approved，付款后会显示付款日期。'],
            records=['Claims 页里的申请记录', '收据正本交给经理'],
            notes=['每一类报销的上限。系统没有设。', '垫付后多少天内要申请。', '款项怎么退还、什么时候退还（随薪资还是现金）。', '哪些开销要事先得到批准。']),
    en=dict(title='Claims', why='Money you pay on behalf of the company must be claimed in the app so there is a record and you are paid back.',
            who='The staff member claims. A supervisor or manager approves and pays.', freq='Each time you pay for something.',
            steps=['Get a receipt when you pay, and photograph it.',
                   'Open Claims in the side menu and tap + Submit Claim.',
                   'Choose the Claim Type: Transport, Parking, Meal, Medical, Phone, Uniform or Other.',
                   'Enter the Amount (RM), the Date of Expense and a Description of what you bought and why.',
                   'Upload the receipt under Receipt Photo. The app does not insist on it, but a claim with no receipt may be rejected.',
                   'The claim starts as pending. It becomes approved, and shows a paid date once you have been paid.'],
            records=['Your claims on the Claims page', 'The original receipt, handed to the manager'],
            notes=['The limit for each claim type. None is set in the app.', 'How many days after the expense a claim must be made.', 'How and when claims are paid (with salary, or in cash).', 'Which expenses need approval before you spend.']))

art(8, 'all',
    zh=dict(title='薪资单', why='每个月核对一次薪资单，有错可以及早更正。',
            who='经理或 HR 录入；员工自己查看。', freq='每月发薪后。',
            steps=['打开侧栏的 Salary，在 Salary Records 找到当月。',
                   '看 Net pay 和付款状态：Paid 加日期，或 Not yet paid。',
                   '点开看明细，逐项核对。',
                   '有疑问，当月内找经理。'],
            extra=('薪资单上的项目', ['收入：Basic、Allowances、Overtime、Bonus。', '扣除：Deductions。', '以上相加减得出 Gross。', '法定扣缴：EPF、SOCSO、EIS、PCB。', 'Gross 减去法定扣缴就是 Net。']),
            records=['Salary 页里每个月的薪资记录'],
            notes=['每月几号发薪。', '加班费怎么算。', '迟到、缺勤和无薪假怎么扣。']),
    en=dict(title='Your salary record', why='Check your salary record every month so a mistake can be put right early.',
            who='A manager or HR enters it. Each staff member checks their own.', freq='Each month after pay day.',
            steps=['Open Salary in the side menu and find the month under Salary Records.',
                   'Look at the Net pay and the status: Paid with a date, or Not yet paid.',
                   'Open it and check each line of the breakdown.',
                   'If something looks wrong, ask your manager within the month.'],
            extra=('What is on the record', ['Earnings: Basic, Allowances, Overtime, Bonus.', 'Less: Deductions.', 'Together these give the Gross.', 'Statutory: EPF, SOCSO, EIS, PCB.', 'Gross less the statutory amounts is the Net.']),
            records=['Your monthly records on the Salary page'],
            notes=['The pay day each month.', 'How overtime is paid.', 'How lateness, absence and unpaid leave are deducted.']))

art(9, 'all',
    zh=dict(title='试工、试用期与转正', why='头 3 天决定是否录用，90 天后决定是否转正。转正后才开始累积年假。',
            who='主管评估；经理决定录用和转正。', freq='入职头 3 天，以及满 90 天时。',
            steps=['第 1 天到第 3 天：主管每天按清单评估你的表现。',
                   '第 1、2 天结束时，主管决定继续或终止。',
                   '第 3 天结束时，由经理决定是否录用。',
                   '录用后进入试用期。从入职日起满 90 天，你会出现在经理的待转正名单上。',
                   '经理确认转正日期。年假从这一天开始累积。',
                   '满 90 天后还没有转正，问你的经理。'],
            extra=('试工期间会被终止的情况', ['迟到', '上班时玩手机', '态度不好']),
            records=['试工评估记录', '转正日期（在个人资料里）'],
            notes=['试用期可否延长、延长多久。', '转正后薪资或福利有没有变化。系统里转正只影响年假。']),
    en=dict(title='Trial days, probation and confirmation', why='The first 3 days decide whether you are hired. After 90 days comes confirmation. Annual leave starts to accrue only once you are confirmed.',
            who='The supervisor assesses. A manager decides on hiring and confirmation.', freq='Your first 3 days, and again at 90 days.',
            steps=['Days 1 to 3: your supervisor assesses you each day against a checklist.',
                   'At the end of days 1 and 2, the supervisor decides whether you continue.',
                   'At the end of day 3, a manager decides whether to hire you.',
                   'Once hired you are on probation. At 90 days from your join date you appear on the manager\'s list as due for confirmation.',
                   'The manager sets your confirmation date. Annual leave accrues from that date.',
                   'If 90 days have passed and you are not confirmed, ask your manager.'],
            extra=('What ends a trial early', ['Lateness', 'Using your phone during work', 'A poor attitude']),
            records=['Trial assessment records', 'Your confirmation date, on your profile'],
            notes=['Whether probation can be extended, and for how long.', 'Whether pay or benefits change on confirmation. In the app, confirmation affects annual leave only.']))

art(10, 'all',
    zh=dict(title='晋升与每月考核', why='晋升靠通过技能，不靠年资。每月考核让你知道自己哪里做得好、哪里要改。',
            who='员工本人学习和申请；主管评技能；经理批准晋升。', freq='技能随时可学；考核每月一次。',
            steps=['打开 Profile，点 Career 分页，看你这一级要学的技能。',
                   '点 Start Learning 开始学一项技能。',
                   '学会后点 Request Review，状态变为 Awaiting review。',
                   '主管实际考你，决定通过或不通过。',
                   '通过的技能会加经验值，每 500 分升一级。',
                   '这一级的技能全部通过后，系统自动送出晋升申请，由经理批准或暂缓。'],
            extra=('每月考核怎么算', ['经理开启当月考核后，你先填自评。',
                              '主管给四项打 1 到 5 分：态度与团队合作、工作效率、咖啡技能、服务质量。',
                              '总分：出勤 30%、态度与团队合作 15%、工作效率 20%、咖啡技能 20%、服务质量 15%。',
                              '出勤分从 100 起，每个未豁免的迟到日扣 10 分。',
                              '90 分以上 Excellent，75 分以上 Good，60 分以上 Needs Improvement，60 分以下 Poor。']),
            records=['技能通过记录', '每月考核分数'],
            notes=['考核分数跟加薪、花红有没有挂钩。', '连续多少个月 Poor 会有什么处理。']),
    en=dict(title='Moving up and the monthly review', why='You move up by passing skills, not by length of service. The monthly review tells you what you do well and what to work on.',
            who='The staff member learns and asks for review. The supervisor assesses skills. A manager approves promotion.', freq='Skills at any time. The review once a month.',
            steps=['Open Profile and tap the Career tab to see the skills for your level.',
                   'Tap Start Learning to begin a skill.',
                   'When you are ready, tap Request Review. The status becomes Awaiting review.',
                   'Your supervisor tests you and marks the skill passed or failed.',
                   'A passed skill earns XP. Every 500 XP is one level.',
                   'When every skill on your path is passed, the system sends a promotion request. A manager approves or defers it.'],
            extra=('How the monthly review is scored', ['After a manager opens the month, you fill in a self-evaluation.',
                                                       'Your supervisor rates four areas from 1 to 5: Attitude & Teamwork, Work Efficiency, Coffee Skills, Service Quality.',
                                                       'Final score: attendance 30%, Attitude & Teamwork 15%, Work Efficiency 20%, Coffee Skills 20%, Service Quality 15%.',
                                                       'Attendance starts at 100 and loses 10 for each late day that is not excused.',
                                                       '90 and above is Excellent, 75 and above Good, 60 and above Needs Improvement, below 60 Poor.']),
            records=['Skills passed', 'Monthly review scores'],
            notes=['Whether review scores are tied to pay rises or bonuses.', 'What follows after several months rated Poor.']))

art(11, 'all',
    zh=dict(title='反馈与投诉', why='你每天在店里，最先看到问题。说出来，老板才能处理。',
            who='每一位员工都可以提；只有老板看得到。', freq='随时。',
            steps=['点侧栏的 Feedback，或右下角的 Send feedback。',
                   '选一个类别：Product Quality、Product Idea、App / System Issue 或 Workplace / Complaint。',
                   '写下你的意见，可以附最多 3 张照片。',
                   '提交。老板会收到通知。',
                   '在 My Feedback 看状态（New、In review、Resolved）和老板的回复。'],
            extra=('匿名', ['只有 Workplace / Complaint 可以匿名。', '匿名时不能附照片，你也不会在 My Feedback 看到它或收到回复。', '反馈只有老板能读，经理和主管看不到。']),
            records=['My Feedback 里的记录'],
            notes=['骚扰、安全等严重事件，除了系统反馈之外还可以直接找谁。']),
    en=dict(title='Feedback and complaints', why='You are in the outlet every day and see problems first. The owner can only act on what is said.',
            who='Any staff member may send feedback. Only the owner can read it.', freq='At any time.',
            steps=['Tap Feedback in the sidebar, or Send feedback at the bottom right.',
                   'Choose a category: Product Quality, Product Idea, App / System Issue or Workplace / Complaint.',
                   'Write your message. You may attach up to 3 photos.',
                   'Submit. The owner is notified.',
                   'Under My Feedback, see the status (New, In review, Resolved) and the owner\'s reply.'],
            extra=('Anonymous feedback', ['Only Workplace / Complaint can be sent anonymously.', 'An anonymous message carries no photos, and you will not see it under My Feedback or get a reply.', 'Only the owner reads feedback. Managers and supervisors cannot see it.']),
            records=['Your messages under My Feedback'],
            notes=['Who else to go to directly, besides in-app feedback, for serious matters such as harassment or safety.']))

art(12, 'all',
    zh=dict(title='辞职', why='提前通知，店里才来得及安排人手，你的最后薪资和假期也能算清楚。',
            who='员工本人提出；经理在系统里登记。', freq='决定离职时。',
            steps=['当面告诉你的经理，并交一份书面辞职信，写明最后工作日。',
                   '经理在系统里登记你的最后工作日。你自己不能登记。',
                   '最后工作日之前照常上班、打卡。',
                   '离职前把未用的补假和年假跟经理算清楚。',
                   '最后一天交还制服、钥匙和公司物品。',
                   '最后工作日过后，你的账号会自动停用，记录会保留。'],
            records=['辞职信', '系统里的最后工作日'],
            notes=['通知期。以聘用信为准；聘用信没写的，《雇佣法令》规定未满 2 年 4 周、2 到 5 年 6 周、满 5 年 8 周。', '未用的年假是折现还是要在离职前休完。', '最后薪资什么时候发。']),
    en=dict(title='Resigning', why='Notice gives the outlet time to cover your shifts, and lets your final pay and leave be settled properly.',
            who='The staff member resigns. A manager records it in the app.', freq='When you decide to leave.',
            steps=['Tell your manager in person and hand in a written resignation letter stating your last working day.',
                   'The manager records your last working day in the app. You cannot record it yourself.',
                   'Work and clock in as usual until your last working day.',
                   'Settle any unused PH credits and annual leave with your manager before you leave.',
                   'On your last day, return your uniform, keys and any company property.',
                   'After your last working day your account is deactivated automatically. Your records are kept.'],
            records=['The resignation letter', 'The last working day in the app'],
            notes=['The notice period. It follows your offer letter. Where the letter is silent, the Employment Act sets 4 weeks under 2 years of service, 6 weeks from 2 to 5 years and 8 weeks after 5.', 'Whether unused annual leave is paid out or must be taken before leaving.', 'When the final pay is made.']))

# ------------------------------------------------------------------ for managers and supervisors
art(13, 'managers',
    zh=dict(title='【主管】批准新账号与新增员工', why='账号开错分店或职级，打卡位置、班表和权限都会跟着错。',
            who='主管或经理批准申请；只有经理可以直接新增员工。', freq='每次有新人入职。',
            steps=['打开 People → Directory，看 Registration Requests。',
                   '核对申请人的姓名、Email、分店和部门，确认真的是你的新员工。',
                   '点 Approve，输入一个临时密码，再点 Approve & Create Account。',
                   '把临时密码当面告诉新员工，提醒他登录后马上改。',
                   '不认识的申请，点 Reject Request。',
                   '新账号的职级是 Trainee，入职日是批准当天。入职日不对，马上在个人资料里改，因为 90 天转正从这一天算。',
                   '确认新员工走完三步资料填写，并已排进班表。'],
            extra=('直接新增', ['经理可以在 Directory 点 + Add Staff 直接建账号。', '只有经理可以建主管或以上职级的账号。', '只有老板可以更改系统角色。']),
            records=['Directory 里的员工资料'],
            notes=['新员工的文件（IC 副本、银行账号、聘用信）收齐后放在哪里。']),
    en=dict(title='[Managers] Approving accounts and adding staff', why='An account set up with the wrong outlet or rank gets the wrong clock-in location, roster and permissions.',
            who='A supervisor or manager approves requests. Only a manager can add staff directly.', freq='Each time someone joins.',
            steps=['Open People → Directory and look at Registration Requests.',
                   "Check the applicant's name, email, branch and department. Make sure this is really your new hire.",
                   'Tap Approve, type a temporary password, then tap Approve & Create Account.',
                   'Give the new hire the temporary password in person and remind them to change it after signing in.',
                   'If you do not recognise the request, tap Reject Request.',
                   'A new account starts at rank Trainee with today as the join date. If the join date is wrong, correct it on the profile at once: the 90 days to confirmation count from it.',
                   'Check that the new hire has completed the three profile steps and is on the roster.'],
            extra=('Adding staff directly', ['A manager can tap + Add Staff in the Directory to create an account.', 'Only a manager can create an account at supervisor rank or above.', 'Only the owner can change a system role.']),
            records=['The staff profile in the Directory'],
            notes=["Where a new hire's documents (IC copy, bank account, offer letter) are kept once collected."]))

art(14, 'managers',
    zh=dict(title='【主管】排班规则', why='班表上每一天都要有安排，系统才能正确算迟到、缺勤和补假。排错的班会变成员工的缺勤记录。',
            who='主管排本店的班；经理可以排所有分店，并批准移动休息日。', freq='每周。',
            steps=['打开 Time & Pay → Schedule，选你的分店和那一周。',
                   '给每个人的每一天选一项：班次、Rest Day 或假期。不能留红色的 Not set。',
                   '每人每周（星期一到星期日）必须刚好一天 Rest Day，多排系统会拒绝。',
                   '公共假期当天：上班的人排班次，放假的人选 Public Holiday（不用补假额度）。',
                   '用补假：选 Public Holiday Replacement，再选它抵的是哪一个公假。',
                   '病假、无薪假、产假可以直接排在班表上。年假和陪产假要员工自己申请。',
                   '不排班的人（例如老板），关掉 On the schedule。'],
            extra=('移动休息日', ['这一周排不出休息日时，点 Ask to move to next week，必须写原因。', '必须在这一周结束前申请。', '经理在 Rest day moves to approve 里 Approve 或 Reject。', '批准后这一周 0 天休息日，下一周 2 天。', '申请人或经理可以 Withdraw。']),
            records=['Schedule 页里的班表', '移动休息日的申请和原因'],
            notes=['班表最迟提前几天公布。', '员工在自己的休息日上班怎么处理。系统不拦。']),
    en=dict(title='[Managers] Writing the roster', why='Every day on the roster must hold something for the system to count lateness, absence and PH credits correctly. A wrongly rostered shift becomes an absence on someone\'s record.',
            who='A supervisor rosters their own outlet. A manager can roster any outlet and approves rest day moves.', freq='Every week.',
            steps=['Open Time & Pay → Schedule and choose your outlet and the week.',
                   'Give every person one entry for every day: a shift, Rest Day or leave. Leave no red Not set.',
                   'Each person has exactly one Rest Day per week (Monday to Sunday). The system refuses a second.',
                   'On a public holiday: roster a shift for those working, and Public Holiday for those off (no PH credit is used).',
                   'To use a credit: choose Public Holiday Replacement, then pick which holiday it replaces.',
                   'Medical, unpaid and maternity leave can be put straight on the roster. Annual and paternity leave must be applied for by the staff member.',
                   'For someone who is not rostered (the owner, for example), turn off On the schedule.'],
            extra=('Moving a rest day', ['When a week cannot fit a rest day, tap Ask to move to next week and give a reason.', 'Ask before that week ends.', 'A manager taps Approve or Reject under Rest day moves to approve.', 'Once approved, that week has 0 rest days and the next has 2.', 'The requester or a manager can Withdraw.']),
            records=['The roster on the Schedule page', 'Rest day move requests and their reasons'],
            notes=['How many days ahead the roster must be published.', 'What to do when someone works on their own rest day. The app does not stop it.']))

art(15, 'managers',
    zh=dict(title='【主管】考勤更正与迟到豁免', why='员工不能改自己的打卡记录，只有你能更正。错的记录会影响他的考核分数和补假。',
            who='主管和经理。', freq='每天看一次；员工报告错误时马上处理。',
            steps=['打开 Time & Pay → Attendance，在 Team Attendance 选 Daily。',
                   '逐个看当天的记录：打卡时间、离店距离、迟到原因。距离超过 200 米会有警告标志。',
                   '带 Auto 标志的缺勤是系统自动记的。先问清楚是真的没来，还是忘了打卡。',
                   '需要更正时，把那一天改成 Present、Late、Absent、Half Day 或 On Leave。',
                   '迟到有正当理由，点 Excuse。当天会显示 Excused，不计入考核。',
                   '休息超时会被标出来，跟员工当面确认。',
                   '员工忘记打卡下班：你会收到通知，那一天会显示 No clock-out。问清楚实际离开时间，填进时间栏，点 Save clock-out。'],
            extra=('Excuse 的原则', ['只有经理和该员工的直属主管能点 Excuse。', '员工提交的迟到原因不能更改，你的判断只体现在 Excuse 上。', '同样的情况对每个人用同样的标准。']),
            records=['更正后的考勤记录', '迟到原因和 Excuse 记录'],
            notes=['哪些理由可以 Excuse。']),
    en=dict(title='[Managers] Correcting attendance and excusing lateness', why='Staff cannot change their own clock records. Only you can. A wrong record affects their review score and PH credits.',
            who='Supervisors and managers.', freq='Look once a day. Act at once when staff report a mistake.',
            steps=['Open Time & Pay → Attendance. Under Team Attendance choose Daily.',
                   'Go through the day: clock times, distance from the outlet, late reasons. A distance over 200 metres carries a warning sign.',
                   'An absence with an Auto badge was marked by the system. Find out whether the person really was away or forgot to clock in.',
                   'To correct a day, set it to Present, Late, Absent, Half Day or On Leave.',
                   'If the lateness had good cause, tap Excuse. The day shows Excused and does not count in the review.',
                   'A break that ran over is flagged. Talk to the staff member about it.',
                   'A forgotten clock-out: you are notified and the day shows No clock-out. Ask the staff member when they actually left, enter the time and tap Save clock-out.'],
            extra=('When to excuse', ["Only a manager or the staff member's own supervisor can tap Excuse.", 'The reason a staff member submitted cannot be changed. Your judgement shows only in Excuse.', 'Apply the same standard to everyone.']),
            records=['Corrected attendance records', 'Late reasons and excusals'],
            notes=['Which reasons qualify for Excuse.']))

art(16, 'managers',
    zh=dict(title='【主管】审批请假与报销', why='请假和报销在系统里只有一关审批，你批了就生效。有新申请时系统会通知你，仍然建议每天看一次。',
            who='主管和经理。', freq='每天看一次。',
            steps=['打开 Time & Pay → Leave，看 Pending Approvals。',
                   '核对日期、假期类型和余额。病假要打开 MC 看日期对不对。',
                   '对照班表，确认那几天人手够。',
                   '点 Approve 或 Reject。拒绝时写原因。员工会收到通知，拒绝时最好也当面说明。',
                   '批准后那几天会自动显示为请假，记得调整班表上的人手。',
                   '打开 Time & Pay → Claims，看待批的报销。核对收据、金额和日期，点 Approve 或 Reject。',
                   '付款后，在 Approved — Awaiting Payment 里点 Mark as Paid。'],
            extra=('要注意', ['请假和报销页面会显示所有分店的申请。只处理你自己分店的。', '手动发补假额度用 + Grant PH Replacement，只在系统没有自动发放时使用。', '移除补假额度只有经理能做，必须写原因。已用掉的额度要先清掉班表上那一天。']),
            records=['Leave 和 Claims 页里的审批记录', '收据正本'],
            notes=['多少金额以上的报销要经理或老板批准。', '没有收据的报销是否一律拒绝。']),
    en=dict(title='[Managers] Approving leave and claims', why='Leave and claims have one approval step: once you approve, it takes effect. The app notifies you of new requests. Still check once a day.',
            who='Supervisors and managers.', freq='Once a day.',
            steps=['Open Time & Pay → Leave and look at Pending Approvals.',
                   'Check the dates, leave type and balance. For medical leave, open the MC and check its dates.',
                   'Compare with the roster. Make sure those days are covered.',
                   'Tap Approve or Reject. Give a reason when rejecting. The staff member is notified. When rejecting, explain in person as well.',
                   'After approval those days show as on leave. Adjust the roster cover.',
                   'Open Time & Pay → Claims. Check the receipt, amount and date of each pending claim, then tap Approve or Reject.',
                   'After paying, tap Mark as Paid under Approved — Awaiting Payment.'],
            extra=('Take care', ['The leave and claims pages show requests from every outlet. Act only on your own.', 'Use + Grant PH Replacement to give a credit by hand only where the system did not grant one.', 'Only a manager can remove a PH credit, and must give a reason. A credit already used needs its roster day cleared first.']),
            records=['Approvals on the Leave and Claims pages', 'Original receipts'],
            notes=['The amount above which a claim needs a manager or the owner.', 'Whether a claim with no receipt is always rejected.']))

art(17, 'managers',
    zh=dict(title='【主管】3 天试工与转正', why='头 3 天最容易看出一个人合不合适。转正日期决定年假从哪天开始累积，漏了员工就一直没有年假。',
            who='主管做每日评估；经理决定录用和转正。', freq='每位新人头 3 天；每周看一次待转正名单。',
            steps=['打开 People → Reviews，选 Probation，找到新员工。',
                   '第 1、2 天下班前按清单评估，点 Continue 或 Eliminate。',
                   '第 3 天评估后，由经理点 Hire 或 Not Suitable。主管只能保存评估。',
                   'Eliminate 或 Not Suitable 会把账号设为停用。',
                   '每周打开 People → Confirmation，看 Due for confirmation 名单（入职满 90 天）。',
                   '跟主管确认这个人的表现后，经理选转正日期，点 Confirm。',
                   '还不能转正的，当面告诉员工原因和下一次评估的日期。'],
            extra=('要注意', ['第 3 天点 Hire 不等于转正。转正是 90 天后的另一步。', '转正日期一定要填，否则年假不会开始累积。']),
            records=['试工评估记录', '转正日期'],
            notes=['试用期延长的做法和最长期限。', '转正时要不要发书面通知。']),
    en=dict(title='[Managers] Trial days and confirmation', why='The first 3 days show most clearly whether someone fits. The confirmation date decides when annual leave starts to accrue: miss it and the staff member never earns any.',
            who='The supervisor assesses each day. A manager decides on hiring and confirmation.', freq='The first 3 days of each new hire. Check the confirmation list once a week.',
            steps=['Open People → Reviews, choose Probation and find the new hire.',
                   'Before the end of days 1 and 2, complete the checklist and tap Continue or Eliminate.',
                   'After the day 3 assessment, a manager taps Hire or Not Suitable. A supervisor can only save the assessment.',
                   'Eliminate and Not Suitable deactivate the account.',
                   'Each week open People → Confirmation and look at Due for confirmation (90 days since joining).',
                   'After checking with the supervisor, the manager picks the confirmation date and taps Confirm.',
                   'If someone is not ready, tell them why in person, and when they will be looked at again.'],
            extra=('Take care', ['Hire on day 3 is not confirmation. Confirmation is a separate step at 90 days.', 'Always set the confirmation date. Without it annual leave never starts to accrue.']),
            records=['Trial assessment records', 'Confirmation dates'],
            notes=['How probation is extended, and the longest it can run.', 'Whether a written notice is issued on confirmation.']))

art(18, 'managers',
    zh=dict(title='【经理】办理离职', why='最后工作日登记错了，班表、打卡和账号停用都会跟着错。离职原因只有经理和 HR 看得到，要如实写。',
            who='经理。', freq='每次有人离职。',
            steps=['收下员工的书面辞职信，确认最后工作日。',
                   '打开员工的个人资料，找到 Employment Status。',
                   '填 Last working day，选原因：Resigned、Terminated、Contract ended、Absconded 或 Other。',
                   '需要的话写备注（最多 300 字）。员工本人看不到原因和备注。',
                   '保存。最后工作日是未来日期时，员工照常上班和登录到那一天结束，之后自动变为 Resigned。',
                   '最后工作日之后的班表会被自动清掉，记得补上人手。',
                   '最后一天收回制服、钥匙和公司物品，并通知 HR 结算最后薪资和未用假期。'],
            extra=('更改', ['员工收回辞职：点 Cancel exit。', '已离职的人回来上班：点 Reactivate。', '只有老板可以更改老板自己的状态。']),
            records=['辞职信', '系统里的最后工作日、原因和备注'],
            notes=['通知期不足时怎么处理（以薪代通知）。', '未用年假是否折现。', '离职面谈由谁做。']),
    en=dict(title='[Managers] Recording an exit', why='A wrong last working day throws off the roster, clocking and the account shut-off. The exit reason is seen only by managers and HR, so record it truthfully.',
            who='A manager.', freq='Each time someone leaves.',
            steps=["Take the staff member's written resignation and agree the last working day.",
                   "Open the staff member's profile and find Employment Status.",
                   'Enter the Last working day and choose the reason: Resigned, Terminated, Contract ended, Absconded or Other.',
                   'Add a note if needed (up to 300 characters). The staff member cannot see the reason or the note.',
                   'Save. With a future date, the person keeps working and signing in until the end of that day, then becomes Resigned automatically.',
                   'Roster days after the last working day are removed automatically. Arrange cover.',
                   'On the last day, collect the uniform, keys and company property, and tell HR to settle final pay and unused leave.'],
            extra=('Changes', ['The staff member withdraws the resignation: tap Cancel exit.', 'Someone who left comes back: tap Reactivate.', "Only the owner can change the owner's own status."]),
            records=['The resignation letter', 'The last working day, reason and note in the app'],
            notes=['What to do when notice is short (pay in lieu).', 'Whether unused annual leave is paid out.', 'Who holds the exit interview.']))


def main():
    rows = []
    for a in A:
        uid = f'b0000000-0000-4000-8000-00000004{a["n"]:04d}'
        zh, en = sops.body(a, 'zh'), sops.body(a, 'en')
        assert '$sop$' not in zh + en
        rows.append(f"  ('{uid}'::uuid, {a['n'] * 10}, '{a['audience']}',\n"
                    f"   $sop${a['zh']['title']}$sop$, $sop${zh}$sop$,\n"
                    f"   $sop${a['en']['title']}$sop$, $sop${en}$sop$)")
    sql = f'''-- GENERATED by scripts/handbook-hr-sops.py. Edit the text there, not here.
-- HR SOPs, one article each, in Chinese and English ({len(A)} articles), in the HR category.
-- Idempotent: an article that exists is left alone, so text edited in the app is never overwritten.

insert into handbook_categories (name, sort_order)
select 'HR', 40 where not exists (select 1 from handbook_categories c where lower(c.name) = 'hr');

insert into handbook_articles (id, category_id, sort_order, audience, status, title_zh, body_zh, title_en, body_en)
select v.id, c.id, v.sort_order, v.audience, 'published', v.title_zh, v.body_zh, v.title_en, v.body_en
  from (values
{(',' + chr(10)).join(rows)}
  ) as v(id, sort_order, audience, title_zh, body_zh, title_en, body_en)
  join handbook_categories c on lower(c.name) = 'hr'
 where not exists (select 1 from handbook_articles a where a.id = v.id);
'''
    out = os.path.join(HERE, '..', 'supabase', 'seed-2026-12-10-handbook-hr-sops.sql')
    with open(out, 'w') as f:
        f.write(sql)
    print(len(A), 'articles,', len(sql), 'chars')

    # Articles reworded after they went live (leave by service, notifications,
    # missed clock-out — 2026-12-10). Rewritten in place only where nobody has
    # edited the article in the app.
    upd = []
    for a in A:
        if a['n'] not in REFRESH:
            continue
        uid = f'b0000000-0000-4000-8000-00000004{a["n"]:04d}'
        upd.append(f"update handbook_articles set body_zh = $sop${sops.body(a, 'zh')}$sop$,\n"
                   f"       body_en = $sop${sops.body(a, 'en')}$sop$\n"
                   f" where id = '{uid}' and updated_by is null;")
    refresh = ('-- GENERATED by scripts/handbook-hr-sops.py. Edit the text there, not here.\n'
               '-- Rewrites the HR SOPs whose wording changed with the 2026-12-10 HR changes.\n'
               '-- An article someone has edited in the app (updated_by set) is left alone.\n\n'
               + '\n\n'.join(upd) + '\n')
    with open(os.path.join(HERE, '..', 'supabase', 'seed-2026-12-10-handbook-hr-sops-refresh.sql'), 'w') as f:
        f.write(refresh)
    print(len(upd), 'articles refreshed')

    # Second refresh (2026-12-11): half days, Emergency Leave out of annual
    # leave, maternity / paternity days, private MCs. Applies to an article
    # that is unedited, or was last touched by the first refresh.
    upd2 = [u for a2, u in zip([a for a in A if a['n'] in REFRESH], upd) if a2['n'] in REFRESH_2]
    with open(os.path.join(HERE, '..', 'supabase', 'seed-2026-12-11-handbook-hr-sops-refresh-2.sql'), 'w') as f:
        f.write('-- GENERATED by scripts/handbook-hr-sops.py. Edit the text there, not here.\n'
                '-- Rewrites the HR SOPs whose wording changed with the 2026-12-11 HR changes.\n'
                '-- An article someone has edited in the app (updated_by set) is left alone.\n\n'
                + '\n\n'.join(upd2) + '\n')
    print(len(upd2), 'articles in refresh 2')


if __name__ == '__main__':
    main()
