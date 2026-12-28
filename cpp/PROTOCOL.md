# 本地 C++ 引擎协议

`build/native/himeji-ai` 从标准输入逐行读入 JSON 对象，按顺序向标准输出逐行回复。进程可复用，局面随请求传入。每次请求上限 8 MiB，`moves` 最多 4096 步。错误返回 `{"error":"..."}`，后续请求仍可继续。

```sh
build/native/himeji-ai <<'EOF'
{"op":"create","seed":1,"first":1,"promo":false}
{"op":"trace","moves":["start:C203","start:C202"]}
{"op":"plan","moves":["start:C203","start:C202"],"reviewRounds":2,"detail":true}
{"op":"plan","moves":["start:C203","start:C202"],"reviewRounds":"timed","timeMs":1000}
{"op":"plan","moves":["start:C203","start:C202"],"timeMs":1000,"treeMs":500}
{"op":"plan","moves":["start:C203","start:C202"],"timeMs":1000,"treeMs":500,"adaptiveTree":true,"transpositions":true}
{"op":"selfplay","seed":18,"first":0,"promo":true,"reviewRounds":2}
EOF
```

## 局面与重放

默认开局为 `seed=1`、`first=1`、`promo=false`，种子取 32 位无符号整数。若有 `state`，则直接从该局面开始。两种方式都可再传 `moves` 动作 ID 数组，按顺序执行。

- `create`、`replay`、`choices`、`score` 都返回当前快照。快照包含 `state`、按 JS 顺序排列的合法动作 ID 数组 `choices`、两人的计分明细 `scores` 以及按当前分数判胜的 `result`。
- `play` 在 `moves` 之后再执行 `id` 指定的一步，返回快照。
- `trace` 返回 `{"trace":[...]}`，依次包含起点与每一步之后的快照。第 i 项对应走完前 i 步的局面。

`state` 沿用 `web/engine.js` 的局面结构。返回时 `log` 为空数组，待付款动作省略界面文案 `title` 和 `info`。可传入 `publicState(s)` 用于搜索，暗牌位置用 `null` 表示。需要重放真实翻牌时，请传入完整局面或使用种子和棋谱。接口用于本地可信局面，不校验局面是否从合法开局可达。

## 原版 1 秒复核

`plan` 只用公开信息。省略 `reviewRounds` 或传入 `"timed"` 时，树搜索与复核共用 `timeMs` 指定的软时限，默认 1000 毫秒。选起始牌、仅有一个候选或最后一手等情况可提前返回。传入非负整数表示固定复核轮数，默认无时限，`0` 关闭复核。

返回 `path` 动作 ID 数组、`ms` 内部搜索耗时和 `stats`。计时不含输入输出、局面解析或棋谱重放。若执行中出现新明牌，应按 JS 原版的规则在真实局面重算后续动作。

- `visits`、`nodes`、`rootMoves`、`maxDepth`、`maxOutcomes` 记录树搜索的模拟次数、节点数、根节点展开数、最大深度和单条边最大采样结果数。
- `turns` 含超时前未完成一轮的模拟回合，`completed` 只计完整复核轮次，`changed` 表示复核是否改选。
- `detail=true` 额外返回 `candidates` 候选路径和 `batches` 逐轮分差。每行对应一轮，每列对应同序候选。测试两端一致性可固定轮数比较，限时模式则比较双方都完成的前几轮。

## 起始牌 MultiPV

`openingMultiPV=true` 只改变起始牌的选择，默认关闭。使用 `plan` 可单独分析起始牌。应用到 `selfplay` 时双方都会在自己的选牌阶段使用该选项。单边对战使用 `scripts/watch-ai.js --native-opening`。

```json
{"op":"plan","seed":1,"timeMs":1000,"openingMultiPV":true}
{"op":"plan","seed":1,"reviewRounds":3,"openingMultiPV":true,"detail":true}
```

先选牌的玩家是随后行动的后手。每张牌分别搭配对手两种回应，共六条组合。后选牌的玩家只比较剩余两张。每轮所有组合使用同一套从公开信息抽出的牌序。模拟决策只用当时明牌，按原有选牌束宽 32 规划整手，揭牌后若还有结束以外的动作就重新规划。

首轮依次覆盖 2、4、8、16、24 手，超时保留最后完成的整层，无完整层时返回原版选牌。完成 24 手后，只累计所有组合都已结算的轮次。先按组合求本方终局分差均值，再对同一张牌取对手回应中的最低均值，选择该值最高的牌。平分时优先保留原版选择。指定整数 `reviewRounds` 可固定完整轮数，传 0 保留原选择。

- `stats.openingOriginal` 是同一局面下原版的选牌动作，`openingChanged` 记录是否改选。`openingLines` 是组合数，`openingDepth` 是已完成的最大手数，`openingRounds` 只计完整终局轮数。
- `stats.openingScores` 按起始牌合法动作顺序列出各组合均值，同一张牌的两种回应相邻。还没有完整终局轮时返回最近完成层的估值分差，没有完整层时为空数组。
- `detail=true` 的 `candidates` 按同序列出双方选牌动作，`batches` 逐轮列出各组合终局分差。实际返回的 `path` 只含当前玩家自己的选牌动作。

## 限时扩树后复核

给 `plan` 或 `selfplay` 加上 `treeMs` 可增加第一阶段的树搜索预算。缺省或为 0 时仍使用原版固定访问次数。正值只适用于限时复核，必须小于 `timeMs`。`reviewRounds=0` 与 `timeMs` 不能同时传入。

例如 `timeMs=1000`、`treeMs=500` 表示从开始规划起，前 500 毫秒用于生成候选并按 UCT 继续访问。排名前三的候选使用剩余时间进行原版分差复核。两阶段共用 1000 毫秒软时限。打开限时扩树后，`plan` 的 `stats.treeMs` 返回实际用时，包含候选生成、排序和释放子树。直接选招的局面该值为 0。

## 置换表和自适应扩树

两个布尔选项可独立使用，默认均关闭。每次 `plan` 以及 `selfplay` 的每次重新规划都从空表开始。

- `transpositions=true` 在补牌完成后，按完整公开局面、束宽、候选数上限和加宽开关缓存整手计划。树搜索和复核各最多存 2,048 项，阶段切换时清空。抽样、访问次数和回传仍沿各自分支计算。`plan` 的 `stats.ttProbes` 和 `stats.ttHits` 分别是查表与命中次数。
- `adaptiveTree=true` 需要指定正的 `treeMs`。第 128 次和第 512 次根访问后，比较树排名前三的计划集合，忽略这几条计划的排列顺序。集合相同就提前转入复核，记录 `stats.stable=true`。否则沿用 `treeMs` 上限。若提前到达上限则直接转入复核。

## 双层蒙特卡洛复核

`mlmc=true` 只用于限时复核。它要求使用原版固定访问次数，不能和正的 `treeMs` 或 `adaptiveTree=true` 同用。置换表开关独立，默认关闭。实验请求如下。

```json
{"op":"plan","moves":["start:C203","start:C202"],"timeMs":1000,"transpositions":true,"mlmc":true}
```

原版树选出候选后，约 80% 的剩余时间用于快速模拟，其余时间用于配对校正。快速模拟的每手都用宽度 12 的束搜索。校正使用另一条随机流，每轮先跑快速模拟 F，再按相同的回合和抽样序号复用随机数跑 H。H 只在第一次轮到对手时调用原版固定树，不递归复核。两条路线各按当时可见局面抽牌，可选牌不同时，同一个随机数未必对应同一张牌。开启置换表后，每次规划还可按完整局面缓存最多 512 个固定树应手。

每条候选的估计为快速阶段的平均分差加上校正阶段的平均 `H − F`。校正必须完成所有候选的两种模拟才计入，零轮时保留快速结果。改选门槛仍为剩余手数除以快速轮数的平方根。

- `stats.completed` 和 `stats.turns` 只统计快速阶段。`corrections` 是完整校正轮数，`correctionMs` 为校正总耗时，`strongCalls` 和 `strongHits` 是固定树应手的请求数和缓存命中数，含未完成轮次。
- `corrected` 比较加校正前后的最终选招。`changed` 仍比较最终选招与原树第一名。`detail=true` 时 `batches` 是快速阶段每轮分差，`deltas` 是校正阶段每轮的 `H − F`，两张表的行不一一对应。
- 对每个备选计算其相对树第一名的分差变化，再求跨校正轮的样本方差，最后对备选取平均。`fastVar`、`strongVar` 和 `deltaVar` 分别使用校正轮中的 F、H 和 H − F。少于两轮时填 0，分析方差时需排除。

## 挑战者复搜和历史启发

两种模式默认关闭，只与原版选牌、固定树和分差复核搭配，各自单独启用。

```json
{"op":"plan","moves":["start:C203","start:C202"],"timeMs":1000,"challenge":true}
{"op":"plan","timeMs":1000,"historyHeuristic":true}
```

### 挑战者复搜

限时模式在复核可用时间过去约 70% 后，每完成一轮就检查一次原版改选条件。若一直未达到，继续原复核直到截止。若出现挑战者，则用剩余时间复搜。固定轮数模式先做指定轮数的原复核，达到改选条件后再验证同样多轮，若有总时限则仍受它约束。

验证只比较原树第一名与挑战者。各自在首次轮到对手时取束宽 32 的前两条整手走法，其他手沿用宽度 12。每轮各路线共享按回合和抽样序号配对的随机数。若只有一条应手，第二列复用第一列。必须同时到达终局才计入。对每种应手策略先跨样本求平均，再比较两方各自较差的均值。挑战者严格领先才接受。若复搜没有完成一轮，保留原复核的决定。

- `stats.challenged` 表示原复核提出过改选，`challengeRejected` 表示复搜否决，`changed` 表示最终改选。
- `challengeMs`、`challengeRounds` 分别为验证耗时和完整验证轮数。`challengeReplies` 在每个完整轮次中对确实有第二种应手的候选计数，每轮至多 2。
- `detail=true` 时，`batches` 仍为原复核的逐轮分差，`challengeBatches` 每行四列，依次是原首选的两种应手及挑战者的两种应手所得分差。

### 历史启发

`historyHeuristic=true` 使用同一原生进程内本局的搜索历史。需要在选起始牌时也传入它，以便清空上一局历史。每次规划沿用同一个进程，不同对局并发时分别使用独立进程。从中局直接开始分析时应使用新进程。关闭开关后不会读取或更新历史。

仅对已生成的根和子节点候选调整尝试顺序。一次规划结束时，复核入围走法按最终选择更新，内部节点只比较正式访问过且均值有差异的兄弟走法。按行动方、动作类型和参数区分，只对入选走法与落选走法之间有区别的动作更新权重。原有估值和回传保持不变。

`stats.historyUpdates` 统计发生权重变化的次数，`historyReorders` 统计重排的列表数，`historyPromotions` 统计首位发生变化的列表数。列表计数包括子节点，不能直接当作最终换招次数。

## 原生自对弈

`selfplay` 从指定开局或完整局面走到结算。它需要真实的牌序，搜索前会遮住暗牌。双方都按 `plan` 的预算对每次规划单独计时。翻出新牌后，如果原计划还剩结束以外的动作，立即重算。省略预算时，完整一局通常需要几十秒。

返回的 `moves` 只含起点之后实际执行的动作，可交给 `trace` 复查。`final` 是结算快照，`replans` 为翻牌后重算次数。`calls` 按时间记录规划的回合编号 `turn`、座位 `p`、在 `moves` 中的零起点位置 `offset`、完整复核轮数 `completed`、是否改选 `changed` 和耗时 `ms`。自对弈省略逐轮分差，单个局面可用 `plan` 配合 `detail=true` 检查。
