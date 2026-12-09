#!/usr/bin/env python3
"""Builds supabase/seed-2026-12-12-handbook-food-safety-sops.sql: five more Food Safety
SOPs, in Chinese and English, in the same six-part shape as the outlet SOPs.

They cover what the food handler course (Kursus Pengendali Makanan) teaches and the
existing articles do not: dress, chopping boards, rubbish, handling and temperatures,
storage and stock rotation. Every rule marked (Reg N) was read in the Food Hygiene
Regulations 2009; the rest is common kitchen practice and says so.

Edit the text here and re-run; the SQL is generated and only inserts articles that
are not there yet, so text edited in the app is never overwritten.
"""
import importlib.util
import os

HERE = os.path.dirname(__file__)
spec = importlib.util.spec_from_file_location('sops', os.path.join(HERE, 'handbook-sops.py'))
sops = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sops)

A = []


def art(n, audience, zh, en):
    A.append(dict(n=n, cat='Food Safety', audience=audience, image=None, zh=zh, en=en))


art(6, 'all',
    zh=dict(title='制服与穿着',
            why='衣服、头发和饰物会把脏东西带进食物。《食品卫生条例 2009》第 32、33 条规定了食物处理人员的穿着，穿着不合格最高可罚 RM 1,000。',
            who='每一位接触食物、饮料或器具的员工。分店经理开工前检查。', freq='每次上班。',
            steps=['到店后才换上制服和围裙，不要穿着围裙上下班。',
                   '穿干净的制服，围裙或罩衣要浅色。',
                   '头发扎好，戴帽子或发网，把头发全部包住。',
                   '穿包脚的鞋子，不穿拖鞋。',
                   '摘下戒指、手表、手链、别针和其他饰物。',
                   '指甲剪短，保持干净。',
                   '围裙口袋里不放手机、笔、钱等会污染食物的东西。',
                   '上厕所前先脱下围裙和帽子，回来洗手后再穿上。',
                   '下班时把围裙和帽子放进储物柜，不带出店外。'],
            extra=('法规怎么说', ['第 32 条：穿干净、合适的衣服，加上浅色罩衣或浅色围裙、头套和鞋子。',
                             '第 32 条：这些工作服只能在店内穿，不用时放在柜子或储物柜里。',
                             '第 33 条：指甲要短而干净；上厕所前脱下罩衣、头套或围裙；不戴首饰、手表、别针或其他饰物。']),
            records=['不需要记录'],
            notes=['本店围裙的颜色是否算浅色。', '结婚戒指是否允许佩戴。法规的写法是一律不戴。'],
            photos=['一位穿戴整齐的员工：制服、围裙、帽子、鞋子。', '本店的员工储物柜。']),
    en=dict(title='Uniform and dress',
            why='Clothes, hair and jewellery carry dirt into food. Regulations 32 and 33 of the Food Hygiene Regulations 2009 set out what a food handler wears. The fine for wrong clothing is up to RM 1,000.',
            who='Everyone who touches food, drinks or utensils. The outlet manager checks before the shift starts.', freq='Every shift.',
            steps=['Change into your uniform and apron at the outlet. Do not travel in your apron.',
                   'Wear a clean uniform. The apron or overall must be light-coloured.',
                   'Tie your hair back and cover all of it with a cap or hairnet.',
                   'Wear closed shoes, not slippers.',
                   'Take off rings, watches, bracelets, pins and other accessories.',
                   'Keep your nails short and clean.',
                   'Keep phones, pens, money and anything else that could contaminate food out of your apron pockets.',
                   'Take off your apron and cap before you go to the toilet. Wash your hands when you come back, then put them on again.',
                   'At the end of the shift, leave your apron and cap in your locker. Do not take them out of the outlet.'],
            extra=('What the regulations say', ['Regulation 32: clean, suitable clothing, plus a light-coloured overall or light-coloured apron, a head cover and footwear.',
                                               'Regulation 32: this work clothing is worn only in the food premises and kept in a cupboard or locker when not in use.',
                                               'Regulation 33: short, clean fingernails; remove the overall, head cover or apron before visiting the toilet; no jewellery, watches, pins or other accessories.']),
            records=['None'],
            notes=["Whether this outlet's apron colour counts as light-coloured.", 'Whether a wedding ring is allowed. The regulation says no jewellery at all.'],
            photos=['A staff member correctly dressed: uniform, apron, cap, shoes.', "This outlet's staff lockers."]))

art(7, 'all',
    zh=dict(title='砧板与生熟分开',
            why='生肉、生海鲜上的细菌会经过砧板和刀传到熟食上。《食品卫生条例 2009》第 35 条规定生食和熟食必须用不同的砧板。',
            who='每一位备料和处理食物的员工。', freq='每次切东西。',
            table=(['颜色', '用途'],
                   [['红', '生肉、生禽'], ['蓝', '生鱼、海鲜'], ['黄', '熟肉'],
                    ['绿', '蔬菜、水果、沙拉'], ['棕', '根茎类蔬菜'], ['白', '面包、乳制品']]),
            lead='上面的颜色分类是餐饮业通用的做法，不是法规。法规只要求生熟分开。',
            steps=['切之前先看要切的是什么，拿对应颜色的砧板。',
                   '生食的砧板和刀，不拿来切熟食或即食的食物。',
                   '切完一种食物，把砧板和刀拿去洗，不要只用布擦。',
                   '用洗洁精和热水洗，冲净，再消毒。',
                   '把砧板竖着放在架子上晾干，不要叠在一起。',
                   '砧板有裂痕、深刀痕或发黑时告诉经理换新的。',
                   '装过生食的盘子和容器，清洗消毒后才用来装熟食。'],
            extra=('法规怎么说', ['第 35 条：生食和熟食用不同的砧板。',
                             '第 35 条：砧板不能有破损，要能方便地拿起来清洗。',
                             '第 35 条：用过生食的器具和容器，清洗消毒后才能用于熟食。']),
            records=['不需要记录'],
            notes=['本店采用上面这六种颜色，还是只分生、熟两种。', '消毒用什么、怎么稀释。'],
            photos=['本店的砧板架，看得到每种颜色。', '贴在备料区的颜色对照表。']),
    en=dict(title='Chopping boards: keep raw and cooked apart',
            why='Bacteria on raw meat and seafood travel to cooked food on boards and knives. Regulation 35 of the Food Hygiene Regulations 2009 requires a different cutting board for raw and for cooked food.',
            who='Everyone who preps or handles food.', freq='Every time you cut something.',
            table=(['Colour', 'Used for'],
                   [['Red', 'Raw meat and poultry'], ['Blue', 'Raw fish and seafood'], ['Yellow', 'Cooked meat'],
                    ['Green', 'Vegetables, fruit and salad'], ['Brown', 'Root vegetables'], ['White', 'Bread and dairy']]),
            lead='The colours above are common kitchen practice, not law. The law only requires raw and cooked to be kept apart.',
            steps=['Look at what you are about to cut and take the board in that colour.',
                   'Never use a raw-food board or knife for cooked or ready-to-eat food.',
                   'When you finish one food, wash the board and knife. Wiping with a cloth is not enough.',
                   'Wash with detergent and hot water, rinse, then sanitise.',
                   'Stand boards upright in the rack to dry. Do not stack them.',
                   'Tell the manager when a board is cracked, deeply scored or turning black, so it can be replaced.',
                   'A plate or container that held raw food is washed and sanitised before it holds cooked food.'],
            extra=('What the regulations say', ['Regulation 35: a different cutting board for raw and cooked food.',
                                               'Regulation 35: a cutting board must not be defective and must be easy to remove for cleaning.',
                                               'Regulation 35: appliances and containers used for raw food are cleaned and made sanitary before they are used for cooked food.']),
            records=['None'],
            notes=['Whether this outlet uses all six colours or only two boards, raw and cooked.', 'Which sanitiser to use and how to dilute it.'],
            photos=["This outlet's board rack, showing each colour.", 'The colour chart on the wall of the prep area.']))

art(8, 'all',
    zh=dict(title='垃圾与垃圾桶',
            why='敞开的垃圾会招来苍蝇、蟑螂和老鼠，也会污染旁边的食物。《食品卫生条例 2009》第 17 条规定垃圾要放进可以盖上的容器，并尽快清走。',
            who='每位员工随手盖好；打烊的员工负责清空和清洗。', freq='垃圾桶满了就倒；每天打烊前至少倒一次。',
            steps=['厨房和吧台只用有盖的垃圾桶，最好是脚踏式的。',
                   '垃圾桶里套垃圾袋。',
                   '丢完垃圾把盖子盖好，不要让它一直开着。',
                   '垃圾到了八分满就绑好袋口拿走，不要压实再塞。',
                   '把垃圾拿到大楼指定的垃圾房，不放在后门或走道。',
                   '碰过垃圾或垃圾桶之后洗手。',
                   '每天打烊前清空所有垃圾桶，用洗洁精刷洗桶身和盖子，倒扣晾干。',
                   '垃圾桶破了或盖子盖不紧，告诉经理换新的。'],
            extra=('法规怎么说', ['第 17 条：厨余和垃圾要尽快从有食物的地方清走，不能堆积。',
                             '第 17 条：垃圾要放进可盖上的容器。容器要完好、易清洗，必要时消毒。',
                             '第 17 条：存放垃圾的地方要保持干净，防止动物和虫害。']),
            records=['不需要记录'],
            notes=['大楼垃圾房的位置和开放时间。', '用过的食用油怎么处理、由谁回收。'],
            photos=['本店的有盖垃圾桶。', '大楼垃圾房的位置。']),
    en=dict(title='Rubbish and bins',
            why='Open rubbish draws flies, cockroaches and rats, and contaminates food nearby. Regulation 17 of the Food Hygiene Regulations 2009 requires refuse to go into closable containers and to be removed as soon as possible.',
            who='Every staff member keeps bins closed. Whoever closes the outlet empties and washes them.', freq='Empty a bin when it is full, and at least once a day before closing.',
            steps=['Use only bins with lids in the kitchen and bar, pedal bins where possible.',
                   'Line each bin with a bag.',
                   'Close the lid after you use the bin. Do not leave it propped open.',
                   'When a bin is about four-fifths full, tie the bag and take it out. Do not press the rubbish down to fit more in.',
                   "Take the rubbish to the building's refuse room. Do not leave it at the back door or in a corridor.",
                   'Wash your hands after touching rubbish or a bin.',
                   'Before closing each day, empty every bin, scrub the bin and lid with detergent, and leave them upside down to dry.',
                   'Tell the manager when a bin is broken or its lid no longer closes, so it can be replaced.'],
            extra=('What the regulations say', ['Regulation 17: food waste and refuse are removed from rooms where food is present as soon as possible, so they do not pile up.',
                                               'Regulation 17: refuse goes into closable containers, kept in good condition, easy to clean and disinfected where necessary.',
                                               'Regulation 17: refuse stores are kept clean and free of animals and pests.']),
            records=['None'],
            notes=["Where the building's refuse room is and when it is open.", 'How used cooking oil is disposed of and who collects it.'],
            photos=["This outlet's lidded bins.", "The building's refuse room."]))

art(9, 'all',
    zh=dict(title='食物处理与温度',
            why='细菌在 5°C 到 60°C 之间繁殖得最快。《食品卫生条例 2009》第 35、36、38 条规定了怎么碰食物、热食和冷食要保持的温度。',
            who='每一位备料、烹煮和出餐的员工。', freq='每次处理食物；每天开店时看一次冰箱温度。',
            table=(['项目', '温度', '出处'],
                   [['热食保温', '60°C 以上', '第 36 条'],
                    ['冷藏', '本店目标 0°C 至 5°C', '第 38 条允许 −1°C 至 10°C'],
                    ['冷冻', '−18°C 或更低', '第 38 条'],
                    ['危险温度带', '5°C 至 60°C', '行业惯例']]),
            steps=['每天开店时看冰箱和冷冻柜的温度。超出上表就告诉经理。',
                   '即食的食物不用手直接拿，用夹子、勺子或手套。',
                   '手套破了、碰过生食或其他东西之后换新的。',
                   '不用嘴吹开塑料袋或包装。',
                   '冷藏的食物用多少拿多少，用完马上放回冰箱。',
                   '在冰箱里解冻，下面放盘子接水，把水倒掉。不要放在台面上解冻。',
                   '解冻过的食物不再放回冷冻。',
                   '煮好后要冷吃的食物，分成小份尽快降温，再放进冰箱。',
                   '冰块只用饮用水制作，用冰铲取，不用手或杯子舀。',
                   '有异味、变色、发黏或包装鼓胀的原料不用，告诉经理。',
                   '处理食物的时候不扫地、不擦墙。'],
            extra=('法规怎么说', ['第 36 条：不能徒手处理没有包装的食物，也要防止顾客徒手碰。',
                             '第 36 条：不能用嘴吹开袋子或包装。',
                             '第 36 条：要热着供应的食物，保温在 60°C 以上。',
                             '第 36 条：解冻时要控制温度，把解冻流出的水排干。',
                             '第 35 条：零售的冷冻食物解冻后不能再冷冻。',
                             '第 35 条：接触食物的冰块要用饮用水制作。',
                             '第 35 条：处理食物时不能扫地、擦墙或掸天花板。',
                             '第 36、38 条：冷链不能中断，只允许短时间离开温控。']),
            records=['温度超标的日期、读数和处理方式'],
            notes=['是否每天把冰箱温度记下来，记在哪里。',
                   '食物在室温下最多可以放多久。澳洲指南是累计 2 小时内放回冰箱、超过 4 小时丢弃，马来西亚法规没有写具体时间。',
                   '本店有没有探针温度计。'],
            photos=['本店冰箱和冷冻柜的温度显示在哪里。']),
    en=dict(title='Handling food and temperatures',
            why='Bacteria multiply fastest between 5°C and 60°C. Regulations 35, 36 and 38 of the Food Hygiene Regulations 2009 set out how food is touched and the temperatures hot and cold food must hold.',
            who='Everyone who preps, cooks or serves food.', freq='Every time you handle food. Check the fridge temperatures once a day at opening.',
            table=(['Item', 'Temperature', 'Source'],
                   [['Hot holding', 'Above 60°C', 'Regulation 36'],
                    ['Chilled', 'This outlet aims for 0°C to 5°C', 'Regulation 38 allows −1°C to 10°C'],
                    ['Frozen', '−18°C or colder', 'Regulation 38'],
                    ['Danger zone', '5°C to 60°C', 'Common practice']]),
            steps=['At opening each day, read the fridge and freezer temperatures. Tell the manager if one is outside the table above.',
                   'Do not touch ready-to-eat food with bare hands. Use tongs, a spoon or gloves.',
                   'Change gloves when they tear, and after touching raw food or anything else.',
                   'Do not blow into a bag or wrapper to open it.',
                   'Take out only as much chilled food as you need, and put the rest back in the fridge straight away.',
                   'Thaw in the fridge, on a tray that catches the liquid, and pour the liquid away. Do not thaw on the counter.',
                   'Do not refreeze food that has been thawed.',
                   'Food cooked to be served cold is split into small portions, cooled quickly and put in the fridge.',
                   'Make ice only from drinking water. Use the ice scoop, never your hand or a cup.',
                   'Do not use an ingredient that smells off, has changed colour, feels slimy or comes in a swollen pack. Tell the manager.',
                   'Do not sweep the floor or wipe the walls while food is being handled.'],
            extra=('What the regulations say', ['Regulation 36: unwrapped food is not handled with bare hands, and customers are kept from doing so.',
                                               'Regulation 36: do not use your breath to open a bag or wrapper.',
                                               'Regulation 36: food to be served hot is kept above 60°C.',
                                               'Regulation 36: thawing is temperature-controlled and the run-off liquid is drained.',
                                               'Regulation 35: frozen food for retail sale is not refrozen after thawing.',
                                               'Regulation 35: ice that touches food is made from potable water.',
                                               'Regulation 35: no sweeping, wall cleaning or ceiling dusting while food is being handled.',
                                               'Regulations 36 and 38: the cold chain is not broken. Only a limited time outside temperature control is allowed.']),
            records=['Any temperature outside the limits: the date, the reading and what was done'],
            notes=['Whether fridge temperatures are written down every day, and where.',
                   'How long food may sit at room temperature. Australian guidance is back in the fridge within 2 hours in total and thrown away after 4. The Malaysian regulations give no figure.',
                   'Whether this outlet has a probe thermometer.'],
            photos=["Where the temperature shows on this outlet's fridges and freezers."]))

art(10, 'all',
    zh=dict(title='储存与先进先出',
            why='放错位置的食物会被污染，压在后面的旧货会过期。《食品卫生条例 2009》第 38 条规定库存要先进先出，并规定了离地、离墙和分开存放。',
            who='收货和补货的员工；分店经理每周检查。', freq='每次收货和补货；每周查一次到期日。',
            steps=['收货时看到期日和包装。过期、快过期或包装破损的不收，告诉经理。',
                   '开封或分装的原料贴上标签：品名、开封日期、到期日。',
                   '补货时先把旧货拉到前面，新货放在后面。',
                   '取货时拿最前面的。两件货到期日不同，先用到期日早的。',
                   '食物放在架子上，离地至少 20 厘米，离墙至少 15 厘米。不直接放在地上。',
                   '冰箱里熟食和即食的食物放上层，生肉和生海鲜放最下层。',
                   '容易变质的食物装进有盖的容器。',
                   '清洁剂和消毒水放在另外的地方，不和食物放同一个架子或柜子。',
                   '冰箱和冷冻柜不要塞满，留出空隙让冷气流通。',
                   '每周查一次到期日。过期的丢掉，把品名和数量告诉经理。'],
            extra=('法规怎么说', ['第 38 条：库存要定期按先进先出轮换。',
                             '第 38 条：食物离地 20 厘米，离墙 15 厘米。',
                             '第 38 条：生的原料和加工过的食物分开存放，冷藏也要分开。',
                             '第 38 条：食物不和清洁剂、消毒剂放在同一个储存处。',
                             '第 38 条：高风险食物装在密闭容器里，和没有密封或包装的食物分开。',
                             '第 38 条：原料要贴标签。',
                             '第 38 条：冷藏和冷冻的食物不能超过设备的容量。']),
            records=['每件开封原料上的标签', '丢弃的过期原料：日期、品名、数量'],
            notes=['各种原料开封后可以用几天。', '标签贴纸用哪一种、放在哪里。', '快到期的原料是否提前通知经理安排用掉，提前几天。'],
            photos=['本店干货架，看得到离地和离墙的距离。', '冰箱内部，熟食在上、生食在下。', '一张填好的标签。']),
    en=dict(title='Storage and first in, first out',
            why='Food stored in the wrong place gets contaminated, and old stock pushed to the back expires. Regulation 38 of the Food Hygiene Regulations 2009 requires stock to be rotated first in, first out, and sets the gaps from floor and wall and what must be stored apart.',
            who='Whoever receives and restocks. The outlet manager checks weekly.', freq='Every delivery and every restock. Check expiry dates once a week.',
            steps=['On delivery, check the expiry date and the packaging. Refuse anything expired, close to expiry or damaged, and tell the manager.',
                   'Label anything opened or decanted: name, date opened, expiry date.',
                   'When restocking, pull the old stock to the front and put the new stock behind it.',
                   'Take from the front. When two items have different expiry dates, use the earlier one first.',
                   'Keep food on shelves, at least 20 cm above the floor and 15 cm from the wall. Never on the floor.',
                   'In the fridge, cooked and ready-to-eat food goes on the upper shelves. Raw meat and seafood go on the bottom shelf.',
                   'Keep perishable food in covered containers.',
                   'Store cleaning chemicals and sanitiser somewhere else, never on the same shelf or in the same cupboard as food.',
                   'Do not pack fridges and freezers full. Leave gaps so cold air can move.',
                   'Check expiry dates once a week. Throw away anything expired and tell the manager what it was and how much.'],
            extra=('What the regulations say', ['Regulation 38: stock is rotated regularly on a first in, first out basis.',
                                               'Regulation 38: food is kept 20 cm above the floor and 15 cm from the wall.',
                                               'Regulation 38: raw materials and processed food are stored apart, in the fridge as well.',
                                               'Regulation 38: food is not stored in the same facility as cleaning agents and disinfectants.',
                                               'Regulation 38: high-risk food is kept in enclosed containers, apart from food that is not sealed or wrapped.',
                                               'Regulation 38: raw materials and ingredients are labelled.',
                                               'Regulation 38: chilled and frozen food must not exceed the capacity of the storage facility.']),
            records=['The label on each opened ingredient', 'Expired stock thrown away: date, item, quantity'],
            notes=['How many days each ingredient keeps once opened.', 'Which label stickers to use and where they are kept.', 'Whether the manager is told ahead of time about stock close to expiry, and how many days ahead.'],
            photos=["This outlet's dry store shelves, showing the gaps from floor and wall.", 'Inside a fridge: cooked food above, raw food below.', 'A filled-in label.']))


def main():
    rows = []
    for a in A:
        uid = f'b0000000-0000-4000-8000-00000003{a["n"]:04d}'
        for lang in ('zh', 'en'):
            assert '$sop$' not in sops.body(a, lang)
        rows.append(f"  ('{uid}'::uuid, {a['n'] * 10}, '{a['audience']}',\n"
                    f"   $sop${a['zh']['title']}$sop$, $sop${sops.body(a, 'zh')}$sop$,\n"
                    f"   $sop${a['en']['title']}$sop$, $sop${sops.body(a, 'en')}$sop$)")

    sql = f'''-- GENERATED by scripts/handbook-food-safety-sops.py. Edit the text there, not here.
-- {len(A)} more Food Safety SOPs, in Chinese and English: what the food handler course
-- teaches and the first five articles do not cover.
-- Run after seed-2026-12-10-handbook-sops.sql. Idempotent: an article that exists is
-- left alone, so text edited in the app is never overwritten.

insert into handbook_articles (id, category_id, sort_order, audience, status, title_zh, body_zh, title_en, body_en)
select v.id, c.id, v.sort_order, v.audience, 'published', v.title_zh, v.body_zh, v.title_en, v.body_en
  from (values
{(',' + chr(10)).join(rows)}
  ) as v(id, sort_order, audience, title_zh, body_zh, title_en, body_en)
  join handbook_categories c on c.name = 'Food Safety'
 where not exists (select 1 from handbook_articles a where a.id = v.id);
'''
    out = os.path.join(HERE, '..', 'supabase', 'seed-2026-12-12-handbook-food-safety-sops.sql')
    with open(out, 'w') as f:
        f.write(sql)
    print(len(A), 'articles,', len(sql), 'chars')


if __name__ == '__main__':
    main()
