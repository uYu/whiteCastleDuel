#include "search.hpp"
#include "pair_model.hpp"
#include "policy.hpp"
#include "zero.hpp"

#include <algorithm>
#include <array>
#include <bitset>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <functional>
#include <limits>
#include <memory>
#include <numeric>
#include <optional>
#include <random>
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

// Precompute individual addends. Combining adjacent additions here would
// change rounding and could change a close beam tie.
struct ValueTables {
    double stock[256], cash[511][3], reserve[3][3][3];
    double growth[9][9], swap[13][256], weight[13];
    // Only lanterns and starting cards need a table. Map their database
    // IDs to compact slots without depending on the order in data.json.
    using Lamps = std::array<std::array<std::array<double, 7>, 3>, 13>;
    std::array<Id, dbSize> slot{};
    std::vector<Lamps> lamp;
    ValueTables() {
        for (int n = 0; n < 256; ++n)
            stock[n] = n * .5 + std::min(3, n) * .45 + (n >= 2 ? .5 : 0);
        for (int n = 0; n <= 510; ++n) for (int seals = 0; seals < 3; ++seals)
            cash[n][seals] = std::min(3, n) * 1.2 + std::max(0, n - 3) * .4 + seals * .2;
        for (int i = 0; i < 3; ++i) for (int f = 0; f < 3; ++f) for (int s = 0; s < 3; ++s)
            reserve[i][f][s] = i * .36 + f * .1 + s * .33;
        for (int i = 0; i <= 8; ++i) for (int j = 0; j <= 8; ++j)
            growth[i][j] = std::max(0., 2.75 - .35 * i - .85 * j);
        // floor((23-turn)/2) is -1 through 11, including the terminal state.
        for (int f = -1; f <= 11; ++f) {
            weight[f+1] = std::min(1., f / 3.);
            for (int i = 0; i < 256; ++i)
                swap[f+1][i] = (std::min(1, i) * 1.8 + i * .3) * (1 - .55 * std::min(1., f / 10.));
        }
        for (int i = 1; i < dbSize; ++i) {
            if (db[i].kind != Kind::Lantern && db[i].kind != Kind::Start) continue;
            slot[i] = Id(lamp.size());
            auto& rates = lamp.emplace_back();
            const double rate = lampRate(Id(i));
            for (int f = -1; f <= 11; ++f)
                for (int n = 0; n <= 2; ++n) for (int a = 0; a <= 6; ++a)
                    rates[f+1][n][a] = f * (rate + .125 * n) + weight[f+1] * (.23 * a + .18);
        }
    }
};

// Score and sort the fixed assets once per turn, leaving cash, resources
// and lamp accessibility for the individual moves. Card and crest lists
// only grow inside one beam, so identical lengths imply identical contents.
struct Assets {
    int points;
    double potential;
    std::array<double, 36> upgrade;
    int count = 0;

    Assets(const Player& p, const Score& other, const ValueTables& table) {
        const auto v = score(p);
        points = v.total - v.parts[0] - v.parts[5] - v.parts[6];
        const int balance = v.white - v.basic;
        const int lead = std::clamp(balance - (other.white - other.basic), -3, 3);
        // Either argument >= 8 makes the growth term zero.
        const auto growth = [&](int mine, int theirs) {
            return table.growth[std::min(8, mine)][std::min(8, theirs)];
        };
        const double swords = growth(v.basic, other.basic);
        const double helmets = swords + 1.35;
        const double blue = growth(v.white, other.white);
        const double flags = std::max(0., 1.7 + .15 * p.step - v.flagRate);

        potential = 3.5 * v.basic + 3.9 * v.white + 2.5 * p.step + 1.8 * v.elite;
        potential += 4 * std::min(2, int(v.basic)) + 1.28 * balance * lead;
        potential += v.katana * swords + v.kabuto * helmets + v.blue * blue + v.flag * flags;
        // Only membership uses bits. Preserve card and score accumulation order.
        std::bitset<dbSize> upgraded;
        for (Id id : p.up) upgraded[id] = true;
        for (Id id : p.cards) {
            if (upgraded[id]) continue;
            const auto& a = db[id].upgraded;
            upgrade[count++] = a.flag * (v.flagRate + flags) + a.kabuto * (v.helmetRate + helmets)
                + a.katana * (v.basic + swords) + a.blue * (v.white + blue);
        }
        std::sort(upgrade.begin(), upgrade.begin() + count, std::greater<double>());
        for (int i = 0; i < count; ++i)
            upgrade[i] = (.25 + upgrade[i] * .8) * (i < 2 ? 1 : i < 4 ? .65 : .15);
    }
};

struct TurnValue {
    const Player& start;
    const Score other;
    const Assets assets;
    // Slot 0 is the unmoved position. Slots 1..18 encode spot and top color.
    // Before any Take, all branches with the same one placement (or
    // collection) share lamp bonuses in their original accumulation order.
    mutable std::bitset<19> ready;
    mutable double bonuses[19][std::tuple_size<decltype(start.lamps.data)>::value];
    TurnValue(const Player& p, const Score& opponent, const ValueTables& table)
        : start(p), other(opponent), assets(p, other, table) {}
    bool unchanged(const Player& p) const {
        return p.step == start.step && p.up.size() == start.up.size() &&
            p.cards.size() == start.cards.size() && p.goods.size() == start.goods.size() &&
            p.garden.size() == start.garden.size() && p.training.size() == start.training.size();
    }
};

const ValueTables& tables() {
    static const ValueTables table;
    return table;
}

double evaluate(const State& s, int who, const TurnValue* turn) {
    const Player& p = s.ps[who];
    const int future = int(std::floor((lastTurn - s.turn) / 2.0));
    if (!future) return score(p).total + (8 - remaining(p)) * .01 + p.step * .001;
    const auto& table = tables();
    std::optional<Assets> changed;
    const auto& assets = turn && turn->unchanged(p) ? turn->assets :
        changed.emplace(p, turn ? turn->other : score(s.ps[1-who]), table);
    const int cash = p.coin + p.seal;
    const int resource = cash / 5 + resourceScore(p.food) + resourceScore(p.iron) + resourceScore(p.pearl);
    const double exact = assets.points + p.points + resource + (8 - remaining(p)) * .01 + p.step * .001;
    double potential = assets.potential;
    potential -= resource * .8;
    const int seals = std::min(2, int(p.seal));
    potential += table.cash[cash][seals];
    potential += table.stock[p.food];
    potential += table.stock[p.iron];
    potential += table.stock[p.pearl];

    for (int i = 0; i < assets.count; ++i) potential += assets.upgrade[i];
    potential += table.reserve[std::min(2, int(p.iron))][std::min(2, int(p.food))][seals];
    double x = exact + table.weight[future+1] * potential + table.swap[future+1][p.swap];
    double* bonuses = nullptr;
    if (turn && turn->start.lamps.size() == p.lamps.size()) {
        const int slot = s.spot < 0 ? 0 : 1 + 3*s.spot + top(s,s.spot);
        bonuses = turn->bonuses[slot];
        if (turn->ready[slot]) {
            for (int i=0; i<p.lamps.size(); ++i) x += bonuses[i];
            return x;
        }
        turn->ready[slot] = true;
    }
    int accessible[3]{}, matching[3]{};
    for (int i = 0; i < 6; ++i)
        if (s.turn < 12 ? s.spots[i].size() < 3 : !s.spots[i].empty()) ++accessible[top(s,i)];
    for (Id id : p.lamps) ++matching[db[id].color];
    for (Id id : p.lamps) {
        const int c = db[id].color;
        const double bonus = table.lamp[table.slot[id]][future+1][std::min(2, matching[c] - 1)][accessible[c]];
        if (bonuses) *bonuses++ = bonus;
        x += bonus;
    }
    return x;
}

} // namespace

double value(const State& s, int who) {
    return evaluate(s, who, nullptr);
}

namespace {

double estimate(const State& s, double base) {
    const auto kind = phase(s);
    double x = base + s.left.size() * 3 + s.queue.size() * 1.8;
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
    double x = 0, base = 0;
    double logPrior = 0; // root pruning only, never backed up

    Turn(const State& state, const Line& line) : s(state), path(line) {}
    Turn(const Turn& parent, const Move& m)
        : s(branch(parent.s, m)), path(parent.path), logPrior(parent.logPrior) {
        path.push_back({m.op, m.a, m.b});
    }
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

// Compare the exact beam projection directly in the next layer. The index
// stores positions, so growing the vector cannot invalidate an entry.
template<class T>
bool sameBytes(const T& a, const T& b) {
    static_assert(std::has_unique_object_representations_v<T>);
    return std::memcmp(&a, &b, sizeof(T)) == 0;
}
template<class T, size_t N>
bool sameBytes(const List<T,N>& a, const List<T,N>& b) {
    static_assert(std::has_unique_object_representations_v<T>);
    return a.len == b.len && std::memcmp(a.begin(), b.begin(), a.len*sizeof(T)) == 0;
}
bool sameBeam(const State& a, const State& b) {
    return sameBytes(actor(a),actor(b)) && sameBytes(a.spots,b.spots) &&
        sameBytes(a.actions,b.actions) && sameBytes(a.left,b.left) && sameBytes(a.queue,b.queue);
}

struct BeamIndex {
    std::vector<int> heads, links;
    void resize(int width) {
        size_t n = 32;
        while (n < 4u * width) n *= 2;
        heads.resize(n);
    }
    void clear() {
        std::fill(heads.begin(), heads.end(), -1);
        links.clear();
    }
    // The child occupies the last slot of next until a duplicate is popped.
    bool insert(const State& s, const std::vector<Turn>& next) {
        // Hash a subset for routing only. Always check the full projection.
        // Mix the resource counters, tile layout and pending action.
        std::uint64_t stock, tiles = 0;
        static_assert(sizeof s.actions <= sizeof tiles && sizeof(Player) >= sizeof stock);
        std::memcpy(&stock, &actor(s), sizeof stock);
        std::memcpy(&tiles, &s.actions, sizeof s.actions);
        const unsigned action = s.queue.empty() ? 0 : 1 + unsigned(menu(s).kind);
        std::uint64_t key = (stock ^ tiles) + action * 257 + s.left.size();
        key ^= key >> 32;
        key *= 0x9e3779b97f4a7c15ull;
        int& head = heads[(key >> 32) & (heads.size() - 1)];
        for (int i = head; i >= 0; i = links[i])
            if (sameBeam(s, next[i].s)) return false;
        links.push_back(head);
        head = int(next.size()) - 1;
        return true;
    }
};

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
auto betterTurn(const Turns& turns, bool finished) {
    // Index breaks exact ties like a stable sort in JS, even for a partial sort.
    return [&turns, finished](int i, int j) {
        const auto& a = turns[i];
        const auto& b = turns[j];
        if (a.x != b.x) return a.x > b.x;
        if (finished && a.path.size() != b.path.size()) return a.path.size() < b.path.size();
        return i < j;
    };
}

// The generator and the policy teacher must use exactly the same action mask.
void beamMoves(const Turn& pos, std::vector<Move>& moves, std::vector<Move>& blocked) {
    const auto& z = pos.s;
    const auto kind = phase(z);
    const bool exchange = actor(z).seal >= 2 && (kind == Phase::Garden || kind == Phase::Train ||
        kind == Phase::Court || kind == Phase::Trade || kind == Phase::Scroll);
    blocked.clear();
    choicesInto(moves, z, exchange, true, exchange ? &blocked : nullptr);
    moves.erase(std::remove_if(moves.begin(), moves.end(), [&](const Move& m) {
        if (m.op == Op::Back) return true;
        if (kind == Phase::Move && !pos.path.empty()) {
            const Step& swap = pos.path.back();
            const auto& adjacent = sides.at(m.a);
            if (adjacent[0] != swap.a && adjacent[1] != swap.a &&
                adjacent[0] != swap.b && adjacent[1] != swap.b) return true;
        }
        return m.op == Op::Exchange && !usefulExchange(actor(z), m.a, blocked);
    }),moves.end());
}

// Preserve the leading two choices in each block of three. Give the next
// slot to the highest-probability remaining path. Duplicate paths from the
// spot-diversity pass still count only once. No change to the tree scores.
std::vector<int> policyOrder(const Turns& turns, const std::vector<int>& original, int capacity) {
    if (int(turns.size()) <= capacity) return original;
    std::vector<int> byPolicy(turns.size()), mixed;
    std::iota(byPolicy.begin(),byPolicy.end(),0);
    std::stable_sort(byPolicy.begin(),byPolicy.end(),[&](int a, int b) {
        return turns[a].logPrior > turns[b].logPrior;
    });
    std::vector<bool> used(turns.size());
    size_t h=0, p=0;
    mixed.reserve(turns.size());
    while (mixed.size()<turns.size()) {
        bool usePolicy = mixed.size()%3 == 2;
        const auto& source = usePolicy ? byPolicy : original;
        auto& offset = usePolicy ? p : h;
        while (used[source[offset]]) ++offset;
        const int i = source[offset++];
        mixed.push_back(i);
        used[i] = true;
    }
    return mixed;
}

// Only retain vector capacity between successive beam searches. No
// states, estimates or visits are shared between review samples.
struct BeamScratch {
    Turns beam, next;
    std::vector<Move> moves, blocked;
    BeamIndex seen;
    std::vector<int> index;
};

Turns turnPlans(const State& s, int width, int limit, bool widen = false,
                SearchStats* policy = nullptr, BeamScratch* reuse = nullptr) {
    // This search stops before End. A climb can set the opponent's path, which
    // is not part of score(), so this score is fixed for all descendants.
    std::optional<TurnValue> initial;
    if (s.turn < 22) initial.emplace(actor(s), score(s.ps[1 - s.p]), tables());
    const auto* turn = initial ? &*initial : nullptr;
    BeamScratch local;
    auto& [beam, next, moves, blocked, seen, index] = reuse ? *reuse : local;
    seen.resize(width);
    beam.clear();
    beam.push_back({s, {}});
    Turns ranked;
    auto finish = [&](Turn& t) {
        t.x = t.base;
        cashOut(t);
        // With a single slot the first sorted item always survives de-dup.
        if (limit == 1 && !ranked.empty()) {
            Turn& first = ranked[0];
            if (t.x > first.x || (t.x == first.x && t.path.size() < first.path.size())) first = t;
        } else {
            ranked.push_back(t);
        }
    };
    beam[0].base = evaluate(s, s.p, turn);
    if (phase(s) == Phase::Finish) finish(beam[0]);
    for (int depth = 0; depth < 25 && !beam.empty(); ++depth) {
        next.clear();
        seen.clear();
        int expanded = 0;
        index.resize(beam.size());
        std::iota(index.begin(), index.end(), 0);
        const auto higher = betterTurn(beam, false);
        // A policy layer interleaves two full rankings. In a wide rollout
        // layer, first rank only the minimum number of parents we need.
        const bool partial = !policy && int(beam.size()) > 2 * width;
        if (partial) {
            std::partial_sort(index.begin(), index.begin() + width, index.end(), higher);
        } else {
            std::sort(index.begin(), index.end(), higher);
            if (policy && int(beam.size()) > width) index = policyOrder(beam, index, width);
        }
        for (int rank = 0; rank < int(index.size()); ++rank) {
            // Blocked parents consume no slot. Sort the unsorted remainder
            // only if not enough of the leading parents could expand.
            if (partial && rank == width) std::sort(index.begin() + width, index.end(), higher);
            const auto& pos = beam[index[rank]];
            const State& z = pos.s;
            const Phase kind = phase(z);
            if (kind == Phase::Finish) continue;
            beamMoves(pos, moves, blocked);
            const auto startNext = next.size(), startRank = ranked.size();
            const bool infer = policy && moves.size()>1;
            PolicyInput::Anchor anchor;
            double logZ = -std::numeric_limits<double>::infinity();
            for (const Move& m : moves) {
                // Build the child in its final slot. Keep it only if live
                // and unique. Existing index entries use stable offsets.
                Turn& t = next.emplace_back(pos, m);
                if (infer) {
                    ++policy->policyCalls;
                    const double l = PolicyInput(z,m,t.s).logit(&anchor);
                    t.logPrior += l;
                    logZ = std::max(l,logZ) + std::log1p(std::exp(-std::abs(l-logZ)));
                }
                const bool done = phase(t.s) == Phase::Finish;
                if (!done && !seen.insert(t.s, next)) {
                    next.pop_back();
                    continue;
                }
                // A pending menu may change without touching the board or stock.
                // The opponent's score is constant for this turn.
                t.base = sameBytes(actor(z),actor(t.s)) && sameBytes(z.spots,t.s.spots)
                    ? pos.base : evaluate(t.s,t.s.p,turn);
                if (done) {
                    finish(t);
                    next.pop_back();
                } else t.x = estimate(t.s,t.base);
            }
            // Normalize over siblings before comparing paths from different parents.
            if (infer) {
                for (auto j=startNext; j<next.size(); ++j) next[j].logPrior -= logZ;
                for (auto j=startRank; j<ranked.size(); ++j) ranked[j].logPrior -= logZ;
            }
            if (!moves.empty() && ++expanded >= width) break;
        }
        beam.swap(next);
    }
    if (limit == 1) return ranked;
    index.resize(ranked.size());
    std::iota(index.begin(), index.end(), 0);
    std::sort(index.begin(), index.end(), betterTurn(ranked, true));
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
    if (policy) index = policyOrder(ranked,index,limit);
    Turns selected;
    std::unordered_set<std::string> finals;
    for (int i : index) {
        if (!finals.insert(finalKey(ranked[i].s)).second) continue;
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
    BeamScratch scratch{};

    Turns generate(const State& s, int width, int limit, bool widen) {
        if (!enabled) return turnPlans(s, width, limit, widen, nullptr, &scratch);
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
        auto plans = turnPlans(s, width, limit, widen, nullptr, &scratch);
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
    bool leafModel = false;
    bool pairLeaf = false;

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
        const bool descend = (depth > 1 || extend) && n.turn < lastTurn;
        if (descend) {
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
        } else if (leafModel || pairLeaf) {
            // A leaf predicts the entire final margin. Carry it up once,
            // indexed by seat, without adding the path's gains a second time.
            if (!descend) {
                const auto& z = m.plan.s;
                if (n.turn == lastTurn) gains[0] = value(z, 0) - value(z, 1);
                else if (pairLeaf) {
                    gains[0] = PairInput(z).predict(0);
                    ++stats.pairLeafCalls;
                }
                else {
                    gains[0] = ValueInput(z).predict(0);
                    ++stats.leafCalls;
                }
                gains[1] = -gains[0];
            }
            reward = gains[who];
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

// One-ply replies only. The fixed board, yards and paths belong to
// this review. No child nodes, rewards or draw outcomes are cached.
struct ReviewTable {
    std::unordered_map<std::string, Line> entries;
    std::vector<Move> moves;
    std::string key;

    bool respond(const State& s, int width, State& out, PlanCache& cache) {
        const auto& opponent = s.ps[1 - s.p];
        key.clear();
        addBytes(key, s.p);
        addBytes(key, s.turn);
        addBytes(key, width);
        addBytes(key, actor(s));
        addBytes(key, s.actions);
        addBytes(key, s.spots);
        // No network is used in this beam. The only opponent inputs are
        // garden and yard occupancy and the basic/white counts used by
        // Assets. Training already determines the opponent's basic count.
        addBytes(key, opponent.garden);
        addBytes(key, opponent.training);
        addBytes(key, score(opponent).white);
        addBytes(key, s.decks);
        addBytes(key, s.goods);
        addBytes(key, s.lamps);
        addBytes(key, s.supply);

        ++cache.stats.ttProbes;
        auto it = entries.find(key);
        if (it != entries.end()) {
            ++cache.stats.ttHits;
            out = s;
            // Reapply all payments, exchanges and climbs to the current
            // players. In particular, a climb can set the other route.
            for (const Step& step : it->second) {
                choicesInto(moves, out);
                auto m = std::find_if(moves.begin(), moves.end(), [&](const Move& m) {
                    return m.op == step.op && m.a == step.a && m.b == step.b;
                });
                if (m == moves.end()) throw std::logic_error("Invalid cached review move");
                out = branch(out, *m);
            }
            return true;
        }
        const auto plans = cache.generate(s, width, 1, false);
        if (plans.empty()) return false;
        if (entries.size() < 2048) entries.emplace(key, plans[0].path);
        out = plans[0].s;
        return true;
    }
};

// The root opens moves *before* each visit. 45 previous visits are
// needed to open candidate 12. Keep the original capacity below root.
constexpr int widerVisits = 46;
using Batch = std::array<double,widerCount>;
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
    ReviewTable table;
    // The candidate is already a complete turn. Include it in the four plies.
    const int stop = options.valueModel ? std::min(lastTurn, int(s.turn) + 3) : lastTurn;
    // Turns are zero-based. Only roots with four to six plies left change.
    const int remainingPlies = lastTurn + 1 - s.turn;
    const bool wideTail = options.endgame && remainingPlies >= 4 && remainingPlies <= 6;
    auto simulate = [&](Batch& batch, Draws& draws, Rng& stream, const Deadline& limit,
                        bool correction, bool strong) {
        for (int i = 0; i < count; ++i) {
            auto z = root.edges[i].plan.s;
            bool pending = strong;
            while (z.turn < stop) {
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
                    const bool wide = wideTail && next.turn >= lastTurn - 1;
                    if (wide) ++stats.wideReplies;
                    const int width = wide ? 52 : 12;
                    if (options.reviewCache && phase(next) == Phase::Move &&
                        next.left.empty() && !next.swapped && next.spot == -1) {
                        if (!table.respond(next, width, z, cache)) return false;
                    } else {
                        const auto reply = cache.generate(next, width, 1, false);
                        if (reply.empty()) return false;
                        z = reply[0].s;
                    }
                }
                if (!correction) ++stats.turns;
            }
            if (z.turn == lastTurn) batch[i] = value(z,s.p) - value(z,1-s.p);
            else {
                batch[i] = ValueInput(z).predict(s.p);
                ++stats.valueCalls;
            }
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

#include "zero.inc"

} // namespace

ZeroResult zeroPlan(const State& state,const ZeroOptions& options) {
    if (!std::isfinite(options.timeMs) || options.timeMs<0 || options.timeMs>60000 ||
        options.simulations<1 || options.simulations>8192)
        throw std::invalid_argument("Invalid Zero search budget");
    Deadline deadline(Clock::now(),options.timeMs);
    ZeroResult out;
    ZeroSearch search(options,out);
    search.search(publicState(state),deadline);
    return out;
}

std::array<double,2> zeroPredict(const ZeroState& state,const ZeroAction& action) {
    const auto& net=zeroWeights();
    if (!net.learned) throw std::logic_error("Expected a Zero checkpoint");
    return {net.policy(action),std::tanh(net.outcome(state))};
}

std::vector<PolicySample> policySamples(const State& state, const Path& path) {
    Turn pos{publicState(state),{}};
    if (phase(pos.s)==Phase::Start || pos.s.turn>=terminalTurn ||
        path.empty() || path.size()>26 || path.back()!="end")
        throw std::invalid_argument("Expected a pre-endgame teacher path ending in end");
    std::vector<PolicySample> out;
    std::vector<Move> moves, blocked;
    for (size_t k=0; k+1<path.size(); ++k) {
        if (phase(pos.s)==Phase::Finish) throw std::invalid_argument("Path spans turns");
        beamMoves(pos, moves, blocked);
        PolicySample sample;
        for (const auto& m : moves) {
            const auto id = moveId(m);
            if (id == path[k]) sample.target = int(sample.choices.size());
            if (moves.size()>1) sample.choices.push_back({id,PolicyInput(pos.s,m,branch(pos.s,m))});
        }
        if (sample.target < 0) throw std::invalid_argument("Invalid policy action");
        const auto& chosen = moves[sample.target];
        pos.s = branch(pos.s,chosen);
        pos.path.push_back({chosen.op,chosen.a,chosen.b});
        if (moves.size()>1) out.push_back(std::move(sample));
    }
    if (phase(pos.s)!=Phase::Finish) throw std::invalid_argument("Incomplete policy path");
    return out;
}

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
    const int networks = options.valueModel + options.leafModel + options.pairLeaf + options.policy;
    const int experiments = options.wideReview + options.widerReview + options.deeperTree;
    if (experiments && (!options.policy || options.endgame || experiments > 1))
        throw std::invalid_argument("Select one policy experiment at a time");
    if (options.deeperTree && !options.timed)
        throw std::invalid_argument("deeperTree requires timed review");
    if (options.reviewCache && !options.policy)
        throw std::invalid_argument("reviewCache requires policy");
    if (options.endgame && !options.policy)
        throw std::invalid_argument("endgame requires policy");
    if (networks > 1 ||
        (networks && (options.mlmc || options.treeMs ||
         options.transpositions || options.challenge || options.historyHeuristic || options.openingMultiPV)))
        throw std::invalid_argument("valueModel, leafModel, pairLeaf and policy require separate original searches");
    const auto start = Clock::now();
    const Deadline deadline(start, options.timeMs);
    // Preserve the original terminal scoring boundary and candidate capacities.
    // Deeper search receives one quarter of the existing deadline, root included.
    const bool deepen = options.deeperTree && state.turn < terminalTurn;
    const Deadline treeDeadline(start, deepen ? options.timeMs / 4 :
                                (options.treeMs ? options.treeMs : options.timeMs));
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
    const int rootLimit = options.widerReview ? widerCount : actionCount(simulations);
    auto plans = turnPlans(s, width, search ? std::min(width, rootLimit) : 1, search,
                           options.policy && s.turn < terminalTurn ? &out.stats : nullptr);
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
    tree.leafModel = options.leafModel;
    tree.pairLeaf = options.pairLeaf;
    if (history) history->order(plans, stats);
    Node root(s, std::move(plans));
    root.expand();
    std::array<int,3> early{};
    const int visits = deepen ? std::numeric_limits<int>::max() :
        (options.widerReview ? widerVisits : simulations);
    const int startDepth = deepen ? 5 : horizon;
    for (int i = 0; i < visits && !treeDeadline.expired(); ++i) {
        tree.visit(root, std::min(startDepth, 24 - s.turn));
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
    const int capacity = options.widerReview ? widerCount : (options.wideReview ? wideCount : 3);
    const int count = std::min(capacity, root.open);
    stats.reviewed = count;
    if (options.treeMs || deepen) {
        // Charge destruction of the expanded tree to this planning call.
        for (auto& edge : root.edges) edge.outcomes.clear();
    }
    if (options.treeMs || experiments)
        stats.treeMs = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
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
    stats.chosenRank = winner + 1;
    out.path = ids(root.edges[winner].plan);
    return out;
}

} // namespace himeji
