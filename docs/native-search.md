# C++ 高级策略与复核搜索

构建和测试使用 Node.js 20 以上版本以及 C++17 编译器。普通构建保留浮点运算顺序，策略网络的权重已随源码提供。

```sh
npm run build:native
node --test tests/native-review.mjs
build/native/himeji-ai <<'JSON'
{"op":"plan","moves":["start:C203","start:C202"],"policy":true,"reviewCache":true,"reviewRounds":96,"detail":true}
{"op":"selfplay","seed":186701,"first":0,"policy":true,"reviewCache":true,"wideReview":true,"reviewRounds":"timed","timeMs":1000}
JSON
```

可选的 `npm run build:native -- --pgo` 使用 Clang、匹配版本的 `llvm-profdata` 和支持 LTO 的链接器。构建脚本用两局固定预算自对弈记录代码执行频率，保持策略权重不变。输出为单独的 `build/native/himeji-ai-pgo`。可用以下命令测试该程序。

```sh
HIMEJI_NATIVE="$PWD/build/native/himeji-ai-pgo" node --test tests/native-review.mjs
```

## 选项

`plan` 与 `selfplay` 通过 `policy:true` 开启根候选策略网络。默认复核最多 3 条候选，树的基础深度为 3 手，通常访问 13 次，最后三手采用原有残局搜索。以下选项都默认关闭。

| 选项 | 行为 |
| --- | --- |
| `reviewCache` | 单次规划内保存最多 2,048 条确定性应手。可叠加下方任意一种实验。 |
| `wideReview` | 复核最多 6 条候选，保留原树。 |
| `widerReview` | 复核最多 12 条候选。根访问 46 次以开放第 12 条路线，保留子节点原有候选池上限。 |
| `deeperTree` | 仅限时模式。前 21 手以 5 手为基础深度，生成根候选和树搜索共用总时限的四分之一，复核仍最多 3 条。最后三手恢复原树。 |

后三个选项互斥，也不能与 `endgame` 同时使用。使用其中一个时，`plan` 的 `stats.reviewed` 是进入复核名单的候选数，`chosenRank` 是最终选中路径在名单中的名次，从 1 开始。直接选招时二者为 0。`treeMs` 记录候选生成和树搜索阶段的用时。

`reviewRounds` 为非负整数时按固定轮数运行，0 表示只看树搜索结果。限时模式用 `"timed"`，每次规划默认 1,000 毫秒软时限，遇到新的明牌可重新规划。一轮须完成全部入选候选的模拟才计入结果。增加候选会影响抽样顺序和限时内的完整轮数。加宽或加深会改变策略。

## 等价性检查

引擎预计算付款组合、换位动作和估值中的固定加数，复用同一手内不变的资产计分和灯牌收益。束搜索用哈希定位后比较完整的判等字段，按生成顺序处理同分项，保留原有浮点加法顺序。

复核缓存只在抽牌后查询，命中时在当前局面重新执行动作序列。抽牌、树访问和奖励回传仍按原流程处理。若新增依赖对方状态的效果或评分项，应同步检查 `ReviewTable` 的键。对照缓存开关时固定局面与轮数，比较候选、逐轮分差和路径，忽略耗时与 `ttProbes`、`ttHits`。限时模式下轮数变化可能导致改选。
