-- First Handbook article: the outlet compliance checklist (owner's notes, 2026-12-04).
-- Run after migration-2026-12-09-handbook.sql. Idempotent: skipped when the title exists.
-- The owner or HR edits it in the app afterwards; this script never overwrites it.
insert into handbook_articles (category_id, title, audience, status, body_html)
select c.id, '拿到 License 后：各部门检查清单', 'managers', 'published', $html$
<p>新店拿到 License 开始营业后，下面五个部门会来检查。每一项都写了店里要准备什么。标有“待确认”的地方还没有向经办人核实。</p>
<h2>1. DBKL（市政局）</h2>
<table>
<tr><th>检查内容</th><th>店里要准备</th></tr>
<tr><td>License 是否与申请的一致</td><td>License 正本挂在店内显眼处；地址、公司名、单位号与实际一致</td></tr>
<tr><td>实际经营的生意是否与申请内容相符</td><td>不超出申请范围经营</td></tr>
<tr><td>外劳与本地人的比例</td><td>外劳人数不能超过本地人；备好员工名单。（待确认：“58 线”规定的条文名称和实际比例）</td></tr>
<tr><td>外劳是否持有对应工作的准证（permit）</td><td>每位外劳的 permit 副本存档；permit 上的行业、雇主要与本店相符</td></tr>
</table>
<h2>2. Bomba（消防局）</h2>
<table>
<tr><th>检查内容</th><th>店里要准备</th></tr>
<tr><td>灭火器</td><td>数量足够、未过期、压力正常，放在容易拿到的位置</td></tr>
<tr><td>出口灯（Exit Sign）与应急灯</td><td>都能亮；停电时应急灯会自动亮</td></tr>
<tr><td>逃生通道</td><td>后门和所有通行区域不能有物品阻挡</td></tr>
<tr><td>Gas 桶数量</td><td>单店最多 5 桶</td></tr>
</table>
<h2>3. KKM（卫生部）</h2>
<table>
<tr><th>检查内容</th><th>店里要准备</th></tr>
<tr><td>Kursus Pengendali Makanan（食物处理课程）</td><td>60% 以上员工持证；证书副本存档</td></tr>
<tr><td>Suntikan Typhoid（伤寒预防针）</td><td>60% 以上员工已打；打针卡副本存档</td></tr>
<tr><td>FoSIM 证书</td><td>店铺在 FoSIM 注册；证书打印备查</td></tr>
<tr><td>Pest control 证书</td><td>与虫害防治公司签约；保留证书和每次服务记录</td></tr>
</table>
<p>待确认：60% 是否为官员现场的宽限线。《食品卫生条例 2009》的要求可能是所有食物处理人员都要上课和打针，建议以 100% 为目标，新员工入职就安排。</p>
<h2>4. Bangunan（建筑部门）</h2>
<ul>
<li>店内装修图纸备一份，实际格局与图纸一致。</li>
</ul>
<h2>5. 店外装修准证</h2>
<ul>
<li>店面外部的装修需要有准证，批文留底。</li>
<li>待确认：负责部门的名称（原笔记写 “Belangcang”，可能是 Perancang），以及招牌准证是否包含在内。</li>
</ul>
<h2>会到期的项目</h2>
<p>下面这些都有到期日，各记一个提醒：</p>
<ul>
<li>License</li>
<li>灭火器</li>
<li>Typhoid 针（一般 3 年有效）</li>
<li>Pest control 合约</li>
<li>外劳 permit</li>
</ul>
$html$
  from handbook_categories c
 where c.name = 'Outlet Compliance'
   and not exists (select 1 from handbook_articles a where a.title = '拿到 License 后：各部门检查清单');
