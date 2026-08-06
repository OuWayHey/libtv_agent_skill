---
name: libtv-minimax-h3-openclaw
description: Use when a short-form advertising task explicitly uses, targets, or diagnoses a LibTV plus MiniMax H3 workflow in OpenClaw and project reference images may need OpenClaw generation or editing. Read-only planning, audit, and diagnosis never trigger paid smoke generation; project mutation and production are hard-gated on a visible, explicitly authorized, provenance-verified image_generate smoke test. Then covers H3 shot planning and scaffolding, separate speech and BGM handoff, protected end cards, frame-accurate assembly specifications, and platform compatibility. Do not trigger for ordinary ads, standalone image generation, voice tuning, or unrelated LibTV work.
---

# LibTV MiniMax H3 for OpenClaw

这是 OpenClaw 专用版本。OpenClaw 没有通过真实生图测试时，不允许生成正式参考图、创建或运行 H3 节点、写入广告画布或交付生产成品。只读规划、审查、诊断和现有产物核验不需要付费冒烟图，也绝不能为了“先检查一下”自动生图。本 Skill 只在实时 schema 已核验时自动搭建；声音、尾卡或终剪缺少可靠 schema/工具时，交付确定性时间线和操作说明，不假装完成。

## 先确定两个维度

**工作范围**二选一：

- **完整工作流**：输出完整门禁、制作清单和四模块执行稿；准备制作或搭建时，先说明 Gate 0 单张生图也可能计费。
- **定向诊断**：只规划、审查、诊断或核验用户指定的问题，不扩大到完整制作。

**执行权限**逐级确认：

- **只读**：可运行 CLI `--help`、Provider 列表和 `check-receipt`；不得调用 `image_generate action=generate`、`infer image generate`、写 LibTV 画布或移动素材。
- **生产写入**：创建、修改或绑定节点都属于生产动作；先通过 Gate 0，并且目标 workspace/project/group 必须明确。
- **付费运行**：先按 Gate 0、正式生图、H3、TTS、BGM、尾卡/终剪分别给出预算并取得对应阶段授权，再运行；没有授权时停在只读预检。

两个维度可以组合。例如“完整工作流 + 只读”仍需输出四模块，但不触发冒烟图或写画布；“完整工作流 + 生产写入”可以搭脚手架，但不等于已授权后续付费运行。

## 必读路由

- 每次调用本 Skill，第一步必须读完 `references/imagegen-prerequisite.md`，先判定只读或生产模式；只有生产动作才执行强制门禁。
- 完整工作流无论是否获生产授权都要读完 `references/production-workflow.md`；Gate 0 未通过时只输出方案，不执行其中的生产写入。
- 任何 LibTV 操作前读完 `references/libtv-runtime.md`。
- 涉及声音、字幕或卡点时读完 `references/audio-and-timeline.md`。
- 最终验收或复盘时读完 `references/qa-and-case-study.md`。

## Gate 0：生产动作的生图接口强制验收

只读模式不执行本节的付费生成步骤。准备开始生产动作时，按顺序完成，任何一步失败都停止生产：

1. 确认当前工具列表出现 `image_generate`。工具不存在时，不创建或修改 LibTV 节点、不生成正式参考图；仍可继续只读诊断和方案说明。
2. 调用 `image_generate` 的 `action=list`，确认项目准备采用的精确 Provider/模型显示为已配置且可用。这是只读预检，不等于真实生成通过。
3. 说明单张冒烟图可能产生 Provider 费用，取得用户对本次测试的明确授权。未授权时停止在此步。
4. 运行 Node 原生校验器的 `smoke-test`。校验器会先读取当前 `openclaw infer image generate --help`；缺少所需参数时在付费调用前 fail closed。帮助兼容后，校验器自身调用官方 `openclaw infer image generate ... --json --output`，不接受外部旧图片或手填的实际 Provider/模型。
5. 校验器严格解析 CLI JSON 的 `ok/capability/transport/provider/model/attempts/outputs`，并校验固定输出路径、PNG 解压结构、CRC、尺寸、9:16 比例、最短边和 SHA-256。实际 Provider/模型必须与精确请求一致；核心字段缺失、回退、NaN/Infinity、符号链接或几何不符全部失败。
6. 实际查看新图，确认恰好一只白杯、一个青柑，且没有文字、Logo 或人物，排除旧缓存或 Prompt 未执行。用 `record-visual-check` 记录这五项人工验收后再运行 `check-receipt`；没有视觉确认、文件被替换、收据过期、比例不符或哈希变化时，生产门禁仍失败。

推荐命令：

```bash
node {baseDir}/scripts/verify_imagegen.mjs smoke-test \
  --project-root "/absolute/project" \
  --model "provider/model"

node {baseDir}/scripts/verify_imagegen.mjs record-visual-check \
  --project-root "/absolute/project" \
  --expected-model "provider/model" \
  --confirm "one-cup,one-green-mandarin,no-text,no-logo,no-people"

node {baseDir}/scripts/verify_imagegen.mjs check-receipt \
  --project-root "/absolute/project" \
  --expected-model "provider/model" \
  --max-age-hours 24
```

收据路径固定为显式项目根下的 `.libtv-minimax-h3/imagegen-verification.json`，不能从命令行改写。它记录 OpenClaw 版本与可执行入口摘要、CLI 证据摘要、实际 Provider/模型、由 CLI 输出元数据与解码 PNG 得出的 applied settings/normalization、哈希、尺寸、时间和视觉确认状态，不记录 Prompt 正文或凭据。每次更新收据前都会把旧收据改名保留。必须向用户报告 Gate 0 的 Provider、模型、输出尺寸和收据路径，但不要输出 API key、Token 或完整认证信息。

## 门禁通过后的工作顺序

### 1. 建立制作清单

确认投放上限、画幅、fps、分辨率、镜头时长范围、单图/首尾帧能力、角色、台词、产品资产、确定性尾卡和合规口径。时长按内容负载分配：

```text
镜头时长 = 台词有效时长 + 反应停顿 + 必要动作轨迹 + 转场保护
```

### 2. 运行 LibTV 能力门禁

发现 CLI 后实时读取版本、相关 `--help`、当前 workspace/project/group 和 H3 完整 schema。核验模式、参考输入数量、prompt 上限、duration、resolution、ratio、count、rules 和字段落点。

搜索结果为空时同时检查网络错误；已知精确 key 只可用于诊断性 schema 查询。若 key 能返回 schema 但 H3 不在当前账号的可选列表中，仍判定门禁失败。零候选、多候选、schema 不匹配或首尾顺序无法核实时停止，不静默换模型。

### 3. 生成和审计参考图

完整项目模式下，场景、人物、情绪和非关键构图参考都走已验收的 `image_generate` Provider。真实产品图、包装正面、品牌、价格、法律文字、电话和二维码缺失时必须向用户索取，不生成替代品。定向只读模式不因缺图自动生成。每次正式参考图生成后看图并记录人物、服装、姿势、物品位置与数量、动作进度、包装文字和首尾可达路径。

参考图是当前事实。首帧里已经发生的动作不得在视频 Prompt 中重做。尾帧中不可左右互换原料或让载物气息携带错误物件。候选图多于实际使用数量时，移入项目归档或 `trash`，不要删除。

### 4. 输出四模块执行稿

1. 全局约束：统一视觉、人物身份、静音、参考图权威、物理连续性、文字和二维码边界。
2. 分镜说明：本地/全局时间、模式、参考图、运镜、动作、物轨、神情、动效、台词节拍、完整 H3 Prompt、验收点。
3. 注意事项：只给操作者的提交顺序、费用、兼容、失败回退和合规。
4. 合成与过渡：按帧切点和转场预算、独立语音/BGM、字幕、确定性尾卡和导出验收。

每个 H3 任务只提交“全局约束 + 当前分镜卡 + 当前参考图”。

### 5. 设计静音 H3 镜头

每镜一个连续机位、一个主运镜。Prompt 使用：

```text
参考图权威与起始状态
→ 分段时间轴
→ 单一主运镜
→ 人物动作、物体连续轨迹与神情
→ 尾帧或直切出口
→ 绝对静音与口型规则
→ 本镜负面约束
```

台词只作为动作或无声口型时间参考。画外旁白期间人物闭唇；一次只允许一个角色做口型。禁止穿模、瞬移、动作复位、数量漂移、内部切镜和生成式文字。

默认把转场动机放进前后镜，并使用帧预算明确的 `0 秒硬切`。平台支持且用户明确要求确定性叠化时，把重叠帧计入总时长并禁用自动裁切；构图不一致时仍称“可见匹配切”，不要承诺无缝。

### 6. 先锁定对白与口型窗口

默认使用“静音 H3 + 逐句干声 + 一条连续 BGM”。同一角色复用同一当前音色 ID；TTS 文本框只放台词和已验证停顿标签。按实测有效时长微调 speed 重生成。

含可见口型时，先试听音色并生成/实测对白干声，再锁定帧窗口和镜头时长，最后生成无声口型 H3。只能承诺窗口级同步；音素级同步需要专门唇形模型或回退。

试听和首轮干声也可能收费。先单独列出角色试听次数、对白句数、预计 speed 重生次数及对应费用/任务数，取得 TTS 阶段授权。非口型 H3 可以先搭未运行脚手架；含口型 H3 在本步骤完成前不得运行。

### 7. 用 CLI 搭建 LibTV

只走 LibTV CLI，不拼 HTTP。先上传和回读参考图，再创建未运行节点，查询参数、入边和首尾顺序。`--left` 不会移除旧入边；过期输入必须显式清理。

运行前在模块三分别列出：Gate 0 与正式生图次数；H3 测试/定稿镜头数、候选数、分辨率和整镜重生条件；TTS 句数、角色试听与 speed 重生次数；BGM 候选数与确定性修整；尾卡/终剪是否收费及预计运行次数；最后给出合计任务数和分阶段授权点。用户未明确授权对应阶段时，只建脚手架。获授权后使用同步 `--run` 等到终态；不要后台运行、自造轮询或把 task id 当成成品。含口型 H3 只有在第 6 步锁定对白窗口后才能运行。

### 8. 独立声音与确定性尾卡

BGM 只生成一条覆盖全片的 music-only 母带，不在画面切点重启。TTS、BGM、静态尾卡和终剪都先读取当前能力与 schema；缺少可靠工具时交付逐帧交接清单，不臆造自动成片。

电话、二维码、品牌字、包装小字、精确字幕和尾卡不交给生图或视频模型。无损中间帧由同一真实 PNG 复制，无逐帧生成变化；有损编码后不承诺与 PNG 像素相等，以文字检查和实际扫码为准。

### 9. 按帧合成和验收

以 `[入点帧, 出点帧)` 为准。先探测 CFR/VFR；VFR、off-by-one 或名义时长与帧数不符时先确定性转为统一 CFR。`duration × fps` 非整数时明确取整策略并从总帧反推切点。统一视频和音频规格，弃用 H3 原声，再按帧铺语音、BGM 和字幕。

只有实际媒体文件存在、最终时间线非空并通过视觉、听觉、扫码和媒体探测后，才报告“成片完成”。否则准确说明是脚手架、任务运行中或素材待验收。

## 禁止事项

- 不得为了只读规划、审查或诊断自动运行付费冒烟图；不得把 Skill 调用本身当成费用授权。
- 进入生产动作时不得绕过 Gate 0，也不得用“已配置密钥”代替真实生图测试。
- 不得伪造 `image_generate` 工具、Provider 结果、输出路径或验证收据。
- 不硬编码 H3 schema、音色 ID、时长或字段为永久事实。
- 不因 PATH 缺失自动安装或升级 LibTV。
- 不把生成式二维码、AI 包装小字或未经核验的产地/功效口径用于商业成片。
- 不把节点存在或任务已提交描述成素材或成片已完成。
