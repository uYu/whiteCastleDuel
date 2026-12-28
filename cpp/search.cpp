#include "search.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <functional>
#include <limits>
#include <memory>
#include <numeric>
#include <stdexcept>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>
#include <utility>

namespace himeji {
namespace {

constexpr int closingTurn = 20;
constexpr int lastTurn = 23;
constexpr int horizon = 3;
constexpr int terminalTurn = 24 - horizon;

int expertWidth(int turn) { return turn >= closingTurn ? 200 : 128; }
int actionCount(int visits) { return 2 + int(1.5 * std::sqrt(visits)); }

// Keep JavaScript's double arithmetic and evaluation order (-ffp-contract=off).
double lampRate(Id id) {
    const auto& a = db[id].income;
    return .2 * a.coin + .48 * a.seal + .32 * a.food + .56 * a.iron
        + .25 * a.pearl + .58 * a.points;
}

} // namespace

double value(const State& s, int who) {
    const Player& p = s.ps[who];
    const auto v = score(p);
    const int future = int(std::floor((lastTurn - s.turn) / 2.0));
    const double exact = v.total + (8 - remaining(p)) * .01 + p.step * .001;
    if (!future) return exact;

    const auto other = score(s.ps[1 - who]);
    const int balance = v.white - v.basic;
    const int lead = std::clamp(balance - (other.white - other.basic), -3, 3);
    const auto growth = [](int mine, int theirs) {
        return std::max(0., 2.75 - .35 * mine - .85 * theirs);
    };
    const double swords = growth(v.basic, other.basic);
    const double helmets = swords + 1.35;
    const double blue = growth(v.white, other.white);
    const double flags = std::max(0., 1.7 + .15 * p.step - v.flagRate);

    double potential = 3.5 * v.basic + 3.9 * v.white + 2.5 * p.step + 1.8 * v.elite;
    potential += 4 * std::min(2, int(v.basic)) + 1.28 * balance * lead;
    potential += v.katana * swords + v.kabuto * helmets + v.blue * blue + v.flag * flags;
    const int cash = p.coin + p.seal;
    potential -= (v.parts[5] + v.parts[6]) * .8;
    potential += std::min(3, cash) * 1.2 + std::max(0, cash - 3) * .4 + std::min(2, int(p.seal)) * .2;
    for (int amount : {p.food, p.iron, p.pearl})
        potential += amount * .5 + std::min(3, amount) * .45 + (amount >= 2 ? .5 : 0);

    std::array<double, 36> upgrade{};
    int count = 0;
    for (Id id : p.cards) {
        if (std::find(p.up.begin(), p.up.end(), id) != p.up.end()) continue;
        const auto& a = db[id].upgraded;
        upgrade[count++] = a.flag * (v.flagRate + flags) + a.kabuto * (v.helmetRate + helmets)
            + a.katana * (v.basic + swords) + a.blue * (v.white + blue);
    }
    std::sort(upgrade.begin(), upgrade.begin() + count, std::greater<double>());
    for (int i = 0; i < count; ++i)
        potential += (.25 + upgrade[i] * .8) * (i < 2 ? 1 : i < 4 ? .65 : .15);

    const double swap = std::min(1, int(p.swap)) * 1.8 + p.swap * .3;
    const double k = std::min(1., future / 3.);
    potential += std::min(2, int(p.iron)) * .36 + std::min(2, int(p.food)) * .1 + std::min(2, int(p.seal)) * .33;
    double x = exact + k * potential + swap * (1 - .55 * std::min(1., future / 10.));
    int accessible[3]{}, matching[3]{};
    for (int i = 0; i < 6; ++i)
        if (s.turn < 12 ? s.spots[i].size() < 3 : !s.spots[i].empty()) ++accessible[top(s,i)];
    for (Id id : p.lamps) ++matching[db[id].color];
    for (Id id : p.lamps) {
        const int c = db[id].color;
        x += future * (lampRate(id) + .125 * std::min(2, matching[c] - 1)) + k * (.23 * accessible[c] + .18);
    }
    return x;
}

namespace {

double estimate(const State& s) {
    const auto kind = phase(s);
    double x = value(s, s.p) + s.left.size() * 3 + s.queue.size() * 1.8;
    if (kind == Phase::Move) x += 7;
    if (kind == Phase::Pay || kind == Phase::Scroll) x += 1.4;
    if (kind == Phase::Up)
        x += 1.8 * (std::min(int(menu(s).n), int(unflipped(actor(s)).size())) - 1);
    return x;
}

bool usefulExchange(const Player& p, int key, const std::vector<Move>& blocked) {
    for (const auto& move : blocked) {
        const auto& c = move.cost;
        const int need = c.any ? c.any - p.food - p.iron - p.pearl : c[key] - p[key];
        const int seals = p.seal - need * 2;
        if (need > 0 && seals >= c.seal && p.coin >= c.coin && seals + p.coin >= c.mixed) return true;
    }
    return false;
}

// Paths only need move identifiers. Payments and labels are reconstructed
// at the UI boundary. A beam has at most 25 steps and 5 final exchanges.
struct Step { Op op; Id a, b; };
using Line = List<Step, 32>;
struct Turn {
    State s;
    Line path;
    double x = 0;
};

Path ids(const Turn& turn) {
    Path path;
    for (const Step& m : turn.path) path.push_back(moveId({m.op, m.a, m.b}));
    path.emplace_back("end");
    return path;
}

void cashOut(Turn& best) {
    if (best.s.turn < 22 || actor(best.s).seal < 2) return;
    struct Exchange { int key, n; };
    std::array<Exchange, 3> costs;
    for (int k = 0; k < 3; ++k) {
        const int v = actor(best.s)[k];
        costs[k] = {k, (v < 3 ? 3 : 7) - v};
    }
    std::stable_sort(costs.begin(), costs.end(), [](Exchange a, Exchange b) {return a.n < b.n;});
    Turn cur = best;
    for (const auto& exchange : costs) {
        const int key = exchange.key, n = exchange.n;
        if (n <= 0 || actor(cur.s).seal < 2*n) continue;
        for (int i = 0; i < n; ++i) {
            const auto ms = choices(cur.s);
            const auto it = std::find_if(ms.begin(), ms.end(), [=](const Move& m) {
                return m.op == Op::Exchange && m.a == key;
            });
            if (it == ms.end()) throw std::logic_error("No exchange for final conversion");
            cur.path.push_back({it->op, it->a, it->b});
            cur.s = branch(cur.s, *it);
        }
        cur.x = value(cur.s, cur.s.p);
        if (cur.x > best.x) best = cur;
    }
}

// Match the two different projections used by JSON.stringify in the JS
// search. All game fields here have canonical byte representations. Compare
// full keys after hashing, and only include active entries of variable lists.
template<class T>
void addBytes(std::string& out, const T& x) {
    static_assert(std::has_unique_object_representations_v<T>);
    out.append(reinterpret_cast<const char*>(&x), sizeof x);
}
template<class T, size_t N>
void addBytes(std::string& out, const List<T, N>& xs) {
    static_assert(std::has_unique_object_representations_v<T>);
    out.push_back(char(xs.len));
    out.append(reinterpret_cast<const char*>(xs.begin()), xs.len * sizeof(T));
}
std::string beamKey(const State& s) {
    std::string bytes;
    bytes.reserve(sizeof(Player) + 34 + s.queue.size()*sizeof(Frame));
    addBytes(bytes, actor(s));
    addBytes(bytes, s.spots);
    addBytes(bytes, s.actions);
    addBytes(bytes, s.left);
    addBytes(bytes, s.queue);
    return bytes;
}
std::string finalKey(const State& s) {
    const auto& p = actor(s);
    std::string bytes;
    bytes.reserve(96);
    addBytes(bytes, s.spots);
    addBytes(bytes, s.actions);
    addBytes(bytes, p.cards);
    addBytes(bytes, p.up);
    addBytes(bytes, p.training);
    addBytes(bytes, p.garden);
    addBytes(bytes, p.path);
    addBytes(bytes, p.step);
    addBytes(bytes, p.goods);
    addBytes(bytes, p.lamps);
    return bytes;
}

using Turns = std::vector<Turn>;
std::vector<int> order(const Turns& turns, bool finished) {
    std::vector<int> index(turns.size());
    std::iota(index.begin(), index.end(), 0);
    // Index breaks exact ties like a stable sort in JS.
    std::sort(index.begin(), index.end(), [&](int i, int j) {
        const auto& a = turns[i];
        const auto& b = turns[j];
        if (a.x != b.x) return a.x > b.x;
        if (finished && a.path.size() != b.path.size()) return a.path.size() < b.path.size();
        return i < j;
    });
    return index;
}

Turns turnPlans(const State& s, int width, int limit, bool widen = false) {
    Turns ranked, beam, next;
    beam.push_back({s, {}});
    auto finish = [&](Turn& t) {
        t.x = value(t.s, t.s.p);
        cashOut(t);
        // With a single slot the first sorted item always survives de-dup.
        if (limit == 1 && !ranked.empty()) {
            Turn& first = ranked[0];
            if (t.x > first.x || (t.x == first.x && t.path.size() < first.path.size())) first = t;
        } else {
            ranked.push_back(t);
        }
    };
    if (phase(s) == Phase::Finish) finish(beam[0]);
    std::unordered_set<std::string> seen;
    for (int depth = 0; depth < 25 && !beam.empty(); ++depth) {
        next.clear();
        seen.clear();
        int expanded = 0;
        for (int i : order(beam, false)) {
            const auto& pos = beam[i];
            const State& z = pos.s;
            const Phase kind = phase(z);
            if (kind == Phase::Finish) continue;
            const bool exchange = actor(z).seal >= 2 && (kind == Phase::Garden || kind == Phase::Train ||
                kind == Phase::Court || kind == Phase::Trade || kind == Phase::Scroll);
            std::vector<Move> blocked;
            const auto moves = choices(z, exchange, true, exchange ? &blocked : nullptr);
            bool playable = false;
            for (const Move& m : moves) {
                if (m.op == Op::Back) continue;
                if (kind == Phase::Move && !pos.path.empty()) {
                    const Step& swap = pos.path.back();
                    const auto& adjacent = sides.at(m.a);
                    if (adjacent[0] != swap.a && adjacent[1] != swap.a &&
                        adjacent[0] != swap.b && adjacent[1] != swap.b) continue;
                }
                if (m.op == Op::Exchange && !usefulExchange(actor(z), m.a, blocked)) continue;
                playable = true;
                Turn t{branch(z, m), pos.path};
                t.path.push_back({m.op, m.a, m.b});
                if (phase(t.s) == Phase::Finish) {
                    finish(t);
                } else if (seen.insert(beamKey(t.s)).second) {
                    t.x = estimate(t.s);
                    next.push_back(t);
                }
            }
            if (playable && ++expanded >= width) break;
        }
        beam.swap(next);
    }
    if (limit == 1) return ranked;
    auto index = order(ranked, true);
    if ((widen || s.turn >= terminalTurn) && phase(s) == Phase::Move) {
        const int keep = s.turn >= terminalTurn ? 0 : std::min(2, int(index.size()));
        std::array<bool, 6> spots{};
        std::vector<int> unique;
        for (int i = 0; i < int(index.size()); ++i) {
            const int spot = ranked[index[i]].s.spot;
            if (!spots.at(spot) && i >= keep) unique.push_back(index[i]);
            spots[spot] = true;
        }
        index.insert(index.begin()+keep, unique.begin(), unique.end());
    }
    Turns selected;
    seen.clear();
    for (int i : index) {
        if (!seen.insert(finalKey(ranked[i].s)).second) continue;
        selected.push_back(ranked[i]);
        if (int(selected.size()) == limit) break;
    }
    return selected;
}

struct Rng {
    std::uint32_t seed;
    double operator()() {
        seed = 1664525u * seed + 1013904223u;
        return seed / 4294967296.;
    }
};

template<typename Random>
bool sampleReveals(State& s, Random&& random) {
    auto masked = [](const auto& pile) { return !pile.empty() && !pile.front(); };
    if (!std::any_of(s.decks.begin(), s.decks.end(), masked) &&
        !std::any_of(s.goods.begin(), s.goods.end(), masked) &&
        std::find(s.lamps.begin(), s.lamps.end(), 0) == s.lamps.end()) return false;

    std::array<bool, dbSize> seen{};
    auto mark = [&](const auto& xs) { for (Id id : xs) seen[id] = true; };
    int goods = 0;
    for (const auto& p : s.ps) {
        mark(p.cards); mark(p.lamps); mark(p.goods);
        goods += p.goods.size();
    }
    mark(s.lamps);
    for (const auto& pile : s.decks) mark(pile);
    for (const auto& pile : s.goods) {
        mark(pile);
        goods += pile.size();
    }
    auto draw = [&](Kind kind) -> Id {
        std::array<Id, dbSize> pool;
        int n = 0;
        for (int i = 1; i < dbSize; ++i)
            if (!seen[i] && db[i].kind == kind && (goods == 8 || !db[i].promo)) pool[n++] = Id(i);
        const int index = int(random() * n); // JS consumes a draw even for an empty pack
        const Id id = n ? pool[index] : 0;
        seen[id] = true;
        return id;
    };
    for (auto& pile : s.decks) if (masked(pile)) pile.front() = draw(Kind::Deck);
    for (int i = 0; i < 2; ++i)
        if (masked(s.goods[i])) s.goods[i].front() = draw(i ? Kind::Luxury : Kind::Common);
    for (auto& id : s.lamps) if (!id) id = draw(Kind::Lantern);
    return true;
}

State passTurn(const State& s) { return branch(s, Move{Op::End}); }

double openingValue(const State& s, int who) {
    if (s.phase == Phase::Start) {
        double worst = std::numeric_limits<double>::infinity();
        for (auto m : choices(s)) worst = std::min(worst, openingValue(branch(s, m), who));
        return worst;
    }
    const Turn first = turnPlans(s, 32, 1).at(0);
    const double base = value(s, s.p);
    const double opening = base + (first.x - base) * .55;
    if (who == s.p) return opening;
    const auto next = passTurn(first.s);
    const Turn reply = turnPlans(next, 32, 1).at(0);
    const double start = value(next, next.p);
    return .4 * (reply.x - start) + start - .24 * opening;
}

using Clock = std::chrono::steady_clock;
struct Deadline {
    bool timed;
    Clock::time_point end;
    Deadline(Clock::time_point start, double ms) : timed(ms > 0),
        end(timed ? start + std::chrono::duration_cast<Clock::duration>(
            std::chrono::duration<double,std::milli>(ms)) : Clock::time_point{}) {}
    bool expired() const { return timed && Clock::now() >= end; }
};

// Cache deterministic move generation after the chance draw. Never share
// random draws, edge visits or rewards between different paths.
struct PlanCache {
    bool enabled;
    SearchStats& stats;
    std::unordered_map<std::string, Turns> entries;

    Turns generate(const State& s, int width, int limit, bool widen) {
        if (!enabled) return turnPlans(s, width, limit, widen);
        std::string key;
        key.reserve(sizeof(State) + 2*sizeof(int) + sizeof(bool));
        addBytes(key, s);
        addBytes(key, width);
        addBytes(key, limit);
        addBytes(key, widen);
        ++stats.ttProbes;
        if (auto it = entries.find(key); it != entries.end()) {
            ++stats.ttHits;
            return it->second;
        }
        auto plans = turnPlans(s, width, limit, widen);
        if (entries.size() < 2048) entries.emplace(std::move(key), plans);
        return plans;
    }
};

// One sampled world for all opening lines. The continuation policy gets
// only publicState(world); hidden cards are used solely by the referee.
State openingWorld(const State& view, Rng& rng) {
    State s = view;
    const bool promo = s.goods[0].size() + s.goods[1].size() == 8;
    std::array<bool, dbSize> seen{};
    for (const auto& xs : s.decks) for (Id id : xs) seen[id] = true;
    for (const auto& xs : s.goods) for (Id id : xs) seen[id] = true;
    for (Id id : s.lamps) seen[id] = true;
    auto fill = [&](auto& pile, Kind kind) {
        for (Id& slot : pile) if (!slot) {
            std::array<Id,dbSize> pool;
            int n = 0;
            for (int i = 1; i < dbSize; ++i)
                if (!seen[i] && db[i].kind == kind && (promo || !db[i].promo))
                    pool[n++] = Id(i);
            if (!n) throw std::logic_error("Missing opening cards");
            slot = pool[int(rng() * n)];
            seen[slot] = true;
        }
    };
    for (auto& pile : s.decks) fill(pile, Kind::Deck);
    fill(s.supply, Kind::Lantern);
    fill(s.goods[0], Kind::Common);
    fill(s.goods[1], Kind::Luxury);
    return s;
}

bool advanceOpening(State& world, int depth, const Deadline& deadline) {
    while (world.turn < depth) {
        if (deadline.expired()) return false;
        const auto turns = turnPlans(publicState(world), 32, 1);
        if (turns.empty()) throw std::logic_error("No opening continuation");
        const auto path = ids(turns[0]);
        for (std::size_t i = 0; i < path.size(); ++i) {
            // As in the original review, score the completed last move
            // before End advances to the non-playable turn 24.
            if (world.turn == lastTurn && path[i] == "end") return true;
            auto before = world;
            world = play(before, path[i]);
            if (i + 2 < path.size() && revealed(before, world)) break;
        }
    }
    return true;
}

void searchOpening(const State& s, const std::vector<Move>& moves, const Deadline& deadline,
                   const SearchOptions& options, SearchResult& out) {
    auto& stats = out.stats;
    stats.openingOriginal = out.path.at(0);
    std::vector<std::vector<Move>> lines;
    for (const auto& m : moves) {
        const State next = branch(s, m);
        if (next.phase == Phase::Start) {
            for (const auto& reply : choices(next)) lines.push_back({m, reply});
        } else lines.push_back({m});
    }
    stats.openingLines = int(lines.size());
    if (options.detail) for (const auto& line : lines) {
        Path path;
        for (const auto& m : line) path.push_back(moveId(m));
        out.candidates.push_back(std::move(path));
    }

    std::uint32_t seed = 1;
    for (Id id : s.actions) seed = seed * 7u + db[id].number;
    Rng rng{seed};
    std::vector<double> totals(lines.size());
    auto select = [&]() {
        // Maximize the worst reply AFTER averaging each fixed line across
        // worlds. Neither seat knows the sampled deck at selection time.
        const auto replies = lines.size() / moves.size();
        auto best = -std::numeric_limits<double>::infinity();
        for (std::size_t i = 0; i < moves.size(); ++i) {
            auto first = out.openingScores.begin() + i * replies;
            const double x = *std::min_element(first, first + replies);
            if (x > best || (x == best && moveId(moves[i]) == stats.openingOriginal)) {
                best = x;
                out.path = {moveId(moves[i])};
            }
        }
        stats.openingChanged = out.path[0] != stats.openingOriginal;
    };
    // Extend all lines together. Keep the last complete depth on timeout.
    // Once a terminal batch is available only full games enter the mean.
    while (!deadline.expired() && (options.timed || stats.openingRounds < options.reviewRounds)) {
        const State world = openingWorld(s, rng);
        std::vector<State> positions(lines.size(), world);
        for (std::size_t i = 0; i < lines.size(); ++i)
            for (const auto& m : lines[i]) positions[i] = branch(positions[i], m);
        for (int depth : {2, 4, 8, 16, lastTurn + 1}) {
            if (stats.openingRounds && depth <= lastTurn) continue;
            std::vector<double> batch;
            for (auto& z : positions) {
                if (!advanceOpening(z, depth, deadline)) return;
                batch.push_back(value(z, s.p) - value(z, 1-s.p));
            }
            stats.openingDepth = depth;
            out.openingScores = batch;
            if (depth > lastTurn) {
                ++stats.openingRounds;
                for (std::size_t i = 0; i < lines.size(); ++i) {
                    totals[i] += batch[i];
                    out.openingScores[i] = totals[i] / stats.openingRounds;
                }
                if (options.detail) out.batches.push_back(std::move(batch));
            }
            select();
        }
    }
}

struct Node;
struct Edge {
    Turn plan;
    int visits = 0;
    double sum = 0;
    bool chance = false;
    std::vector<std::unique_ptr<Node>> outcomes;
};
bool higherRank(const Edge& a, const Edge& b) {
    return a.visits != b.visits ? a.visits > b.visits : a.sum > b.sum;
}
struct Node {
    int turn, who;
    double base;
    int visits = 0;
    std::vector<Edge> edges;
    int open = 0;

    Node(const State& s, Turns plans) : turn(s.turn), who(s.p), base(value(s, s.p)) {
        edges.reserve(plans.size());
        for (auto& p : plans) edges.push_back(Edge{std::move(p), 0, 0, false, {}});
    }
    void expand() { open = std::min(actionCount(visits), int(edges.size())); }
    // Use stable root indices as plan identities. Inspect a copy of the
    // order so that a checkpoint cannot change subsequent UCT choices.
    std::array<int,3> shortlist() const {
        std::vector<int> idx(open);
        std::iota(idx.begin(), idx.end(), 0);
        std::stable_sort(idx.begin(), idx.end(), [&](int a, int b) {
            return higherRank(edges[a], edges[b]);
        });
        std::array<int,3> ids{-1,-1,-1};
        std::copy_n(idx.begin(), std::min(3, open), ids.begin());
        std::sort(ids.begin(), ids.end());
        return ids;
    }
    Edge& select() {
        for (int i = 0; i < open; ++i) if (!edges[i].visits) return edges[i];
        const double bonus = 2.5 * std::sqrt(std::log(double(visits)));
        auto uct = [=](const Edge& edge) {
            return edge.sum / edge.visits + bonus / std::sqrt(double(edge.visits));
        };
        int best = 0;
        for (int i = 1; i < open; ++i) if (uct(edges[i]) > uct(edges[best])) best = i;
        return edges[best];
    }
};

#include "history.inc"
#include "challenge.inc"

struct Tree {
    PlanCache& cache;
    int start;
    int simulations;
    std::uint32_t seed;
    Rng random;
    SearchStats& stats;

    MoveHistory* history = nullptr;

    Node& successor(Edge& edge) {
        auto& samples = edge.outcomes;
        const int count = int(samples.size());
        if (!count || (edge.chance && std::int64_t(count)*count <= edge.visits)) {
            auto next = passTurn(edge.plan.s);
            const int index = next.turn * 2 + count % 2 + 48 * (count / 2);
            edge.chance = sampleReveals(next, Rng{seed + std::uint32_t(index) * 0x9e3779b1u});
            const bool last = next.turn == lastTurn;
            const int width = start >= closingTurn ? 38 : 16;
            auto plans = cache.generate(next, last ? 52 : width,
                last ? 1 : std::min(width, actionCount(simulations)), true);
            if (history) history->order(plans, stats);
            samples.push_back(std::make_unique<Node>(next, std::move(plans)));
            stats.nodes++;
            stats.maxDepth = std::max(stats.maxDepth, next.turn - start + 1);
            stats.maxOutcomes = std::max(stats.maxOutcomes, count + 1);
            return *samples.back();
        }
        return *samples[edge.visits % count];
    }

    std::array<double, 2> visit(Node& n, int depth, bool rollout = false) {
        n.expand();
        if (!n.open) return {};
        auto& m = rollout ? n.edges[random() < .8 ? 0 : int(random()*n.open)] : n.select();
        const bool extend = depth == 1 && !rollout && n.visits > 0;
        std::array<double,2> gains{};
        if ((depth > 1 || extend) && n.turn < lastTurn) {
            Node& child = successor(m);
            gains = visit(child, extend ? 2 : depth - 1, rollout || m.visits == 0);
        }
        // Use the acting seat, including the consecutive turns at the midpoint.
        const int who = n.who, other = 1 - who;
        double reward;
        if (start >= terminalTurn) {
            if (n.turn == lastTurn) {
                gains[who] = m.plan.x;
                gains[other] = value(m.plan.s, other);
            }
            const double delta = gains[who] - gains[other];
            reward = gains[who] - .55 * gains[other] + 9 * ((delta > 0) - (delta < 0));
        } else {
            if (n.turn == start) {
                gains[0] *= .12;
                gains[1] *= .12;
            }
            gains[who] += m.plan.x - n.base;
            reward = gains[who] - .5 * gains[other];
        }
        if (!rollout) {
            ++n.visits;
            ++m.visits;
            m.sum += reward;
        }
        return gains;
    }
};

// A higher-fidelity policy only for the first opposing turn. Run the same
// fixed tree on the revealed state, with no review or access to later draws.
struct ReplyCache {
    std::unordered_map<std::string, State> entries;
    State respond(const State& s, PlanCache& cache) {
        ++cache.stats.strongCalls;
        std::string key;
        if (cache.enabled) {
            addBytes(key, s);
            if (auto it = entries.find(key); it != entries.end()) {
                ++cache.stats.strongHits;
                return it->second;
            }
        }
        auto z = s;
        const auto reply = plan(s, SearchOptions{});
        for (const auto& id : reply.path) {
            if (id == "end") break;
            z = play(z, id);
        }
        if (phase(z) != Phase::Finish) throw std::logic_error("Incomplete fixed-tree reply");
        if (cache.enabled && entries.size() < 512) entries.emplace(std::move(key), z);
        return z;
    }
};

using Batch = std::array<double,3>;
using Draws = std::array<std::vector<double>,24>;

// Track the sampling noise of the actual comparisons against candidate 0.
// These diagnostics never affect the estimator or the decision threshold.
struct GapVariance {
    Batch means{};
    double m2 = 0;
    void add(const Batch& b, int count, int n) {
        for (int i = 1; i < count; ++i) {
            const double gap = b[i] - b[0], d = gap - means[i];
            means[i] += d / n;
            m2 += d * (gap - means[i]);
        }
    }
};

// Share quantiles by turn and draw index, across candidates and levels.
// Only whole batches contribute to either mean. Never update the root tree.
int review(PlanCache& cache, const State& s, const Node& root, int count, Rng rng,
           const Deadline& deadline, const SearchOptions& options, SearchResult& out) {
    auto& stats = out.stats;
    ReplyCache replies;
    auto simulate = [&](Batch& batch, Draws& draws, Rng& stream, const Deadline& limit,
                        bool correction, bool strong) {
        for (int i = 0; i < count; ++i) {
            auto z = root.edges[i].plan.s;
            bool pending = strong;
            while (z.turn < lastTurn) {
                if (limit.expired()) return false;
                auto next = passTurn(z);
                auto& shared = draws[next.turn];
                std::size_t at = 0;
                sampleReveals(next, [&]() {
                    if (at == shared.size()) shared.push_back(stream());
                    return shared[at++];
                });
                if (pending && next.p != s.p) {
                    z = replies.respond(next, cache);
                    pending = false;
                } else {
                    const auto reply = cache.generate(next, 12, 1, false);
                    if (reply.empty()) return false;
                    z = reply[0].s;
                }
                if (!correction) ++stats.turns;
            }
            batch[i] = value(z,s.p) - value(z,1-s.p);
        }
        return true;
    };
    const auto verifyAt = options.challenge && deadline.timed
        ? deadline.end - (deadline.end - Clock::now()) * 3 / 10 : deadline.end;
    Batch totals{};
    auto pick = [&]() {
        int best = 0;
        for (int i = 1; i < count; ++i) if (totals[i] > totals[best]) best = i;
        const double threshold = (lastTurn - s.turn) * std::sqrt(double(stats.completed));
        return totals[best] - totals[0] > threshold ? best : 0;
    };

    auto fastLimit = deadline;
    if (options.mlmc) fastLimit.end -= (deadline.end - Clock::now()) / 5;
    Rng paired{rng.seed ^ 0x9e3779b9u};
    while (options.timed || stats.completed < options.reviewRounds) {
        Draws draws;
        Batch batch{};
        if (!simulate(batch, draws, rng, fastLimit, false, false)) break;
        if (options.detail) out.batches.emplace_back(batch.begin(),batch.begin()+count);
        for (int i = 0; i < count; ++i) totals[i] += batch[i];
        ++stats.completed;
        if (options.challenge && options.timed && Clock::now() >= verifyAt && pick()) break;
    }

    const int fastPick = pick();
    if (options.mlmc && stats.completed) {
        const auto start = Clock::now();
        Batch sums{};
        GapVariance fastVar, strongVar, deltaVar;
        while (!deadline.expired()) {
            Draws draws;
            Batch fast{}, strong{}, delta{};
            if (!simulate(fast, draws, paired, deadline, true, false) ||
                !simulate(strong, draws, paired, deadline, true, true)) break;
            for (int i = 0; i < count; ++i) {
                delta[i] = strong[i] - fast[i];
                sums[i] += delta[i];
            }
            ++stats.corrections;
            fastVar.add(fast, count, stats.corrections);
            strongVar.add(strong, count, stats.corrections);
            deltaVar.add(delta, count, stats.corrections);
            if (options.detail) out.deltas.emplace_back(delta.begin(), delta.begin()+count);
        }
        if (stats.corrections > 1 && count > 1) {
            const double divisor = (stats.corrections - 1.) * (count - 1);
            stats.fastVar = fastVar.m2 / divisor;
            stats.strongVar = strongVar.m2 / divisor;
            stats.deltaVar = deltaVar.m2 / divisor;
        }
        // Keep the original threshold in units of the fast sample sum.
        if (stats.corrections)
            for (int i = 0; i < count; ++i)
                totals[i] += sums[i] * stats.completed / stats.corrections;
        stats.correctionMs = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
    }
    const int winner = pick();
    stats.changed = winner != 0;
    stats.corrected = winner != fastPick;
    return winner;
}

} // namespace

SearchResult plan(const State& state, const SearchOptions& options) {
    if (options.reviewRounds < 0 || !std::isfinite(options.timeMs) || options.timeMs < 0 ||
        options.timeMs > 3600000 || (options.timed && !options.timeMs))
        throw std::invalid_argument("Invalid search budget");
    if (!std::isfinite(options.treeMs) || options.treeMs < 0 ||
        (options.treeMs && (!options.timed || options.treeMs >= options.timeMs)))
        throw std::invalid_argument("treeMs requires timed review and must be less than timeMs");
    if (options.mlmc && (!options.timed || options.treeMs))
        throw std::invalid_argument("mlmc requires timed review and the original fixed tree");
    if (options.adaptiveTree && !options.treeMs)
        throw std::invalid_argument("adaptiveTree requires a positive treeMs");
    const auto start = Clock::now();
    const Deadline deadline(start, options.timeMs);
    const Deadline treeDeadline(start, options.treeMs ? options.treeMs : options.timeMs);
    SearchResult out;
    if ((options.challenge && options.historyHeuristic) ||
        ((options.challenge || options.historyHeuristic) &&
         (options.treeMs || options.transpositions || options.mlmc || options.openingMultiPV)))
        throw std::invalid_argument("challenge and historyHeuristic require separate original searches");
    // Each native client handles one game at a time, starting with a card pick.
    MoveHistory* history = nullptr;
    if (options.historyHeuristic) {
        static thread_local MoveHistory current;
        history = &current;
        if (phase(state) == Phase::Start) history->clear();
    }
    const State s = publicState(state);
    if (phase(s) == Phase::Done) return out;
    const auto ordinary = choices(s, false, false);
    if (phase(s) == Phase::Start) {
        double best = -std::numeric_limits<double>::infinity();
        for (const auto& m : ordinary) {
            const double x = openingValue(branch(s,m),s.p);
            if (x > best) {
                best = x;
                out.path = {moveId(m)};
            }
        }
        if (options.openingMultiPV) searchOpening(s, ordinary, deadline, options, out);
        return out;
    }

    // A timed tree needs a longer shortlist. Each node still opens moves
    // progressively from its actual visits, using the original beam widths.
    const int simulations = options.treeMs ? std::numeric_limits<int>::max() :
        (s.turn >= terminalTurn ? 40 : 13);
    const bool search = s.turn < lastTurn;
    const int width = expertWidth(s.turn);
    auto plans = turnPlans(s, width, search ? std::min(width, actionCount(simulations)) : 1, search);
    if (plans.empty()) {
        if (ordinary.empty()) return out;
        for (Op op : {Op::Well, Op::Back})
            for (const auto& m : ordinary) if (m.op == op) {
                out.path = {moveId(m)};
                return out;
            }
        out.path = {moveId(ordinary[0])};
        return out;
    }
    if (!search || plans.size() == 1) {
        out.path = ids(plans.front());
        return out;
    }

    std::uint32_t seed = s.turn + 1;
    for (Id id : s.actions) seed = seed * 7u + db[id].number;
    auto& stats = out.stats;
    stats.nodes = stats.maxDepth = 1;
    PlanCache cache{options.transpositions, stats, {}};
    Tree tree{cache, s.turn, simulations, seed, Rng{seed}, stats};
    tree.history = history;
    if (history) history->order(plans, stats);
    Node root(s, std::move(plans));
    root.expand();
    std::array<int,3> early{};
    for (int i = 0; i < simulations && !treeDeadline.expired(); ++i) {
        tree.visit(root, std::min(horizon, 24 - s.turn));
        if (!options.adaptiveTree) continue;
        if (root.visits == 128) early = root.shortlist();
        if (root.visits == 512 && early == root.shortlist()) {
            stats.stable = true;
            break;
        }
    }
    stats.visits = root.visits;
    stats.rootMoves = root.open;
    std::stable_sort(root.edges.begin(), root.edges.begin()+root.open, higherRank);
    cache.entries.clear();
    const int count = std::min(3, root.open);
    if (options.treeMs) {
        // Charge destruction of the expanded tree to this planning call.
        for (auto& edge : root.edges) edge.outcomes.clear();
        stats.treeMs = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
    }
    if (options.detail)
        for (int i = 0; i < count; ++i) out.candidates.push_back(ids(root.edges[i].plan));
    int winner = 0;
    if (options.timed || options.reviewRounds)
        winner = review(cache, s, root, count, Rng{seed}, deadline, options, out);
    if (options.challenge && winner)
        winner = verifyChallenger(s, root, winner, Rng{seed ^ 0x9e3779b9u}, deadline, options, out);
    if (history) {
        history->learnTree(root, stats);
        if (stats.completed) history->learn(root, count, winner, stats);
    }
    out.path = ids(root.edges[winner].plan);
    return out;
}

} // namespace himeji
