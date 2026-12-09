#!/usr/bin/env python3
"""Builds supabase/seed-2026-12-10-handbook-sops.sql: the outlet SOPs, one article each,
in Chinese and English, all in the same six-part shape.

Edit the text here and re-run; the SQL is generated. The seed only ever inserts an
article that is not there yet, so text changed in the app is never overwritten.
"""
import os

H = {
    'zh': dict(why='为什么要做', who='谁负责', freq='多久做一次', steps='步骤', records='要留的记录',
               notes='待确认', photos='待补照片', photo_lead='下面的照片还没拍。拍好后在这里上传，再删掉这一段。'),
    'en': dict(why='Why', who='Who is responsible', freq='How often', steps='Steps', records='Records to keep',
               notes='To confirm', photos='Photos to add', photo_lead='These photos have not been taken yet. Upload them here, then delete this section.'),
}

FOLDER_ZH = '合规档案夹'
FOLDER_EN = 'compliance folder'

A = []  # articles


def art(n, cat, audience, image=None, **langs):
    A.append(dict(n=n, cat=cat, audience=audience, image=image, **langs))


OC, FIRE, FOOD = 'Outlet Compliance', 'Fire Safety', 'Food Safety'

# ---------------------------------------------------------------- Outlet Compliance
art(1, OC, 'managers',
    zh=dict(title='证照上墙', why='DBKL 和 KKM 上门第一件事就是看墙上的证照。没挂出来或与实际不符，可以被开罚单。',
            who='分店经理。', freq='开业前挂好；每月 1 号看一次有没有过期或脱落。',
            steps=['把 DBKL 营业执照正本挂在柜台附近、顾客看得到的位置。',
                   '把 FoSIM 食品场所注册证书挂在旁边。',
                   '核对执照上的公司名、地址、单位号与本店完全一致。',
                   '核对执照上的营业项目包含本店实际在卖的东西。',
                   '在明显位置贴禁烟标志。',
                   '每张证照拍照，存进' + FOLDER_ZH + '。'],
            records=['每张证照的照片或副本', '每张证照的到期日（记在《到期日一览》）'],
            notes=['招牌准证是否要一起挂出来。', '公司注册证书（SSM）是否要挂出来。'],
            photos=['本店的证照墙，能看清挂了哪几张。']),
    en=dict(title='Licences on display', why='The wall is the first thing DBKL and KKM look at. A licence that is missing, or that does not match the premises, can be fined.',
            who='The outlet manager.', freq='Before opening. Then on the 1st of each month, check nothing has expired or come down.',
            steps=['Hang the original DBKL business licence near the counter, where customers can see it.',
                   'Hang the FoSIM food premises registration certificate beside it.',
                   'Check that the company name, address and unit number on the licence match this outlet exactly.',
                   'Check that the activities on the licence cover what this outlet actually sells.',
                   'Put up a no-smoking sign where it is easy to see.',
                   'Photograph each document and file the photo in the ' + FOLDER_EN + '.'],
            records=['A photo or copy of each document', 'The expiry date of each one (in "Expiry dates at a glance")'],
            notes=['Whether the signboard permit must be displayed too.', 'Whether the company registration certificate (SSM) must be displayed.'],
            photos=["This outlet's licence wall, showing which documents are up."]))

art(2, OC, 'managers',
    zh=dict(title='员工比例与外劳准证', why='DBKL 会点人数、查准证。外劳多过本地人，或有人拿的不是本店的准证，可以被罚甚至吊销执照。',
            who='分店经理负责名单；HR 负责准证续期。', freq='每次有人入职或离职时更新；每月 1 号核对一次。',
            steps=['在' + FOLDER_ZH + '里放一份当前员工名单，写明每人的国籍和职位。',
                   '数一数：外劳人数不能超过本地员工人数。',
                   '外劳入职第一天，核对准证上的四项：姓名、护照号码、雇主名称（必须是本公司）、行业（必须是餐饮服务）。',
                   '四项里有一项不对，不要让他开工，马上通知 HR。',
                   '复印准证和护照资料页，放进' + FOLDER_ZH + '。',
                   '把准证到期日记进《到期日一览》，到期前 3 个月通知 HR 续期。'],
            records=['当前员工名单（国籍、职位）', '每位外劳的准证和护照副本'],
            notes=['确切比例。公开资料提到 DBKL 的条件是本地 50%、外籍 50%，但那是针对外籍人士申请执照的条件，是否适用本公司要向经办人确认。'],
            photos=['一张准证样本，圈出要核对的四项（遮住个人资料）。']),
    en=dict(title='Staff ratio and foreign worker permits', why='DBKL counts heads and checks permits. More foreign workers than locals, or a worker whose permit belongs to another employer, can bring a fine or cost the licence.',
            who='The outlet manager keeps the list. HR renews permits.', freq='Update whenever someone joins or leaves. Check on the 1st of each month.',
            steps=['Keep a current staff list in the ' + FOLDER_EN + ', with each person\'s nationality and position.',
                   'Count: foreign workers must not outnumber local staff.',
                   "On a foreign worker's first day, check four things on the permit: name, passport number, employer (must be this company) and sector (must be food service).",
                   'If any of the four is wrong, do not let them start. Tell HR at once.',
                   'Copy the permit and the passport details page into the ' + FOLDER_EN + '.',
                   'Enter the permit expiry date in "Expiry dates at a glance". Tell HR to renew 3 months before it expires.'],
            records=['Current staff list (nationality, position)', "A copy of each foreign worker's permit and passport"],
            notes=['The exact ratio. Public sources mention a DBKL condition of 50% local and 50% foreign staff, but for licences applied for by foreigners. Whether it applies to this company must be confirmed with the licensing agent.'],
            photos=['A sample permit with the four fields circled (personal details covered).']))

art(3, OC, 'managers',
    zh=dict(title='装修图纸与店外准证', why='Bangunan 会拿批准的图纸对照现场。格局或店面外观改了却没申请，可以被要求拆掉。',
            who='分店经理发现要改动时上报；老板负责申请。', freq='每次想改动格局、招牌或店面外观之前。',
            steps=['在' + FOLDER_ZH + '里放一份批准的室内装修图纸。',
                   '想加墙、拆墙、移动厨房设备、改招牌或改店面外观之前，先告诉老板。',
                   '等老板确认准证批下来了才动工。',
                   '批文和新图纸放进' + FOLDER_ZH + '，换掉旧的。'],
            records=['批准的室内装修图纸', '店外装修批文', '招牌准证'],
            notes=['负责店外装修准证的部门名称（原笔记写 “Belangcang”，可能是 Perancang）。', '招牌准证是否包含在店外装修准证里。']),
    en=dict(title='Renovation drawings and exterior permits', why='Bangunan compares the approved drawings with the premises. A layout or shopfront changed without approval can be ordered removed.',
            who='The outlet manager reports any planned change. The owner applies.', freq='Before any change to the layout, the signboard or the shopfront.',
            steps=['Keep a copy of the approved interior drawings in the ' + FOLDER_EN + '.',
                   'Before adding or removing a wall, moving kitchen equipment, or changing the signboard or shopfront, tell the owner.',
                   'Start work only after the owner confirms the permit is approved.',
                   'File the approval and the new drawings in the ' + FOLDER_EN + ', replacing the old ones.'],
            records=['Approved interior drawings', 'Exterior renovation approval', 'Signboard permit'],
            notes=['The name of the department that issues the exterior permit (the original note says "Belangcang", possibly Perancang).', 'Whether the signboard permit is part of the exterior permit.']))

art(4, OC, 'all',
    zh=dict(title='检查员上门时', why='检查员随时会来，不会预约。第一个接待的人怎么做，直接影响结果。',
            who='当班的每一位员工；当班最高职位的人负责接待。', freq='每次有政府人员上门。',
            steps=['礼貌问好，请对方出示工作证（kad kuasa），记下姓名、部门和到店时间。',
                   '马上打电话给分店经理；经理联系不上就打给老板。',
                   '拿出' + FOLDER_ZH + '，对方要看什么就给什么。',
                   '陪同检查，如实回答；不知道的就说“我请经理回答”。',
                   '对方开出任何通知或罚单，收下并拍照，马上发给经理。',
                   '看不懂的文件不要签，请对方等经理到场。'],
            extra=('不要做的事', ['不要给钱、礼物或任何好处。', '不要争吵或阻止对方进入。', '不要临时把东西藏起来。', '不要替不在场的同事回答他的准证或证书问题。']),
            records=['检查员姓名、部门、日期和时间', '对方留下的每一份文件的照片']),
    en=dict(title='When an inspector arrives', why='Inspectors come without an appointment. What the first person does shapes the result.',
            who='Everyone on shift. The most senior person on shift receives the inspector.', freq='Every time a government officer comes.',
            steps=['Greet them politely. Ask to see their authority card (kad kuasa). Note the name, department and time.',
                   'Phone the outlet manager at once. If there is no answer, phone the owner.',
                   'Bring out the ' + FOLDER_EN + ' and show whatever they ask for.',
                   'Stay with them and answer truthfully. If you do not know, say "I will ask my manager."',
                   'If they issue a notice or a fine, accept it, photograph it and send it to the manager at once.',
                   'Do not sign a document you do not understand. Ask them to wait for the manager.'],
            extra=('What not to do', ['Do not offer money, gifts or favours.', 'Do not argue or block their way.', 'Do not hide things at the last minute.', "Do not answer for an absent colleague about their permit or certificates."]),
            records=["The inspector's name, department, date and time", 'A photo of every document they leave']))

art(5, OC, 'managers',
    zh=dict(title='到期日一览', why='这里每一项过期都可以被罚。把日期放在一处，就不会漏。',
            who='分店经理。', freq='每月 1 号看一次；每次续期后更新。',
            table=(['项目', '有效期', '谁负责续'],
                   [['DBKL 营业执照', '以执照上的日期为准', '老板'],
                    ['FoSIM 注册证书', '3 年，以证书上的日期为准', '分店经理'],
                    ['灭火器检修', '每年一次，看瓶身标签', '分店经理'],
                    ['Typhoid 针', '每人每 3 年', '分店经理安排，员工去打'],
                    ['食物处理课程证书', '待确认，以证书为准', '分店经理'],
                    ['虫害防治合约', '以合约为准', '分店经理'],
                    ['外劳准证', '以准证上的日期为准', 'HR'],
                    ['招牌准证', '以准证上的日期为准', '老板']]),
            steps=['每月 1 号打开这一页和' + FOLDER_ZH + '。', '找出 3 个月内到期的项目。', '通知“谁负责续”那一栏的人。', '续好后把新证件放进' + FOLDER_ZH + '。'],
            records=['每项的最新证件'],
            notes=['食物处理课程证书是否有有效期。']),
    en=dict(title='Expiry dates at a glance', why='Every item here can be fined once it lapses. One list means nothing is missed.',
            who='The outlet manager.', freq='On the 1st of each month, and after each renewal.',
            table=(['Item', 'Valid for', 'Who renews'],
                   [['DBKL business licence', 'The date on the licence', 'Owner'],
                    ['FoSIM registration certificate', '3 years; see the date on the certificate', 'Outlet manager'],
                    ['Fire extinguisher service', 'Yearly; see the tag on the cylinder', 'Outlet manager'],
                    ['Typhoid vaccination', 'Every 3 years, per person', 'Outlet manager arranges; staff attend'],
                    ['Food handler course certificate', 'To confirm; see the certificate', 'Outlet manager'],
                    ['Pest control contract', 'The date in the contract', 'Outlet manager'],
                    ['Foreign worker permits', 'The date on the permit', 'HR'],
                    ['Signboard permit', 'The date on the permit', 'Owner']]),
            steps=['On the 1st of each month, open this page and the ' + FOLDER_EN + '.', 'Find anything that expires within 3 months.', 'Tell the person in the "Who renews" column.', 'After renewal, file the new document in the ' + FOLDER_EN + '.'],
            records=['The latest document for each item'],
            notes=['Whether the food handler course certificate expires.']))

# ---------------------------------------------------------------- Fire Safety
art(1, FIRE, 'all', image=('extinguisher-use', '灭火器使用四步：拔、瞄、压、扫', 'Using a fire extinguisher in four steps: pull, aim, squeeze, sweep'),
    zh=dict(title='灭火器：怎么用', why='小火在头一分钟内可以扑灭。每个人都要会用，不能等到着火才看说明。',
            who='当班的每一位员工。', freq='入职第一周学一次；每年全店复习一次。',
            lead='只扑比垃圾桶小的火。火比这个大、烟很浓、或者灭火器喷完火还在，马上撤离（见《发生火灾时》）。',
            steps=['拔：拔掉把手上的保险销。', '瞄：站在离火 2 到 3 米处，背对出口，喷嘴对准火的底部，不是火焰顶部。', '压：用力压下把手。', '扫：左右来回扫过火的底部，直到火灭。', '火灭后退开观察，可能复燃。', '用过的灭火器，哪怕只喷了一下，也要告诉经理送去重新充装。'],
            extra=('油锅起火', ['不要泼水，水会让油火炸开。', '关掉 gas。', '用锅盖或灭火毯盖住，不要掀开。']),
            records=['每位员工学过的日期'],
            photos=['本店每个灭火器的位置。']),
    en=dict(title='Fire extinguisher: how to use it', why='A small fire can be put out in its first minute. Everyone must know how before a fire starts.',
            who='Everyone on shift.', freq='Learn it in your first week. The whole outlet reviews it once a year.',
            lead='Only fight a fire smaller than a waste bin. If it is bigger, the smoke is thick, or the fire is still burning when the extinguisher is empty, leave at once (see "If there is a fire").',
            steps=['Pull: pull the safety pin out of the handle.', 'Aim: stand 2 to 3 metres away with your back to the exit. Point the nozzle at the base of the fire, not the top of the flames.', 'Squeeze: press the lever down hard.', 'Sweep: move from side to side across the base until the fire is out.', 'Step back and watch. It may start again.', 'Tell the manager about any extinguisher that was used, even for a second, so it can be refilled.'],
            extra=('Burning oil in a pan', ['Do not pour water on it. Water makes burning oil explode outward.', 'Turn off the gas.', 'Cover the pan with a lid or a fire blanket and leave it covered.']),
            records=['The date each staff member was shown'],
            photos=['Where each extinguisher is in this outlet.']))

art(2, FIRE, 'managers', image=('extinguisher-gauge', '压力表：指针在绿色区正常，在两边红色区不正常', 'Pressure gauge: needle in the green is good; in either red zone is not'),
    zh=dict(title='灭火器：每月检查', why='Bomba 会看灭火器够不够、有没有过期、压力对不对。平时不查，着火时可能喷不出来。',
            who='分店经理。', freq='每月 1 号自己检查；每年请 Bomba 注册的承包商检修一次。',
            steps=['确认每个灭火器都在原位，前面没有东西挡住。', '看压力表：指针要在绿色区。在红色区就要送修。', '看保险销和封条是否完好。', '看瓶身有没有生锈、凹陷，喷管有没有裂。', '看瓶身检修标签上的日期，过期就约承包商。', '在检查表上签名和写日期。'],
            records=['每月检查表', '承包商每年的检修证明'],
            notes=['本店需要几个灭火器、什么类型。请消防承包商确认。'],
            photos=['瓶身检修标签的近照，标出日期在哪里。']),
    en=dict(title='Fire extinguisher: monthly check', why='Bomba checks that there are enough extinguishers, in date and at the right pressure. One that is never checked may not work in a fire.',
            who='The outlet manager.', freq='Check them yourself on the 1st of each month. Have a Bomba-registered contractor service them once a year.',
            steps=['Check that every extinguisher is in its place with nothing in front of it.', 'Read the gauge: the needle must be in the green. In the red, send it for service.', 'Check that the pin and the seal are intact.', 'Look for rust or dents on the cylinder and cracks in the hose.', 'Read the date on the service tag. If it has passed, book the contractor.', 'Sign and date the check sheet.'],
            records=['Monthly check sheet', "The contractor's yearly service certificate"],
            notes=['How many extinguishers this outlet needs, and which type. Ask the fire contractor.'],
            photos=['A close-up of the service tag, showing where the date is.']))

art(3, FIRE, 'managers', image=('emergency-light-test', '按下测试钮，出口灯和应急灯应该亮起', 'Press the test button: the exit sign and emergency lights should come on'),
    zh=dict(title='出口灯与应急灯', why='停电或起火时，这些灯带人走到出口。Bomba 会当场测试。',
            who='分店经理。', freq='每月 1 号测试一次。',
            steps=['确认每个出口上方的出口灯是亮的。', '找到应急灯上的测试钮，按住。', '应急灯应该马上亮起并保持亮着。', '不亮或很暗，表示电池坏了，联系消防承包商更换。', '在检查表上签名和写日期。'],
            records=['每月检查表'],
            photos=['本店应急灯的测试钮位置。']),
    en=dict(title='Exit signs and emergency lights', why='In a power cut or a fire, these lights lead people to the exit. Bomba tests them on the spot.',
            who='The outlet manager.', freq='Test on the 1st of each month.',
            steps=['Check that the exit sign above every exit is lit.', 'Find the test button on the emergency light and hold it down.', 'The emergency light should come on at once and stay on.', 'If it stays dark or is dim, the battery has failed. Ask the fire contractor to replace it.', 'Sign and date the check sheet.'],
            records=['Monthly check sheet'],
            photos=["Where the test button is on this outlet's emergency light."]))

art(4, FIRE, 'all', image=('escape-route', '通往出口的路要畅通，不能堆东西', 'The way to the exit must be clear, with nothing stacked in it'),
    zh=dict(title='逃生通道', why='起火时烟很快让人看不见路。通道上的一个纸箱就能绊倒人。Bomba 看到堵塞会当场开罚单。',
            who='当班的每一位员工；打烊主管做最后检查。', freq='随时保持；每天打烊前检查一次。',
            steps=['从用餐区走到后门，再从厨房走到后门，路上不能有任何东西。', '后门内外都不放货、垃圾桶、gas 桶或桌椅。', '营业时间后门不能上锁，要能从里面一推就开。', '送货来的东西 30 分钟内收进仓库，不留在通道。', '看到有东西挡路，马上移走，不要等别人。'],
            records=['打烊检查表上的这一项'],
            photos=['本店后门内侧和外侧。', '本店的逃生路线。']),
    en=dict(title='Escape routes', why='In a fire, smoke hides the way out within moments. One box in a walkway can trip someone. Bomba fines a blocked route on the spot.',
            who='Everyone on shift. The closing supervisor makes the last check.', freq='At all times. Check once before closing each day.',
            steps=['Walk from the dining area to the back door, then from the kitchen to the back door. Nothing may be in the way.', 'Keep stock, bins, gas cylinders and furniture away from both sides of the back door.', 'During opening hours the back door stays unlocked and opens from inside with one push.', 'Put deliveries into the store within 30 minutes. Do not leave them in a walkway.', 'If you see something in the way, move it now. Do not wait for someone else.'],
            records=['This item on the closing checklist'],
            photos=["The inside and outside of this outlet's back door.", "This outlet's escape route."]))

art(5, FIRE, 'all', image=('gas-leak-check', '在接头涂肥皂水：冒泡表示漏气，不冒泡表示正常', 'Brush soapy water on the joint: bubbles mean a leak, no bubbles mean it is sound'),
    zh=dict(title='Gas 桶：存放、换桶与漏气', why='Gas 漏出来比空气重，会积在地面，一个火花就能爆。Bomba 会数桶数。',
            who='厨房主管负责换桶和查漏；每个人都要会处理漏气。', freq='每次换桶后查漏；每天打烊关总阀。',
            steps=['店里最多放 5 桶，包括在用的和备用的。', 'Gas 桶直立放，远离炉火和热源，不放在逃生通道上。', '换桶后，在调压器和软管接头涂肥皂水。', '冒泡就是漏气：关阀，重新接好，再试一次。', '还是冒泡，这桶不要用，联系 gas 供应商。', '软管有裂纹或变硬就换掉。', '每天打烊时关掉每一桶的阀门。'],
            extra=('闻到 gas 味时', ['不要开关任何电器或电灯，不要点火。', '关掉 gas 桶的阀门。', '打开所有门，让 gas 散出去。', '请所有人离开店内。', '到店外才打电话给经理和 gas 供应商。', '味道很浓或关不掉，打 999。']),
            records=['换桶日期和查漏结果'],
            notes=['“单店最多 5 桶”的规定出处。请消防承包商或 gas 供应商确认。'],
            photos=['本店 gas 桶的存放位置。', '阀门的近照，标出关的方向。']),
    en=dict(title='Gas cylinders: storage, changing and leaks', why='Leaked gas is heavier than air. It gathers at floor level, and one spark can set it off. Bomba counts the cylinders.',
            who='The kitchen supervisor changes cylinders and checks for leaks. Everyone must know what to do in a leak.', freq='Check for leaks after every change. Close the valves at closing every day.',
            steps=['Keep no more than 5 cylinders in the outlet, counting those in use and spares.', 'Stand cylinders upright, away from burners and heat, and out of the escape route.', 'After changing a cylinder, brush soapy water on the regulator and hose joints.', 'Bubbles mean a leak: close the valve, refit the joint and test again.', 'If it still bubbles, do not use the cylinder. Call the gas supplier.', 'Replace a hose that is cracked or has gone hard.', 'At closing each day, close the valve on every cylinder.'],
            extra=('If you smell gas', ['Do not touch any switch or light. Do not light anything.', 'Close the valve on the cylinders.', 'Open every door to let the gas out.', 'Get everyone out of the outlet.', 'Phone the manager and the gas supplier from outside.', 'If the smell is strong or the valve will not close, call 999.']),
            records=['The date of each cylinder change and the leak test result'],
            notes=['The source of the 5-cylinder limit. Ask the fire contractor or the gas supplier.'],
            photos=["Where this outlet's cylinders are kept.", 'A close-up of the valve, marked with the direction that closes it.']))

art(6, FIRE, 'all',
    zh=dict(title='发生火灾时', why='人比店重要。每个人都要知道先做什么，不用等指示。',
            who='当班的每一位员工；当班最高职位的人负责点名。', freq='入职第一周学一次；每年全店演练一次。',
            steps=['大声喊“着火了”，让所有人知道。', '火比垃圾桶小而且你会用灭火器，就扑灭它（见《灭火器：怎么用》）。否则直接做下一步。', '安全的话，关掉 gas 阀门。', '带顾客从最近的出口离开。不要回去拿东西。', '到集合点。当班最高职位的人点名，确认同事和顾客都出来了。', '打 999，说清楚：店名、地址、什么在烧、有没有人被困。', '打给分店经理和老板。', 'Bomba 说安全之前，任何人不能回到店内。'],
            records=['事发经过：时间、起火位置、怎么处理'],
            photos=['本店的集合点。']),
    en=dict(title='If there is a fire', why='People matter more than the shop. Everyone must know what to do first, without waiting to be told.',
            who='Everyone on shift. The most senior person on shift takes the roll call.', freq='Learn it in your first week. The whole outlet practises once a year.',
            steps=['Shout "Fire!" so everyone knows.', 'If the fire is smaller than a waste bin and you know how, put it out (see "Fire extinguisher: how to use it"). If not, go straight to the next step.', 'If it is safe, close the gas valves.', 'Lead customers out through the nearest exit. Do not go back for belongings.', 'Go to the assembly point. The most senior person on shift takes a roll call of staff and checks customers are out.', 'Call 999. Say the outlet name, the address, what is burning and whether anyone is trapped.', 'Phone the outlet manager and the owner.', 'Nobody goes back in until Bomba says it is safe.'],
            records=['What happened: the time, where it started and what was done'],
            photos=["This outlet's assembly point."]))

# ---------------------------------------------------------------- Food Safety
art(1, FOOD, 'all', image=('handwash', '洗手六步：冲湿、取皂、搓手心、搓手背指缝 20 秒、冲净、用纸巾擦干', 'Six steps: wet, soap, rub palms, rub backs and between fingers for 20 seconds, rinse, dry with a paper towel'),
    zh=dict(title='个人卫生与洗手', why='大部分食物中毒是由手带来的。KKM 检查时会看员工的手、制服和洗手盆。',
            who='每一位接触食物、饮料或器具的员工。', freq='每次上班，以及下面列出的每个时刻。',
            steps=['冲湿双手。', '取洗手液。', '搓手心。', '搓手背、指缝、拇指和指甲，共 20 秒。', '用清水冲净。', '用纸巾擦干，再用那张纸巾关水龙头。'],
            extra=('什么时候洗手', ['开工前', '上厕所后', '碰过生食、垃圾、钱或手机之后', '咳嗽、打喷嚏或摸脸之后', '休息回来之后']),
            extra2=('上班时的要求', ['穿干净的制服和围裙。', '头发扎好，戴帽子或发网。', '指甲剪短，不涂指甲油。', '不戴戒指、手表和手链。', '伤口用防水胶布包好，再戴手套。', '拉肚子、呕吐或发烧时告诉经理，不要处理食物。']),
            records=['不需要记录'],
            photos=['本店的洗手盆，配齐洗手液和纸巾。']),
    en=dict(title='Personal hygiene and handwashing', why='Most food poisoning is carried on hands. KKM looks at staff hands, uniforms and the handwash basin.',
            who='Everyone who touches food, drinks or utensils.', freq='Every shift, and at each of the moments listed below.',
            steps=['Wet your hands.', 'Take soap.', 'Rub your palms together.', 'Rub the backs of your hands, between your fingers, your thumbs and your nails, for 20 seconds in all.', 'Rinse with clean water.', 'Dry with a paper towel, then use that towel to turn off the tap.'],
            extra=('When to wash', ['Before starting work', 'After using the toilet', 'After touching raw food, rubbish, money or your phone', 'After coughing, sneezing or touching your face', 'After a break']),
            extra2=('At work', ['Wear a clean uniform and apron.', 'Tie your hair back and wear a cap or hairnet.', 'Keep nails short and unpolished.', 'Wear no rings, watches or bracelets.', 'Cover a wound with a waterproof plaster, then a glove.', 'If you have diarrhoea, vomiting or a fever, tell the manager and do not handle food.']),
            records=['None'],
            photos=["This outlet's handwash basin, stocked with soap and paper towels."]))

art(2, FOOD, 'managers',
    zh=dict(title='食物处理课程（Kursus Pengendali Makanan）', why='《食品卫生条例 2009》要求食物处理人员受过训练。KKM 会逐个看证书。',
            who='分店经理安排；员工去上课。', freq='每位新员工入职 1 个月内上课。',
            steps=['列出所有接触食物、饮料或器具的员工，包括兼职。', '找出还没有证书的人。', '向 KKM 认可的培训机构报名。', '上课当天排班让他能去。', '拿到证书后复印一份，放进' + FOLDER_ZH + '。', '在员工名单上记下证书日期。'],
            records=['每位员工的证书副本', '员工名单上的证书日期'],
            notes=['证书是否有有效期。', '有些检查员现场接受 60% 员工持证。法规的要求是全部，本店以 100% 为目标。'],
            photos=['一张证书样本。']),
    en=dict(title='Food handler course (Kursus Pengendali Makanan)', why='The Food Hygiene Regulations 2009 require food handlers to be trained. KKM checks certificates one by one.',
            who='The outlet manager arranges it. Staff attend.', freq='Each new staff member attends within 1 month of joining.',
            steps=['List everyone who touches food, drinks or utensils, part-timers included.', 'Find those with no certificate.', 'Book them with a KKM-recognised training provider.', 'Roster them so they can attend.', 'Copy the certificate into the ' + FOLDER_EN + '.', 'Note the certificate date on the staff list.'],
            records=["A copy of each staff member's certificate", 'Certificate dates on the staff list'],
            notes=['Whether the certificate expires.', 'Some inspectors accept 60% of staff on site. The regulations ask for all, and this outlet aims for 100%.'],
            photos=['A sample certificate.']))

art(3, FOOD, 'managers',
    zh=dict(title='Typhoid 预防针（Suntikan Typhoid）', why='《食品卫生条例 2009》不准雇用没打 Typhoid 针的食物处理人员，本地和外籍员工都一样。',
            who='分店经理安排；员工去打。', freq='新员工开工前打；之后每 3 年补打一次。',
            steps=['新员工入职时，问他要 Typhoid 打针卡。', '没有卡或已过期，安排他到诊所打针，打完才处理食物。', '复印打针卡，放进' + FOLDER_ZH + '。', '把到期日（打针日加 3 年）记在员工名单上。', '每月 1 号看名单，3 个月内到期的人安排补打。'],
            records=['每位员工的打针卡副本', '员工名单上的到期日'],
            notes=['有些检查员现场接受 60% 员工已打。法规的要求是全部，本店以 100% 为目标。', '打针费用由公司还是员工承担。'],
            photos=['一张打针卡样本，标出日期在哪里。']),
    en=dict(title='Typhoid vaccination (Suntikan Typhoid)', why='The Food Hygiene Regulations 2009 bar an employer from using a food handler who has not had the typhoid vaccination. Local and foreign staff alike.',
            who='The outlet manager arranges it. Staff attend.', freq='Before a new staff member starts. Then every 3 years.',
            steps=['When someone joins, ask for their typhoid vaccination card.', 'If there is no card or it has expired, send them to a clinic. They handle food only after the injection.', 'Copy the card into the ' + FOLDER_EN + '.', 'Note the expiry date (injection date plus 3 years) on the staff list.', 'On the 1st of each month, check the list and book anyone due within 3 months.'],
            records=["A copy of each staff member's vaccination card", 'Expiry dates on the staff list'],
            notes=['Some inspectors accept 60% of staff on site. The regulations ask for all, and this outlet aims for 100%.', 'Whether the company or the staff member pays for the injection.'],
            photos=['A sample vaccination card, showing where the date is.']))

art(4, FOOD, 'managers',
    zh=dict(title='FoSIM 食品场所注册', why='每个食品场所都要在 KKM 的 FoSIM 系统注册。没有证书或证书过期，KKM 可以开罚单。',
            who='分店经理。', freq='开业前注册一次；每 3 年续一次。',
            steps=['在 fosim.moh.gov.my 用公司账号登录。', '新店：填写场所资料，上传公司注册文件，提交。', '批准后打印证书。', '把证书挂在店内（见《证照上墙》）。', '把到期日记进《到期日一览》。', '到期前至少 30 天在 FoSIM 里续期。'],
            records=['证书副本', 'FoSIM 账号由谁保管'],
            notes=['续期期限以证书上写的为准。']),
    en=dict(title='FoSIM food premises registration', why="Every food premises must be registered in KKM's FoSIM system. With no certificate, or an expired one, KKM can fine the outlet.",
            who='The outlet manager.', freq='Register once before opening. Renew every 3 years.',
            steps=['Sign in at fosim.moh.gov.my with the company account.', 'For a new outlet: fill in the premises details, upload the company registration documents and submit.', 'Print the certificate once it is approved.', 'Display it in the outlet (see "Licences on display").', 'Enter the expiry date in "Expiry dates at a glance".', 'Renew in FoSIM at least 30 days before it expires.'],
            records=['A copy of the certificate', 'Who holds the FoSIM account'],
            notes=['The renewal deadline is the one printed on the certificate.']))

art(5, FOOD, 'all', image=('pest-signs', '四种迹象：粪便、被咬破的包装、蟑螂、苍蝇', 'Four signs: droppings, gnawed packaging, cockroaches, flies'),
    zh=dict(title='虫害防治', why='老鼠和蟑螂会污染食物。DBKL 和 KKM 看到虫害迹象可以当场勒令关店。',
            who='每位员工每天留意；分店经理管理虫害防治公司。', freq='每天开店和打烊时看一次；虫害防治公司按合约上门。',
            steps=['开店时看地面、货架底下和水槽下面，有没有上面四种迹象。', '看到任何一种，拍照，马上告诉经理。', '食物全部加盖或装进密封容器，不放在地上。', '垃圾桶加盖，每天打烊前清空。', '打烊时擦干水槽和地面，不留食物残渣。', '发现墙、门或管道周围有缝，告诉经理找人封。', '虫害防治公司上门时陪同，拿回服务报告。'],
            extra=('不要做的事', ['不要在食物或器具附近自己喷杀虫剂。', '不要移动或丢掉虫害防治公司放的诱饵盒。']),
            records=['虫害防治合约', '每次上门的服务报告', '发现虫害的日期和处理方式'],
            photos=['一份服务报告样本。', '本店诱饵盒的位置。']),
    en=dict(title='Pest control', why='Rats and cockroaches contaminate food. DBKL and KKM can close an outlet on the spot when they see signs of pests.',
            who='Every staff member watches daily. The outlet manager handles the pest control company.', freq='Look at opening and closing each day. The pest control company visits as the contract says.',
            steps=['At opening, look at the floor, under shelves and under sinks for the four signs above.', 'If you see any, photograph it and tell the manager at once.', 'Keep all food covered or in sealed containers, and off the floor.', 'Keep bins covered. Empty them before closing each day.', 'At closing, wipe sinks and floors dry and leave no food scraps.', 'If you find a gap around a wall, door or pipe, tell the manager so it can be sealed.', 'Stay with the pest control technician during the visit and collect the service report.'],
            extra=('What not to do', ['Do not spray insecticide yourself near food or utensils.', 'Do not move or throw away the bait boxes the pest control company sets.']),
            records=['Pest control contract', 'The service report from each visit', 'The date of any sighting and what was done'],
            photos=['A sample service report.', "Where the bait boxes are in this outlet."]))


def esc(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


def ul(items, tag='ul'):
    return f'<{tag}>' + ''.join(f'<li>{esc(i)}</li>' for i in items) + f'</{tag}>'


def body(a, lang):
    d, h = a[lang], H[lang]
    out = [f'<h2>{h["why"]}</h2><p>{esc(d["why"])}</p>',
           f'<h2>{h["who"]}</h2><p>{esc(d["who"])}</p>',
           f'<h2>{h["freq"]}</h2><p>{esc(d["freq"])}</p>']
    if 'table' in d:
        head, rows = d['table']
        out.append('<table><tr>' + ''.join(f'<th>{esc(c)}</th>' for c in head) + '</tr>'
                   + ''.join('<tr>' + ''.join(f'<td>{esc(c)}</td>' for c in r) + '</tr>' for r in rows) + '</table>')
    out.append(f'<h2>{h["steps"]}</h2>')
    if d.get('lead'):
        out.append(f'<p>{esc(d["lead"])}</p>')
    if a['image']:
        name, alt_zh, alt_en = a['image']
        out.append(f'<img data-path="seed/{name}.png" alt="{esc(alt_zh if lang == "zh" else alt_en)}">')
    out.append(ul(d['steps'], 'ol'))
    for key in ('extra', 'extra2'):
        if key in d:
            out.append(f'<h2>{esc(d[key][0])}</h2>' + ul(d[key][1]))
    out.append(f'<h2>{h["records"]}</h2>' + ul(d['records']))
    if d.get('notes'):
        out.append(f'<h2>{h["notes"]}</h2>' + ul(d['notes']))
    if d.get('photos'):
        out.append(f'<h2>{h["photos"]}</h2><p>{h["photo_lead"]}</p>' + ul(d['photos']))
    return ''.join(out)


def main():
    CAT_NO = {OC: 1, FIRE: 2, FOOD: 3}
    rows = []
    for a in A:
        uid = f'b0000000-0000-4000-8000-0000000{CAT_NO[a["cat"]]}{a["n"]:04d}'
        for lang in ('zh', 'en'):
            assert '$sop$' not in body(a, lang)
        rows.append(f"  ('{uid}'::uuid, '{a['cat']}', {a['n'] * 10}, '{a['audience']}',\n"
                    f"   $sop${a['zh']['title']}$sop$, $sop${body(a, 'zh')}$sop$,\n"
                    f"   $sop${a['en']['title']}$sop$, $sop${body(a, 'en')}$sop$)")

    sql = f'''-- GENERATED by scripts/handbook-sops.py. Edit the text there, not here.
-- Outlet SOPs, one article each, in Chinese and English ({len(A)} articles).
-- Run after migration-2026-12-10-handbook-images.sql and after the diagrams are uploaded
-- (scripts/handbook-upload-diagrams.sh). Idempotent: an article that exists is left alone,
-- so text edited in the app is never overwritten.

insert into handbook_categories (name, sort_order)
select v.name, v.sort_order
  from (values ('Fire Safety', 20), ('Food Safety', 30)) as v(name, sort_order)
 where not exists (select 1 from handbook_categories c where lower(c.name) = lower(v.name));

-- HR moves below the three compliance categories, if nobody has reordered it.
update handbook_categories set sort_order = 40 where name = 'HR' and sort_order = 20;

insert into handbook_articles (id, category_id, sort_order, audience, status, title_zh, body_zh, title_en, body_en)
select v.id, c.id, v.sort_order, v.audience, 'published', v.title_zh, v.body_zh, v.title_en, v.body_en
  from (values
{(',' + chr(10)).join(rows)}
  ) as v(id, category, sort_order, audience, title_zh, body_zh, title_en, body_en)
  join handbook_categories c on c.name = v.category
 where not exists (select 1 from handbook_articles a where a.id = v.id);

-- The first article becomes the overview and stays at the top of its category.
-- Its two figures are corrected only if nobody has edited it in the app (updated_by is null).
update handbook_articles
   set sort_order = 0,
       body_zh = replace(replace(replace(body_zh,
         $o$<p>待确认：60% 是否为官员现场的宽限线。《食品卫生条例 2009》的要求可能是所有食物处理人员都要上课和打针，建议以 100% 为目标，新员工入职就安排。</p>$o$, $o$<p>有些检查员现场接受 60%。《食品卫生条例 2009》的要求是所有食物处理人员，本店以 100% 为目标，新员工入职就安排。每一项的做法见各篇 SOP。</p>$o$),
         '<td>60% 以上员工持证；证书副本存档</td>', '<td>所有食物处理人员持证；证书副本存档</td>'),
         '<td>60% 以上员工已打；打针卡副本存档</td>', '<td>所有食物处理人员已打，每 3 年补打；打针卡副本存档</td>'),
       body_en = replace(replace(replace(body_en,
         $o$<p>To confirm: whether 60% is only the line inspectors accept on site. The Food Hygiene Regulations 2009 may require every food handler to be trained and vaccinated. Aim for 100% and arrange both when a new staff member joins.</p>$o$, $o$<p>Some inspectors accept 60% on site. The Food Hygiene Regulations 2009 cover every food handler, so this outlet aims for 100% and arranges both when a new staff member joins. Each item has its own SOP with the steps.</p>$o$),
         '<td>At least 60% of staff hold the certificate. Keep copies on file.</td>', '<td>Every food handler holds the certificate. Keep copies on file.</td>'),
         '<td>At least 60% of staff are vaccinated. Keep copies of the vaccination cards on file.</td>', '<td>Every food handler is vaccinated, and again every 3 years. Keep copies of the vaccination cards on file.</td>')
 where title_zh = '拿到 License 后：各部门检查清单' and updated_by is null;

update handbook_articles set sort_order = 0
 where title_zh = '拿到 License 后：各部门检查清单' and sort_order <> 0;
'''
    out = os.path.join(os.path.dirname(__file__), '..', 'supabase', 'seed-2026-12-10-handbook-sops.sql')
    with open(out, 'w') as f:
        f.write(sql)
    print(len(A), 'articles,', len(sql), 'chars')


if __name__ == '__main__':
    main()
