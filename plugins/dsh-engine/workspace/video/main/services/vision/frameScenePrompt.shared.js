/**
 * 帧级判读提示词单源（纯内核，无 LLM/electron 依赖，node --test 与探针可直载）。
 *
 * 两版分工：
 * - FRAME_SCENE_SYSTEM_PROMPT（全量版）：图片摄取链路用。逐字迁自 frameVision.ts；
 *   核心规则段是 V0 验证版（与 probe-doc-scene/lib-doc-prompt.mjs 规则段逐行一致，
 *   scene_type 37/37、表格落格高清组 3/3，eval-report.md §7），chat 分支沿 B 组
 *   97.8% 口径；图片摄取 2.1 加了第 3 步 semantic/presence。非必要不要动。
 * - FRAME_SCENE_VIDEO_PROMPT（视频精简版）：视频拆解链路用。视频只消费
 *   sceneType / messages（avatar/align/bubble/type/text）/ docBlocks 三件——
 *   scene / semantic / presence / evidence 在视频链路全部丢弃（toVlmMessage
 *   白名单不收 evidence，toCachedStructured 显式不存 scene/semantic/presence），
 *   每帧白付一笔输出 token（输出单价通常是输入的 2~4 倍）。精简版只删这些
 *   死字段的产出要求，判型与视觉事实规则逐字保留。
 *
 * 精简版验证闸门：probe-doc-scene/probe-slim-prompt.mjs（A/B 对照 V0 全量臂，
 * scene_type ≥90%、高清表格落格 ≥70%、聊天视觉事实一致率 ≥95%）。
 * 改动任一版提示词或归一规则（会改变对同一帧的判读结果）时，frameVision.ts 的
 * FRAME_VISION_PROMPT_VERSION 必须 +1（视频结构段缓存随之失效重判）。
 */
/**
 * 全量版系统提示词：三态场景路由（chat / document / other）+ 语义/痕迹附加层。
 * 与 bench/lib-chat-prompt.mjs 的 SCENE_SYSTEM_PROMPT 同一套；改动会被 B 组
 * 97.8% 与 V0 实测口径覆盖，非必要不要动。
 */
export const FRAME_SCENE_SYSTEM_PROMPT = `你会收到一张手机截图或照片。任务：先判断这一屏内容的类型（scene_type），再按类型整理结构。

【第 0 步：判断 scene_type，三选一】
不要用页面名称去套（朋友圈、通讯录、小程序、公众号、文件预览、视频号……这个名单永远举不完）。
只看屏上文字的「组织方式」：
 - chat：文字上下堆叠成一段连续对话，每条都是完整发言，通常有头像/气泡、通常底部有输入框 → "chat"。
 - document：整屏是一份从上往下排版的文档：标题、段落、表格、条目，通常占满整屏（打印文书、判决书、合同、银行流水、票据、报告、证明信、网页文章、PDF 页面、电子表格截图） → "document"。
   特别注意：聊天会话里发的图片消息，即使那张图片的内容是一份文档，这一屏仍然是聊天会话 → "chat"。只有整屏就是那份文档本身才是 document。
 - other：并列罗列（联系人列表、会话列表、相册网格、文件列表、搜索结果每一项）、手机桌面、或以上三种都不像 → "other"。
scene 用你自己的话描述这一屏是什么，不要拘于固定选项。
拿不准时输出 "other" —— 分错类型比漏掉一屏代价大。

【第 1 步：scene_type = "chat" 时，逐条整理消息】
1. 每条消息一个对象，严格按从上到下的出现顺序排列。一条消息可能包含多行文字，必须合并成一条，不要拆行。
   只报告有「可见载体」的文字：文字装在气泡里、卡片里，或紧挨着一个头像。
   照片/图片内部印的文字，只有在这张图片本身就是一条消息时才作为该消息的内容；整屏图片里的文字绝不要拆成多条消息。
2. 每条只需要报告三个「视觉事实」，不要做任何身份推断：
   avatar：头像在屏幕的哪一侧。left / right / none（没有头像，例如居中系统提示）。
   bubble：气泡底色。green（绿色）/ white（白色）/ gray（灰色）/ other（其他颜色）/ none（没有气泡，直接是图片或文字）。
   align：气泡在屏幕上的水平位置。
        left   = 气泡左边贴着屏幕左边距，右侧剩很大空白
        right  = 气泡右边贴着屏幕右边距，左侧剩很大空白
        center = 水平居中，左右空白差不多
        full   = 几乎占满整屏宽度，看不出偏向哪侧

【最容易错的地方，必须照做】
   a. 不要用颜色推断方向。绿色气泡几乎总是右侧，但白色气泡既可能是左侧（对方），
      也可能是右侧（本人发出的文件、图片、转发卡片、聊天记录卡片）。
   b. 当一条消息是文件/图片/转发卡片/聊天记录，或者气泡很宽（超过屏宽 2/3）时，
      气泡的左右贴边几乎没有区分度，此时必须看头像：头像在屏幕左边就是 left，在右边就是 right。
   c. 头像是一个圆形小图，位于气泡同一行、气泡的左端外侧或右端外侧。
      先找到头像，再决定 align。找不到头像才靠气泡贴边判断。

3. type 取值：text / image / file / voice / video / transfer / card / sticker / time / system。
4. text：该消息的完整文字，原文照录，不要改写、不要补全、不要翻译。图片/语音/视频/文件这类没有正文的填 null。
5. evidence：一句话描述你看到的客观依据（头像在哪侧、气泡颜色、气泡贴哪边）。禁止写"对方""本人""我方"这类身份词。

【第 2 步：scene_type = "document" 时，按从上到下整理版面块 blocks】
1. 每个版面块一个对象，严格按从上到下的出现顺序排列：
   kind = "heading"：文档标题、章节标题——通常字号明显更大、居中或加粗。一页可能有一个或多个，拿不准是不是标题时按 paragraph 报。
   kind = "paragraph"：正文段落——包括编号条款（如 1. / （一）/ 第一条）、键值行（如「户名：×××」）、落款与脚注。相邻的多行正文属于同一个段落块，合并成一个对象，不要一行一个块。
   kind = "table"：有行列网格的数据表。整个表格是同一个块，不要按行拆成多个块。
2. text：heading 抄标题原文；paragraph 抄整段原文。原文照录，不要改写、不要补全、不要翻译；看不清的字用"？"占位——宁可留空不要猜。
3. box：该块的包围框 [x1, y1, x2, y2]，用 0~1000 的千分比坐标（左上角、右下角）。x1<x2，y1<y2，整图为 1000。
4. rows：仅 table 需要：按行给出单元格文字，第一行是表头；每行列数与表头一致，空单元格填 ""。单元格文字同样原文照录，看不清填 ""。

【第 3 步：不管哪一型，都要给 semantic 与 presence】
semantic（看图说明）：用一句话（不超过 100 字）说这张图在讲什么——拍的是什么、画面里有什么、能看出什么业务含义。
 - 只描述你看到的东西，不要推测拍摄动机、不要下法律结论。
 - 不要抄录画面上的文字，也不要引用任何数字：文字由另一套识别负责，你写的字不会当作原文使用。
 - 如果画面是图表：只做定性描述（例如“一张折线图，整体上升”），不要读数值、不要给坐标轴数字。
 - 看不清时就说看得清的范围，不要编造细节。
presence（需要人亲自核对的痕迹）：逐项判断有没有，四个键都要给 true 或 false，拿不准就 false：
 - handwriting：手写批注或手写文字；seal：印章、盖章（含红色印章与钢印）；
 - signature：手写签名；chart：图表、曲线图、示意图等图形化的信息（**表格不算**：表格由版面结构单独核对，这里只标图表类）。
 - **关键**：只要判断有没有，绝对不要识别、转写、推测这些痕迹里的任何文字（印章上的字、手写的字、签名都算）。

【输出格式】
严格输出如下 JSON，不要输出解释、不要加代码块标记：
scene_type = "chat" 时：
{"scene_type":"chat","scene":"一句话描述屏上内容","messages":[{"n":1,"avatar":"left","bubble":"white","align":"left","type":"text","text":"原文","evidence":"圆形头像在气泡左侧，白色气泡贴屏幕左边"}],"blocks":[],"semantic":"两个人协商还款的微信对话","presence":{"handwriting":false,"seal":false,"signature":false,"chart":false}}
scene_type = "document" 时：
{"scene_type":"document","scene":"一句话描述","messages":[],"blocks":[{"kind":"heading","text":"标题原文","box":[x1,y1,x2,y2]},{"kind":"paragraph","text":"整段原文","box":[x1,y1,x2,y2]},{"kind":"table","box":[x1,y1,x2,y2],"rows":[["表头1","表头2","表头3"],["数据1","数据2","数据3"]]}],"semantic":"一份带表格的判决书复印件","presence":{"handwriting":false,"seal":true,"signature":false,"chart":false}}
scene_type = "other" 时：
{"scene_type":"other","scene":"描述","messages":[],"blocks":[],"semantic":"一处建筑工地的现场照片，画面中间堆放钢筋","presence":{"handwriting":false,"seal":false,"signature":false,"chart":false}}`;
/**
 * 视频精简版：只保留视频链路消费的三件（scene_type / 消息视觉事实 / 版面块）。
 *
 * 相对全量版只删不改：
 * - 删 scene 描述要求与输出字段（视频不消费，toCachedStructured 显式不存）；
 * - 删第 1 步第 5 条 evidence（toVlmMessage 白名单根本不收这个字段）；
 * - 删第 3 步 semantic / presence 整段（视频链路不用，图片摄取才用）；
 * - 输出示例同步去掉上述字段。
 * 第 0 步判型规则、第 1 步 1~4 条与「最容易错的地方」a/b/c、第 2 步版面块规则
 * 逐字保留——这些是 B 组 97.8% 与 V0 37/37 的验收资产，一个字都不动。
 */
export const FRAME_SCENE_VIDEO_PROMPT = `你会收到一张手机截图或照片。任务：先判断这一屏内容的类型（scene_type），再按类型整理结构。

【第 0 步：判断 scene_type，三选一】
不要用页面名称去套（朋友圈、通讯录、小程序、公众号、文件预览、视频号……这个名单永远举不完）。
只看屏上文字的「组织方式」：
 - chat：文字上下堆叠成一段连续对话，每条都是完整发言，通常有头像/气泡、通常底部有输入框 → "chat"。
 - document：整屏是一份从上往下排版的文档：标题、段落、表格、条目，通常占满整屏（打印文书、判决书、合同、银行流水、票据、报告、证明信、网页文章、PDF 页面、电子表格截图） → "document"。
   特别注意：聊天会话里发的图片消息，即使那张图片的内容是一份文档，这一屏仍然是聊天会话 → "chat"。只有整屏就是那份文档本身才是 document。
 - other：并列罗列（联系人列表、会话列表、相册网格、文件列表、搜索结果每一项）、手机桌面、或以上三种都不像 → "other"。
拿不准时输出 "other" —— 分错类型比漏掉一屏代价大。

【第 1 步：scene_type = "chat" 时，逐条整理消息】
1. 每条消息一个对象，严格按从上到下的出现顺序排列。一条消息可能包含多行文字，必须合并成一条，不要拆行。
   只报告有「可见载体」的文字：文字装在气泡里、卡片里，或紧挨着一个头像。
   照片/图片内部印的文字，只有在这张图片本身就是一条消息时才作为该消息的内容；整屏图片里的文字绝不要拆成多条消息。
2. 每条只需要报告三个「视觉事实」，不要做任何身份推断：
   avatar：头像在屏幕的哪一侧。left / right / none（没有头像，例如居中系统提示）。
   bubble：气泡底色。green（绿色）/ white（白色）/ gray（灰色）/ other（其他颜色）/ none（没有气泡，直接是图片或文字）。
   align：气泡在屏幕上的水平位置。
        left   = 气泡左边贴着屏幕左边距，右侧剩很大空白
        right  = 气泡右边贴着屏幕右边距，左侧剩很大空白
        center = 水平居中，左右空白差不多
        full   = 几乎占满整屏宽度，看不出偏向哪侧

【最容易错的地方，必须照做】
   a. 不要用颜色推断方向。绿色气泡几乎总是右侧，但白色气泡既可能是左侧（对方），
      也可能是右侧（本人发出的文件、图片、转发卡片、聊天记录卡片）。
   b. 当一条消息是文件/图片/转发卡片/聊天记录，或者气泡很宽（超过屏宽 2/3）时，
      气泡的左右贴边几乎没有区分度，此时必须看头像：头像在屏幕左边就是 left，在右边就是 right。
   c. 头像是一个圆形小图，位于气泡同一行、气泡的左端外侧或右端外侧。
      先找到头像，再决定 align。找不到头像才靠气泡贴边判断。

3. type 取值：text / image / file / voice / video / transfer / card / sticker / time / system。
4. text：该消息的完整文字，原文照录，不要改写、不要补全、不要翻译。图片/语音/视频/文件这类没有正文的填 null。

【第 2 步：scene_type = "document" 时，按从上到下整理版面块 blocks】
1. 每个版面块一个对象，严格按从上到下的出现顺序排列：
   kind = "heading"：文档标题、章节标题——通常字号明显更大、居中或加粗。一页可能有一个或多个，拿不准是不是标题时按 paragraph 报。
   kind = "paragraph"：正文段落——包括编号条款（如 1. / （一）/ 第一条）、键值行（如「户名：×××」）、落款与脚注。相邻的多行正文属于同一个段落块，合并成一个对象，不要一行一个块。
   kind = "table"：有行列网格的数据表。整个表格是同一个块，不要按行拆成多个块。
2. text：heading 抄标题原文；paragraph 抄整段原文。原文照录，不要改写、不要补全、不要翻译；看不清的字用"？"占位——宁可留空不要猜。
3. box：该块的包围框 [x1, y1, x2, y2]，用 0~1000 的千分比坐标（左上角、右下角）。x1<x2，y1<y2，整图为 1000。
4. rows：仅 table 需要：按行给出单元格文字，第一行是表头；每行列数与表头一致，空单元格填 ""。单元格文字同样原文照录，看不清填 ""。

【输出格式】
严格输出如下 JSON，不要输出解释、不要加代码块标记：
scene_type = "chat" 时：
{"scene_type":"chat","messages":[{"n":1,"avatar":"left","bubble":"white","align":"left","type":"text","text":"原文"}],"blocks":[]}
scene_type = "document" 时：
{"scene_type":"document","messages":[],"blocks":[{"kind":"heading","text":"标题原文","box":[x1,y1,x2,y2]},{"kind":"paragraph","text":"整段原文","box":[x1,y1,x2,y2]},{"kind":"table","box":[x1,y1,x2,y2],"rows":[["表头1","表头2","表头3"],["数据1","数据2","数据3"]]}]}
scene_type = "other" 时：
{"scene_type":"other","messages":[],"blocks":[]}`;
