# 广告生产工作流

## 目录

- [1. 前置条件](#1-前置条件)
- [2. 先写制作清单，不先写 Prompt](#2-先写制作清单不先写-prompt)
- [3. 用叙事负载分配时长](#3-用叙事负载分配时长)
- [4. 参考图盘点](#4-参考图盘点)
- [5. 四模块交付模板](#5-四模块交付模板)
- [6. H3 Prompt 模板](#6-h3-prompt-模板)
- [7. 把转场融入镜头](#7-把转场融入镜头)
- [8. LibTV 搭建顺序](#8-libtv-搭建顺序)
- [9. 生成候选与选择](#9-生成候选与选择)
- [10. 状态措辞](#10-状态措辞)

## 1. 前置条件

先完成 `imagegen-prerequisite.md` 的 Gate 0，并持有有效验证收据。没有通过真实 9:16 生图测试，不开始本流程。

## 2. 先写制作清单，不先写 Prompt

建立一份项目清单，至少包含：

```yaml
project:
  goal: 产品与情绪目标
  delivery_limit_seconds: 30
  aspect_ratio: 9:16
  fps: 24
  target_resolution: 以实时模型与投放平台共同决定
  model: 待 LibTV 实时解析
image_generation:
  provider: 由 Gate 0 写入
  model: 由 Gate 0 写入
  receipt: .libtv-minimax-h3/imagegen-verification.json
shots:
  - id: S01
    narrative_job: 开场冲突
    local_duration: 待能力门禁后决定
    mode: singleImage2video
    references: []
    spoken_windows: []
audio:
  voices: []
  bgm_duration: 与成片一致
end_card:
  generative: false
  protected_fields: [brand, phone, qr, legal_copy]
```

总时长、镜头时长、参考图数量和分辨率都要在模型 schema 门禁后锁定。用户的创意稿可以先保留为“母本”，但不能把模型不支持的秒数写成可执行参数。

## 3. 用叙事负载分配时长

每镜时长依次覆盖：朗读或对白有效时长、角色反应停顿、动作物理路径、直切保护，再向上取到当前 H3 schema 支持的时长。若总时长超标，先删重复信息和次要动作，不整体变速、裁口型或异常加快讲话。

## 4. 参考图盘点

所有新图和编辑图都使用 Gate 0 已验收的 `image_generate` Provider。每张图生成后必须实际查看，记录：

| 类别 | 要记录的事实 |
|---|---|
| 人物 | 身份、年龄感、发型、服装、姿势、手部、视线、嘴部开合 |
| 产品 | 位置、数量、包装方向、比例、是否已有遮挡 |
| 道具 | 杯、壶、电脑、桌面物品的位置和已完成动作 |
| 场景 | 光线、时间、雾气来源、前后景和可揭示的画外空间 |
| 首尾差异 | 摄影机和物体是否能通过一条连续路径到达 |
| 保护内容 | 品牌、标签、电话、二维码、法律文字和其他不可重绘内容 |

参考图是当前事实。图中产品已在桌上，就不能安排“产品滚入”；电脑已合上，就不能再“合上电脑”。

首尾差异过大时，不用 morph、传送或强光遮掩。通过摄影机后撤、升高、平移或真实遮挡揭示画外空间；仍不可达时补共享边界帧或拆镜。

## 5. 四模块交付模板

### 模块一：全局约束

只放每镜通用的输出规格、人物连续性、参考图权威、静音、口型、一镜一机位、直切边界、文字/二维码边界和负面约束。

### 模块二：分镜说明

每镜单独成卡：

```text
镜头 ID / 成片区间 / 本镜时长 / 生成模式
叙事任务
参考图及首尾角色
画面时间轴
运镜、人物动作、物品轨迹、神情、动效
旁白或对白节拍参考（只控制画面，不生成声音）
完整 H3 Prompt
本镜验收项
```

单个任务只提交模块一、当前分镜卡和本镜参考图。

### 模块三：操作者注意事项

写 Gate 0 收据、提交顺序、schema 结果、首尾帧顺序、费用节点、候选数量、失败回退和合规。这个模块不发给 H3。

### 模块四：合成与过渡

写全局帧区间、默认 0 秒切点或已获准叠化的重叠帧、语音文件和入点、BGM、字幕、静态尾卡、媒体统一和最终验收。直拼工具不再添加转场；支持确定性叠化时必须把重叠帧计入总时长，禁用自动转场。

## 6. H3 Prompt 模板

压缩在实时 schema 的字符上限内。使用明确时间段和物理动词：

```text
Apply all GLOBAL CONSTRAINTS. Create only shot Sxx as one continuous [duration]-second visual shot.

At 0.000 seconds, treat <Picture 1> as authoritative for identity, composition, lighting, object count and current action state.

00.000-[t1]: [一个主要动作] while the camera begins [一个主运镜].
[t1]-[t2]: [人物神情变化、手或物体的连续路径].
[t2]-[end]: [落到 Picture 2 或建立直切出口].

The spoken line “[台词]” is a silent pacing or lip-articulation reference only. Generate no voice or audio. [闭唇或唯一口型窗口].

Generate no subtitles, logos, phone numbers, QR codes, new packaging text or watermark.
No internal cut, teleportation, morphing, hand intersection, duplicated object, identity drift, object-count change or camera shake.
```

首尾帧模式再增加：

```text
Start exactly from Picture 1, follow one physically continuous path, and land exactly on Picture 2. Do not crop, mirror, relabel or reinterpret either frame.
```

## 7. 把转场融入镜头

使用遮挡、构图匹配、动作方向或一条连续 BGM 承接画面。只有共享像素级边界帧时才称“无缝”；否则称“可见匹配切”。直拼平台默认使用 `0 秒硬切`，不裁前后边界帧。只有用户明确要求、当前平台支持且能确定性控制时才使用叠化，并把重叠帧写进总帧预算；禁用自动转场。

## 8. LibTV 搭建顺序

```text
H3/TTS/BGM/终剪只读能力门禁
→ 列出 TTS 试听预算并取得该阶段授权
→ 生成和实测对白干声，锁定口型窗口与镜头时长
→ workspace/project/group 绑定与回读
→ 上传参考素材
→ 回读素材和首尾顺序
→ 创建未运行 H3 节点
→ 回读模型参数与入边
→ 列出 H3/BGM/尾卡/终剪预算并取得对应阶段授权
→ 同步运行并验收候选
→ 复核 TTS/BGM/终剪实时 schema 与已锁定参数
→ 能力已验证则创建/连接声音与终剪节点
→ 能力缺失则输出逐帧交接清单，不虚构节点或自动成片
→ 导出并做媒体探测
```

节点名使用唯一运行前缀。已有节点先查询后更新，不自动删除失败节点。

只有真实上游媒体 URL 已存在、终剪数据结构已从当前帮助或现有可用节点核实、且能够明确排除 H3 原声时，才搭建最终时间线。否则交付文件名、帧区间、音轨路由和确定性操作说明给已验证的后期工具。

非口型 H3 可以在对白锁定前搭未运行脚手架；任何含可见口型的 H3 节点都必须在对白干声实测、帧窗口与镜头时长锁定后才能运行。

## 9. 生成候选与选择

首轮可用 schema 允许的较低分辨率验证动作，再统一最终规格。按人物身份、物理连续性、产品数量、首尾落点、直切出口和文字污染验收。关键物轨失败时整镜重生。

## 10. 状态措辞

| 实际状态 | 可报告措辞 |
|---|---|
| 节点和连线已建，输出 URL 为空 | 脚手架已完成，素材待生成 |
| 任务已提交或仍在运行 | 生成任务已启动，尚未验收 |
| 单镜有输出并通过检查 | 该镜素材已生成并验收 |
| 最终 clips 为空 | 终剪节点已建，时间线仍为空 |
| 导出文件已探测并通过视觉/听觉/扫码 | 成片已完成并验收 |

不能用命令退出码、节点存在或 task id 代替最终媒体证据。
