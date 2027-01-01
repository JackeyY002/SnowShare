# SnowShare 2.0 · 回归对照

旧版测试基准为 333c9a0，对应产品 552abeb。编号按原文件中 test 的顺序。新单测入口为 npm test，浏览器脚本要单独运行。只使用回环端口、虚构身份和隔离库，未包含真实云端结果。

## 旧 35 项

### ledger.test.mjs 全部原位保留

| 原序 | 覆盖 |
|---|---|
| 01 | 整数分与非法输入 |
| 02 | 一分尾差与小于人数的金额 |
| 03 | 权重、人晚、自定义分摊 |
| 04 | 1 至 50 人守恒 |
| 05 | 垫付、消费与未参与租赁 |
| 06 | 付款人不参与及部分还款 |
| 07 | 结清、撤销与补记 |
| 08 | 无效引用、重名、日期及损坏数据 |
| 09 | 先还后删形成反向余额 |
| 10 | 还款顺序不改变剩余方案 |

### ski-trips.test.mjs 全部原位保留

| 原序 | 覆盖 |
|---|---|
| 01 | 按夜入住与按人晚 |
| 02 | 两段车程与分组变化不影响原账 |
| 03 | 还款与退款 |
| 04 | 分项、税、小费与折扣尾差 |
| 05 | 十二人不同小组小额守恒 |
| 06 | 分项错配与坏文件 |
| 07 | 100 趟导入及活动旅程，云端另测 accounts 11 |
| 08 | 大中文文件，单趟请求上限另测 accounts 11 |
| 09 | 超过 24 MiB 的文件提前拒绝 |

### sharing.test.mjs 的 16 项

原文件原样保留在 legacy-v1，仅供追溯。原相对路径及 /api/trips 已失效，不作为新版可执行套件。A 表示 accounts.test.mjs，M 表示 merge.test.mjs，R 表示 receipts.test.mjs。

| 原序 | 处理与新版反例 |
|---|---|
| 01 | 移植 A2–4、9。受邀读写及凭据隔离。退役 since 省略正文和不返回 me 的匿名协议 |
| 02 | 移植 A10、R3–8。其他人改账后按原编号查询，回执集不外泄，过期拒绝自动重写 |
| 03 | 移植 A3–4、9。无效链接、成员权限、换链及停止共享 |
| 04 | 停止共享清空所有账目这一行为已退役。A4 保留领队私账，A8 保证真删除后迟到创建不复活 |
| 05 | 移植 A5、10。坏账、付款人、分组、成员及同额错配，版本和正文不变 |
| 06 | 移植 A10。错误自定义金额拒绝，缺省 values 的旧账保留 |
| 07 | 移植 A5、10 和 R1–8。重放创建与写入不回滚后续变更 |
| 08 | 移植 R4、7，tahoe 与 cloud-long。离线重试合并，逐项读回 |
| 09 | 移植 M1。只标记两端独立新增的相同支出 |
| 10 | 移植 R9。同笔改改及改删均不覆盖先写版本 |
| 11 | 移植 M2、R10–11、tahoe 调用的 double-payment。同时记转账要核对，保留一笔或两笔，第三端仍可写入 |
| 12 | 移植 M3。相邻日期同额需核对，间隔两天保留。跨时区弹窗文案未在真机核验 |
| 13 | 移植 M4。一对多冲突不按一对一处理 |
| 14 | 移植 R6 与 M5。真实两笔等额还款均保留，后续修改丢回执不回退 |
| 15 | 移植 R6。首笔丢回执后另一端添加同额记录，两条原 ID 均在 |
| 16 | 移植 M5。共同 ID 不参与第二笔核对 |

## 旧七份浏览器脚本

旧脚本依赖匿名接口或离线持久化，仅保留历史。以下文件名均在 tests 内，以 .mjs 结尾。

| 旧脚本 | 账号版替代和边界 |
|---|---|
| journeys | sessions、flows、tahoe。空首页、两条创建路线、认领、补名、同名旅程与重开。不能再共用一个已认领的身份 |
| browser | cloud-browser、flows、files、mobile。编辑、双标签、导出导入及窄屏。取消浏览器本地配额测试 |
| interaction | mobile、tahoe。十二人、金额、部分名单复用、撤销与个人清单。输入法事件及短视口为模拟 |
| collaboration | tahoe、cloud-long、receipts.test。离线重试、同额两种决定及第三人修改。关页补传退役 |
| upgrade | upgrade-cloud、recover-cloud.test、files。使用 1.3.1 已安装的真实模块缓存与新应用，保护旧数据。新版离线可重开退役 |
| recovery | sessions、accounts.test、receipts.test。丢回执、撤权、延迟响应、认领竞争。旧队列和匿名登录退役 |
| long-session | cloud-long。十二人三端，逐轮卸载页面、切换付款人、断网、还款、撤销，校验 ID、分摊和净额 |

## 复现

在 test_main 下先运行 npm run check、npm run build:worker、npm run check:versions、npm test。Node 需支持 node:sqlite，浏览器脚本使用本机 Chrome 和项目 .cache/browser 下的 playwright-core。工作区约定为主仓库的 .worktrees/test_main，核对业务源无差异后，可复制主仓库生成的 dist/version.js 到同一相对路径，运行 node scripts/build-worker.mjs，再用 cmp 核对两个 dist/server/index.js 完全一致。测试完成后在测试区重新执行标准构建，恢复分支自己的标记。

### 浏览器回归

在 test_main 根目录使用 Node 22.13 或更高版本。无须提供真实账号或线上凭据。测试使用隔离 Chrome 或 Playwright WebKit，后者不能替代真实 iPhone 的登录与软键盘验收。

- 默认用 `node tests/check-browser.mjs` 跑 Chrome。运行时只需要本机 Chrome 和项目测试区的 Playwright Core。
- 用 `node tests/check-browser.mjs webkit` 跑 WebKit，或 `node tests/check-browser.mjs both` 顺序运行两个引擎。任一子进程失败时总结果也会失败。每次运行的图像分别放入测试区 `.cache/` 下的版本目录。
- 缺少依赖时在本测试区执行下列命令。第二条仅为 WebKit 准备独立的引擎与辅助程序。

```sh
npm install --prefix .cache/browser --no-save --no-package-lock playwright-core@1.66.1
PLAYWRIGHT_BROWSERS_PATH="$PWD/.cache/webkit" node .cache/browser/node_modules/playwright-core/cli.js install webkit
```

共同脚本含 drafts、mobile、invite-entry、cloud-browser、flows、files、sessions、settlement-races、directory、tahoe。覆盖高字号、键盘、误删、加入结果不明、退出、旧账、下载、跨日、并发还款、多页目录和三端两轮结清。upgrade-cloud 的旧缓存场景专用 Chrome。

### 长时间记账及演练

`node tests/cloud-long.mjs 12` 运行常规三端断网演练。可按需要指定 3 到 100 轮。逐轮独立复算净额、名单、每人的份额以及三端最终版本。另用 `node tests/preview.mjs --check` 无界面验证三人演练入口。需要手动试用时启动 `tests/preview.command`，仅填虚构信息，关闭全部演练窗口后内存数据库消失。

### SKI-008

两引擎共同增加 arrival、bindings、accessibility、exit、exit-changes、mixed-client。覆盖首次加入和重复打开、纠正身份、撤销单人权限与旧页面、已结清后改账、放大和焦点、重名旅程与跨账号退出。mixed-client 从本地 Git 读取 2.0.11 前端，需要保留原版提交。用 `node tests/list-speed.mjs` 测 1、20、100 趟的首屏加载。

`node tests/steady.mjs --check` 只预演操作顺序。`node tests/steady.mjs --hour` 保持真实计时到 60 分钟，记录首笔费用的双向前台延迟、后台和断网时长、旧邀请及权限、最后三端独立核对。无头环境若无法真正隐藏标签，日志会明确标注模拟可见性。登录、聊天跳转和云端依旧使用本机隔离环境，不能替代真机、独立身份或生产网络体验。

Tahoe 金额核验后，tahoe-recovery.mjs 在两份独立内存库中复核结清前和结清后的快照。先换绑定和撤销访问，再切换至 Git 中的 2.0.11 处理函数，最后切回当前服务。两版都要拒绝原账号和旧链接，保留第三人的访问。这里不运行托管平台回滚。

### SKI-009

`node tests/night-journey.mjs --check` 预演 12 人两车、两晚入住不同、浏览器冻结、另一人继续记账、回执丢失、身份和两轮结清。Chrome 使用独立会话与内存数据库。传 60–360 之间的分钟数按单调时钟真实等待。冻结渲染器模拟切后台，不能替代物理手机。跨版本演练前把当前产品 Worker、版本、测试夹具、此脚本、database.mjs 和迁移文件按相对路径固定到测试区的忽略目录，工作目录仍为 test_main。脚本在运行前后校验 Worker 指纹。

双引擎共同回归 `node tests/check-browser.mjs both` 增加下列场景。脚本通过本地 Worker 和独立内存库驱动浏览器，各页面只用虚构身份，截屏和日志存于 test_main 的忽略目录。Chrome 另测旧缓存升级。

- 同一笔与两笔都存在、丢回执、他人改动、定位到原 ID 和转账核对。见 review-race、twins、concurrent-receipts、focus-receipt。
- 创建满额重试和邀约中途换号。见 create-receipt、create-overlap、invite-switch。
- 12 人换车与退款。见 rosters、refund、refund-race、prior-refund。
- 备份容量和会话边界。见 large-backup、capacity、export-session、import-resume。还原时只使用刚下载的合成文件。
- 从个人清单回查、查找正确原单及键盘定位。见 friend-copy、statement-order、find-cost、find-exact、find-copy、find-focus、find-self。

独立计时 `node tests/find-speed.mjs` 在 32、100、950 笔下各派发 30 次输入事件，统计事件处理和下一对渲染帧的用时，不等同于真实用户 INP。长测 `node tests/long-review.mjs 120` 涵盖两张真实同额票的回执丢失、多端更改、成员权利变化与两轮结算，运行前将脚本与构建一并隔离。

`node tests/upgrade-credit.mjs --check` 预演三账号、两种前端和同一内存数据库的 15 段协作。传入 60 到 360 的分钟数以真实时长演练。旧页面模块固定到本地 a6acd92，服务和新版模块来自冻结构建。模拟旧成员先记 60.01 退款，另一端跨日复核并记第二次实退，回执丢失后其他人撤销新增一笔，再重试。覆核 19 笔收支、5 笔转账及晚到第四人、个人清单反查、旧付款建议和冲突改名。不触碰真实账号、资金或线上版本。

后续回归还包括按日期和键盘定位 find-day，既有回单 late-transfer，半额付款 partial-receipt，已转账时的并发删除 paid-delete，单笔恢复 undo-expense 与两人逆序操作 undo-race。模拟跨日用浏览器内固定时间，真实时长另算。

`node tests/held-payment.mjs --check` 预演错认后主动收回、原回单复核、失去权限的离线页面、后续一次真实还款、恢复房费和独立补记相遇。传 60–360 分钟用单调时钟运行 15 段。四个虚构账号，结尾三个活跃账号各自重新读回并独立比对每张原票和转账 ID，原认领者应无权限。

`node tests/receipt-window.mjs --check` 压缩时间核对 131 笔无标题支出。传 60–300 分钟按 15 段实际计时。固定的 2.0.11 旧界面打开删除与补记，另有新页面先提交后丢回执、未送达和从未提交三种状态。按四组名单由一人连续录 126 笔。核对第 127 次变化后允许重试未送达的一笔，过期时不重建已删除的那笔。用付款人、日期、原始 ID、份额、账单总额和独立净额对照。最后三个页面来自两个账号。旧版保留的 $7.25 输入经其他设备核对后由新版另行录入。只使用本机合成数据。

`receipts.test.mjs` 还覆盖首次写入前的认领、版本更新的条件竞争、第二次核对时回执过期、版本恰差 128 且曾送达和未送达的两种状态。双端回归的 undo-race 保留同一笔删除在云端恢复前后到达的对照。find-day 用键盘在两张跨年同额票间定位，Chrome 用 Tab，WebKit 用 Option+Tab。

`node tests/first-receipt.mjs` 分别设 SNOWSHARE_BROWSER=chrome 或 webkit，在本机真实计时首笔及回改可见性，不用模拟时钟。双方刚进入同一共享旅程，正常网络的本机目标每次 4.5 秒内。核对编辑前后原 ID 和分摊。分别检查首屏空闲、慢请求、编辑、离开、重开、私有、后台和离线场景的目录读取次数。计时另跑，避免和负载测试互相影响。

`node tests/two-cars-day.mjs --check` 预演十二人两辆车、两晚不同住宿名单、四个虚构账号。传 60 到 300 的分钟数则分 14 段真实计时。两车的返程各沿用第三组最近名单并互换两人，住宿回包丢失后用原表单核对。晚认领者保留之前的费用。七张无标题支出共 2,448 美元，第一次按建议结清的记录应合计 1,744 美元。第二晚退款 80 美元给 6 号，重新核对后应由 6 号分别向七人各付 10 美元，其他人不再付款。用页面建议记账，无真实转账。

`SNOWSHARE_BROWSER=webkit node tests/coasts.mjs` 令桌面 Chrome 与手机宽度 WebKit 共用同一隔离 Worker。以相同模拟时刻和两个美国时区形成跨年日期。两边同时录入无标题 $18.01，一次确认同票，一次确有两张。各自分两次记转账，旧建议应失效。两端均需保留原单日期、尾分和正确的净额。

`node tests/bill-destinations.mjs` 对照 48 笔垫付时多方收、付款人及已还款。核对清单开头、同方向已付与尚欠各 $11.85、退款及手动复制。`two-cars-day.mjs` 追加检查代收 $80 后个人清单中待结算从七人到五人再到零人。

`node tests/manual-copy.mjs` 以两台模拟设备核对剪贴板受限、手动复制时断网或目录失效、权限长时间未响应、前后台切换乱序。欠 $30 时已还 $20，只允许重新取得 $10 的新清单。同版恢复保留选区，不读取系统剪贴板。

`SNOWSHARE_BROWSER=webkit node tests/forwarded-bill.mjs --check` 混合桌面 Chrome、窄屏 WebKit 和 3 个模拟账号。传 60 到 360 的分钟数按 13 段真实计时。第四位同行人全程无需账号。从无账号代记开始，离线重连、同额还款重核、晚认领、回复丢失和模拟剪贴板拒绝，再结清和仅代收退款，核实两次清零及清单隐私。

`node tests/late-proxy.mjs` 在原余额页保持前台 40 秒，另一位朋友才加入、记 $18.01，核对领队正常轮询已获取该 ID 和版本，随后代记并选择保留已有记录。此脚本单独计时。双引擎常规回归 `proxy-receipts.mjs` 另测筛选、两张真票、退回、回执丢失、比较时的并发增删改，以及同额换人、已命名、本人、隔日、未认领、尾差和已有多张的情况。

`manual-return.mjs` 在键盘环境比较长清单的焦点、反向选区和滚动位置，避免抢回已移到关闭按钮的焦点。打开手动复制框后切换账号也须清空旧文本。`proxy-receipts.mjs --many` 检查已有两张时保留既有集合不指认其中一张，确有第三张才标记新 ID。

`late-proxy.mjs --check` 预演完整双端旅程，传 60 到 300 的分钟数则按 11 段实测。两张无名称同额车票，核对时较早一张改名，后面一张不动。过期选择不能添加第三笔。第一次按建议结清，商家将第二张全额退给丁，按最初的尾分重算并再次结清。传参运行与无参 40 秒观察分开记时。

`exit-inflight.mjs` 在注销前列表最后一次读取、详情返回和空账号确认期间分别暂扣旧响应与后续刷新。两引擎模拟前后台切换、换号、撤权与断网，检查 DOM 变化和至少八帧。在重新核对前不得出现旧列表、旅程详情或空账号确认，失效按钮不触发账号删除。

`exit-inflight.mjs` 同时覆盖关闭提示、Esc、模拟历史返回。`exit-return.mjs` 留住过期的目录响应，后续核对暂时全部返回 503。原账号的首页、账内入口或空账号，只有恢复后重新核对才可继续。旧确认不触发删除，空账号重新核对后的确认默认落在取消。

`whole-payment.mjs` 测同伴欠 30 与 50，一张实付 80 的回单应只补记一笔，重复录入按原回单核对。对照一人两张、两人分开还、另有一张真实 80 和丢回执后改大金额的情况。不做凑数匹配。

`whole-payment.mjs` 的 2.7.14 旧路径 `--default` 展示重开独立补记时收款人不同。新版超额后核对原双方及金额、输入纠错、显式确认、期间别人已经转账，以及送达前后断网的回执。

`extra-name.mjs` 验证邀来的朋友另填名字再切回原名。切换与移除分开。预录的真实朋友、已认领者、有旧账且净额为零者保留，过期名单不能自动删除或多分摊。手算 $90 支出、$30 还款、再记 $120 的三个人及四个人两种结果。

`refund-correction.mjs` 先退 $12.01 再退 $10.01，删除首笔后 $90 两人各承担 $45。覆盖已转账、修改收款人、撤销、回执丢失与三人保留合理尾分。`refund-correction.test.mjs` 按独立轮转顺序核对最少改动分数、原人、原金额、预览和未关联旧单。

`SNOWSHARE_BROWSER=webkit node tests/group-return.mjs --check` 在两种引擎中联合验收三个模拟身份。可用 60 到 300 的分钟数替换 `--check`，按 14 段实测。先记两笔、误加名字后移除、滞留旧名单、整张代还回单丢失、另一端重复核对、分次付款、两笔退款、旧删除和换设备，核对净额 $220 及三张付款回单，没有残余转账建议。

`refund-edit.mjs` 四人原单 $100.02，两笔抵扣 $12.02 和 $10.02。第一笔更正成 $0.01，确认预览须含原单相关调整。核对另一笔实际收款人、仅改收款人的对照、写回执丢失、载入旧版记账或同步脚本时不写。旧脚本来自本地固定提交。

`first-group.mjs` 键盘在旅程名、昵称和同行人间连续回车，明确创建前没有 POST。验证选填名单、待输入名字、昵称空格、单人创建、短视口，以及第一笔无标题平分。模拟组合事件，不等同于系统输入法实测。

`legacy-refund.mjs` 用本机 2.0.11 的七个脚本读取最新版本。删首笔导致平分偏差时要求刷新，结果不入账。新版正确删改和撤销后，旧版仍可安全删除另一笔。`accounts.test.mjs` 同时检查原版本、已接受回执重放、手填抵扣、已不均旧账和原样撤销。

`keyboard-roster.mjs` 在 320×380 视口、换行名单和 175% 字号中测量输入框四边与中心命中，并确认 12 人顺序含最后未按回车的一名。仅模拟可视区域变更。

`name-feedback.mjs` 同一输入事件以逗号等结尾时，重名或超过长度的提示持续显示，修改后清除。验证中英文分隔符、已有姓名、全角大小写和实际提交名单。

`create-feedback.mjs` 已创建但回包丢失时，删名单、添加或改字后保留待核对提醒，原名单只提交一次。昵称空白仍需提示，空输入时移除冲突名字清掉过时的重名提示。

`migration-window.mjs` 同一模拟账号两边并行，只给一个浏览器写入虚构的两趟旧源及旧邀请。等待第二份时另端删、改、共享第一份，或新增无关旅程。旧共享有单独分叉、末次读取失败、原件更换、换号、前后台变更及断网均分别验证，核对本机原文、邀请与导出、云端副本及重试结果。

`node tests/statement-order.mjs` 使用独立的丹佛和太浩湖时区，跨年先复制待付 30，再记 20 还款后复制 10。验证个人与全团文字顺序、同一旅程版本、剪贴板拒绝的手动副本、错钟一年后重发的云端更新时间、无额外写入及个人信息范围。12 人清单的 11 行建议之前能看到防重复转账提示。两个引擎分别运行，时钟由浏览器模拟。

`roster-twins.mjs` 同日登记两晚同价同名房费，三人里一位早走、一位晚来。结清两晚后按按钮读名和键盘回车退第一晚，另测同额两张退款再改其中一张。独立核对原单 ID、受益人、回单及对外文字。12 人三晚的不同名单包含仅末位不同者及前三人出现次数一致的情况。其他标题不同或名单相同的行无提示。

`SNOWSHARE_BROWSER=webkit node tests/two-night-copies.mjs --check` 桌面 Chrome 和两台窄屏 WebKit 使用三个美国时区、独立模拟身份。`60` 取代 `--check` 时以五分钟一段运行一小时。两晚同名同价登记，接着离线复制失效、部分还款、换人车费、晚到认领、旧建议拦截、键盘定位原单、第四人代收退款、第一次清零、纠正后再结清。对照手算末账 558.01，七次转账 460。

`roster-speed.mjs` 在同一账本的余额和支出间切换 20 次，对照 30、900 行不同价格与三组同价名单。记录页面处理耗时和到第二帧的时长，逐组检查开支条数及长名单提示。`list-speed.mjs` 和 `find-speed.mjs` 分别检查 100 趟首页读取和 950 行筛选。仅比较本机模拟环境，不做公网或真机承诺。

`node tests/rollback-credit.mjs` 只加载本地当前及 `05a2bbf` 的服务处理函数。两份独立内存库核对两次部分退款与既有 $45 还款。旧服务追加无关记录后，核对新版读取、原回执、过期删除和新版纠正。第二份账由旧服务直接接受未调尾分的删除，回到新版仍有反向一分，作为已知恢复限制单列。`legacy-refund.mjs` 验证旧页面配现服务会被拒绝，和整个服务回退分开看。

`SNOWSHARE_BROWSER=webkit node tests/group-arrival.mjs --check` 同一回环服务的 Chrome 和 WebKit 共 12 个独立模拟身份。11 名受邀者从一个版本开始，两人同时选择，一人误点刚占用的名字。第六名重新读到可选名单后只新增一笔支出。核对两种不同的重选提示，禁止自动加入。最后 12 端逐一核对原单 ID、本人身份、应摊与净额。用 1 到 600 的秒数替换 `--check` 可分批延时，不计入原有长测时长。

### SKI-010

新支出要显式填写简短描述。先前以「支出」或空字符串代表新费用的用例改用真实描述，预置旧账及退款仍保留原占位名。独自记账不提示重复，另有成员已加入时为未到朋友代记的匹配票据也需核对。未改变核算和分摊预期。

- `npm test` 包含 `receipt-photo.test.mjs`。检查权限、令牌与回执、同一请求交错、替换或读到一半撤权、旧账撤销、移除与整趟删除、独立大小上限、元数据剔除、数据库异常和旧服务回退反例。内存对象仓库按测试实例销毁。
- `node tests/check-browser.mjs both` 包括 `receipt-photo`、`photo-recovery`、`photo-privacy`、`photo-interrupt`。WebKit 的同源预览允许 blob。传输失败在回环服务器截断真实响应，避免自动化工具重新组装上传正文。测试器之外无请求转发。
- `SNOWSHARE_BROWSER=chrome EVIDENCE=walkthrough/chrome node tests/receipt-walkthrough.mjs` 用虚构的四人拼车核对截图。替换两处 chrome 为 webkit 即可在另一浏览器检查。
- `./tests/preview.command --check` 检查三窗演练入口。手动启动不要加参数。只用虚构资料，关闭全部窗口后数据消失。

使用独立端口、虚构身份、本机内存 SQLite 和临时对象仓库。项目没有为本次测试创建托管资源。真机相机与键盘、真实身份、托管上传和故障补偿均需另行验证。

## SKI-011 · 可选分类

`node tests/check-browser.mjs both` 纳入 `categories`。单跑可用 `SNOWSHARE_BROWSER=chrome EVIDENCE=categories/chrome node tests/categories.mjs`，换 webkit 可对照。两名虚构成员验证 $18.01 停车费、只改分类与未保存提示、重开和清除、照片与备注、同额核对和删除撤销、过期编辑、转账与退款、JSON 下载恢复。另有旧账五类图标、占位描述、沿用部分名单、读屏名称与 320/390 像素和桌面截图。仅模拟视口，未覆盖真机。

## SKI-012 · 支出和退款只读详情

- `expense-detail` 验证实际份额、代付与代收、三人余分、旧账零份额、退款原单、同额同名两天的稳定 ID、个人账单原行和焦点、十二人、长姓名、320 和 390 宽度以及 200% 字号金额。
- `expense-live` 使用真实定时轮询。验证小票按需读取、离开后迟到结果、两端修改与删除、离线后恢复、换号及无写请求。以 `MIXED=1 SNOWSHARE_BROWSER=webkit node tests/expense-live.mjs` 额外核对 Chrome 和 WebKit 共用同一内存库。
- `preview-revoke` 暂扣进入旅程时首个目录请求，后续目录全部失败，确认失权便清空。另验证原单或小票在返回个人明细后收到 404。`preview-scope` 暂扣原旅程图片 404，确保另一邀请的昵称草稿与新获得的权限不受影响。
- 原编辑器用例按真实路径先点费用，再点编辑。明确加载旧版 app.js 的混合客户端仍通过原有页面点击进入编辑器。以上四组纳入 `node tests/check-browser.mjs both`，只用虚构资料和隔离内存库。
