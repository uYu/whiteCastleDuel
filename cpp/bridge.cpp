#include "bridge.hpp"
#include "game.hpp"
#include "search.hpp"
#include "pair_model.hpp"
#include "policy.hpp"
#include "zero.hpp"
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <limits>
#include <map>
#include <stdexcept>
#include <type_traits>
#include <variant>

namespace himeji {
namespace {

using std::string;
using std::string_view;

void require(bool ok, string_view why) {
    if (!ok) throw std::invalid_argument(string(why));
}

// Keep the JSON boundary out of the engine. Rules and search share
// the same typed state and do no serialization inside a search.
struct Json {
    using Array = std::vector<Json>;
    using Object = std::map<string, Json, std::less<>>;
    std::variant<std::nullptr_t, bool, double, string, Array, Object> data;
    Json(std::nullptr_t = nullptr) : data(nullptr) {}
    Json(bool x) : data(x) {}
    Json(double x) : data(x) {}
    template<class T, class = std::enable_if_t<std::is_integral_v<T>>>
    Json(T x) : data(double(x)) {}
    Json(string x) : data(std::move(x)) {}
    Json(string_view x) : data(string(x)) {}
    Json(const char* x) : data(string(x)) {}
    Json(Array a) : data(std::move(a)) {}
    Json(Object o) : data(std::move(o)) {}
    Json(std::initializer_list<Object::value_type> fields) : data(Object(fields)) {}

    bool null() const { return std::holds_alternative<std::nullptr_t>(data); }
    template<class T> const T& as() const {
        auto p = std::get_if<T>(&data);
        if (!p) throw std::invalid_argument("Wrong JSON type");
        return *p;
    }
    const string& text() const { return as<string>(); }
    const Array& items() const { return as<Array>(); }
    const Json* find(string_view key) const {
        const auto& obj = as<Object>();
        const auto it = obj.find(key);
        return it == obj.end() ? nullptr : &it->second;
    }
    const Json& at(string_view key) const {
        const Json* p = find(key);
        if (!p) throw std::invalid_argument("Missing field: " + string(key));
        return *p;
    }
    template<class T = int> T integer(T lo, T hi) const {
        double v = as<double>();
        require(v >= lo && v <= hi && std::trunc(v) == v, "Expected integer in range");
        return static_cast<T>(v);
    }
    bool flag(string_view key, bool fallback = false) const {
        const auto* p = find(key);
        return p ? p->as<bool>() : fallback;
    }
};

struct Parser {
    string_view in;
    size_t pos = 0;
    char peek() const { return pos < in.size() ? in[pos] : '\0'; }
    char next() {
        require(pos < in.size(), "Incomplete JSON");
        return in[pos++];
    }
    bool eat(char ch) {
        if (peek() != ch) return false;
        ++pos;
        return true;
    }
    void spaces() {
        while (eat(' ') || eat('\n') || eat('\r') || eat('\t')) {}
    }
    unsigned hex4() {
        unsigned n = 0;
        for (int i = 0; i < 4; ++i) {
            char c = next();
            const int digit = c >= '0' && c <= '9' ? c-'0' :
                              c >= 'a' && c <= 'f' ? c-'a'+10 :
                              c >= 'A' && c <= 'F' ? c-'A'+10 : -1;
            require(digit >= 0, "Invalid JSON escape");
            n = n * 16 + digit;
        }
        return n;
    }
    string quoted() {
        require(eat('"'), "Expected string");
        string out;
        while (!eat('"')) {
            char c = next();
            require(static_cast<unsigned char>(c) >= 32, "Invalid JSON string");
            if (c != '\\') { out += c; continue; }
            c = next();
            constexpr string_view escapes = "\"\\/bfnrt";
            constexpr string_view chars = "\"\\/\b\f\n\r\t";
            if (c != 'u') {
                const auto i = escapes.find(c);
                require(i != string_view::npos, "Invalid JSON escape");
                out += chars[i];
                continue;
            }
            unsigned n = hex4();
            if (n >= 0xd800 && n <= 0xdbff) {
                require(eat('\\') && eat('u'), "Missing surrogate");
                const unsigned lo = hex4();
                require(lo >= 0xdc00 && lo <= 0xdfff, "Invalid surrogate");
                n = 0x10000 + ((n - 0xd800) << 10) + lo - 0xdc00;
            } else require(n < 0xdc00 || n > 0xdfff, "Unpaired surrogate");
            if (n < 0x80) out += char(n);
            else {
                const int top = n < 0x800 ? 6 : n < 0x10000 ? 12 : 18;
                out += char((top == 6 ? 0xc0 : top == 12 ? 0xe0 : 0xf0) | (n >> top));
                for (int k = top - 6; k >= 0; k -= 6) out += char(0x80 | ((n >> k) & 63));
            }
        }
        return out;
    }
    void digits() {
        size_t start = pos;
        while (peek() >= '0' && peek() <= '9') ++pos;
        require(pos > start, "Expected number");
    }
    Json parse(int depth = 0) {
        require(depth < 48, "JSON is nested too deeply");
        spaces();
        if (eat('{')) {
            Json::Object obj;
            spaces();
            if (eat('}')) return obj;
            do {
                spaces();
                auto k = quoted();
                spaces();
                require(eat(':'), "Missing colon");
                require(obj.emplace(std::move(k), parse(depth + 1)).second, "Duplicate key");
                spaces();
            } while (eat(','));
            require(eat('}'), "Missing closing brace");
            return obj;
        }
        if (eat('[')) {
            Json::Array data;
            spaces();
            if (eat(']')) return data;
            do {
                data.push_back(parse(depth + 1));
                spaces();
            } while (eat(','));
            require(eat(']'), "Missing closing bracket");
            return data;
        }
        if (peek() == '"') return quoted();
        if (in.substr(pos, 4) == "null") { pos += 4; return nullptr; }
        if (in.substr(pos, 4) == "true") { pos += 4; return true; }
        if (in.substr(pos, 5) == "false") { pos += 5; return false; }
        const size_t start = pos;
        eat('-');
        if (!eat('0')) digits();
        if (eat('.')) digits();
        if (eat('e') || eat('E')) {
            if (!eat('+')) eat('-');
            digits();
        }
        double x = std::strtod(string(in.substr(start, pos-start)).c_str(), nullptr);
        require(std::isfinite(x), "Non-finite number");
        return x;
    }
};

void quote(string& out, string_view src) {
    out += '"';
    for (unsigned char ch : src) {
        if (ch == '\\' || ch == '"') out += '\\';
        if (ch < 32) {
            constexpr char hex[] = "0123456789abcdef";
            out += "\\u00";
            out += hex[ch >> 4];
            out += hex[ch & 15];
        } else out += char(ch);
    }
    out += '"';
}
void write(string& out, const Json& j) {
    if (j.null()) out += "null";
    else if (auto p = std::get_if<bool>(&j.data)) out += *p ? "true" : "false";
    else if (auto p = std::get_if<double>(&j.data)) {
        require(std::isfinite(*p), "Non-finite result");
        if (std::abs(*p) < 2147483647 && *p == std::trunc(*p)) out += std::to_string(int(*p));
        else {
            char buf[48];
            std::snprintf(buf, sizeof(buf), "%.17g", *p);
            out += buf;
        }
    } else if (auto p = std::get_if<string>(&j.data)) quote(out, *p);
    else if (auto p = std::get_if<Json::Array>(&j.data)) {
        out += '[';
        for (const auto& item : *p) {
            if (out.back() != '[') out += ',';
            write(out, item);
        }
        out += ']';
    } else {
        out += '{';
        for (const auto& [key, val] : j.as<Json::Object>()) {
            if (out.back() != '{') out += ',';
            quote(out, key);
            out += ':';
            write(out, val);
        }
        out += '}';
    }
}

template<class Range, class Map> Json array(const Range& xs, Map convert) {
    Json::Array out;
    out.reserve(xs.size());
    for (const auto& x : xs) out.emplace_back(convert(x));
    return out;
}
template<class Range> Json values(const Range& xs) {
    return Json::Array(xs.begin(), xs.end());
}

Json card(Id id) { return id ? Json(db[id].id) : Json(nullptr); }
template<class Range> Json cards(const Range& ids) { return array(ids, card); }
template<class Range> Json piles(const Range& xs) { return array(xs, [](const auto& x) { return cards(x); }); }

Json encode(const Player& p) {
    Json::Object obj{
        {"lamps", cards(p.lamps)}, {"cards", cards(p.cards)}, {"up", cards(p.up)},
        {"goods", cards(p.goods)}, {"garden", values(p.garden)}, {"training", values(p.training)},
        {"path", p.path < 0 ? Json(nullptr) : Json(p.path)}, {"step", p.step}
    };
    Json::Object tokens;
    for (int i = 0; i < 3; ++i) tokens.emplace(colorName(i), p.tokens[i]);
    obj.emplace("tokens", std::move(tokens));
    for (int i = 0; i < 7; ++i) obj.emplace(resourceName(i), p[i]);
    return obj;
}

Json encode(const Amount& amount, bool includeAny = false) {
    Json::Object obj;
    for (int i = 0; i < 7; ++i) if (amount[i]) obj.emplace(resourceName(i), amount[i]);
    if (amount.any || includeAny) obj.emplace("any", amount.any);
    if (amount.mixed) obj.emplace("mixed", amount.mixed);
    return obj;
}

// A queued payment refers to a still-visible card. Mirror the JS move's
// rule fields, but leave all presentation strings to the web client.
Json pendingMove(const State& s, const Move& m) {
    const bool trade = s.queue.size() > 1 && s.queue[1].kind == Phase::Trade;
    Json::Object obj{{"id", moveId(m)}, {"ways", Json::Array{}}, {"cost", encode(m.cost, trade)}};
    if (m.op == Op::Act) {
        obj.emplace("ref", refName(m.a));
        obj.emplace("card", card(s.decks.at(m.a-6).front()));
    } else if (m.op == Op::Buy) {
        obj.emplace("i", m.a);
        obj.emplace("card", card(s.decks.at(m.a).front()));
    } else if (m.op == Op::Goods) {
        obj.emplace("i", m.a);
        obj.emplace("tile", card(s.goods.at(m.a).front()));
    } else if (m.op == Op::Use) {
        require(s.queue.size() > 1, "Payment missing scroll");
        obj.emplace("card", card(s.queue[1].id));
    } else throw std::invalid_argument("Invalid payment action");
    return obj;
}

Json encode(const State& s) {
    auto frame = [&](const Frame& t) {
        Json::Object obj{{"kind", phaseName(t.kind)}};
        if (t.origin >= 0) obj.emplace("origin", refName(t.origin));
        if (t.less >= 0) obj.emplace("less", bool(t.less));
        if (t.kind == Phase::Up) obj.emplace("n", t.n);
        if (t.kind == Phase::Scroll) obj.emplace("id", card(t.id));
        if (t.kind == Phase::Lit) obj.emplace("c", colorName(t.c));
        if (t.kind == Phase::Credit) obj.emplace("fixed", encode(t.fixed));
        if (t.kind == Phase::Pay) obj.emplace("move", pendingMove(s, t.move));
        return obj;
    };
    return {
        {"p",s.p}, {"first",s.first}, {"turn",s.turn}, {"phase",phaseName(s.phase)},
        {"swapped",s.swapped}, {"spot",s.spot}, {"ps",Json::Array{encode(s.ps[0]),encode(s.ps[1])}},
        {"left",array(s.left,refName)}, {"queue",array(s.queue,frame)}, {"log",Json::Array{}},
        {"starts",cards(s.starts)}, {"actions",cards(s.actions)}, {"bases",cards(s.bases)},
        {"spots",array(s.spots,[](const auto& xs){return array(xs,colorName);})},
        {"decks",piles(s.decks)}, {"lamps",cards(s.lamps)}, {"supply",cards(s.supply)},
        {"paths",piles(s.paths)}, {"yards",cards(s.yards)}, {"gardens",cards(s.gardens)},
        {"goods",piles(s.goods)}
    };
}
Json encode(const Score& v) {
    return {
        {"flag",v.flag},{"katana",v.katana},{"kabuto",v.kabuto},{"blue",v.blue},
        {"white",v.white},{"endPoints",v.endPoints},{"flagRate",v.flagRate},
        {"helmetRate",v.helmetRate},{"basic",v.basic},{"elite",v.elite},
        {"parts",values(v.parts)},{"total",v.total}
    };
}

Json snapshot(const State& s) {
    const auto r = result(s);
    return {
        {"state",encode(s)}, {"choices",array(choices(s),moveId)},
        {"scores",Json::Array{encode(score(s.ps[0])),encode(score(s.ps[1]))}},
        {"result",Json{{"winner",r.winner},{"by",r.by}}}
    };
}

template<class T, size_t N, class Read>
void load(const Json& input, std::array<T,N>& dst, Read read) {
    const auto& a = input.items();
    require(a.size() == N, "Bad fixed array length");
    for (size_t i = 0; i < N; ++i) dst[i] = read(a[i]);
}
template<class T, size_t N, class Read>
void load(const Json& input, List<T,N>& dst, Read read) {
    for (const auto& item : input.items()) dst.push_back(read(item));
}

Id readCard(const Json& x, Kind kind, bool nullable = false, Kind other = Kind::None) {
    if (nullable && x.null()) return 0;
    const Id id = findId(x.text());
    require(id && (db[id].kind == kind || db[id].kind == other), "Unexpected card type");
    return id;
}
int readColor(const Json& x) {
    for (int i = 0; i < 3; ++i) if (x.text() == colorName(i)) return i;
    throw std::invalid_argument("Invalid color");
}
int readRef(const Json& x) {
    for (int i = 0; i < 9; ++i) if (x.text() == refName(i)) return i;
    throw std::invalid_argument("Invalid side reference");
}
Phase readPhase(const Json& x) {
    for (int i = 0; i <= int(Phase::Credit); ++i)
        if (x.text() == phaseName(Phase(i))) return Phase(i);
    throw std::invalid_argument("Invalid phase");
}
Player readPlayer(const Json& x) {
    Player p;
    for (int i = 0; i < 7; ++i) p[i] = x.at(resourceName(i)).integer(0, 255);
    for (int i = 0; i < 3; ++i) p.tokens[i] = x.at("tokens").at(colorName(i)).integer(0, 12);
    load(x.at("lamps"), p.lamps, [](const Json& v){return readCard(v,Kind::Lantern,false,Kind::Start);});
    auto deck = [](const Json& v){return readCard(v,Kind::Deck);};
    load(x.at("cards"), p.cards, deck);
    load(x.at("up"), p.up, deck);
    load(x.at("goods"), p.goods, [](const Json& v){return readCard(v,Kind::Common,false,Kind::Luxury);});
    load(x.at("garden"), p.garden, [](const Json& v){return v.integer(0,5);});
    load(x.at("training"), p.training, [](const Json& v){return v.integer(0,1);});
    if (!x.at("path").null()) p.path = x.at("path").integer(0,1);
    p.step = x.at("step").integer(0,7);
    return p;
}

void readQueue(const Json& x, State& s) {
    const auto& items = x.items();
    for (const Json& item : items) {
        Frame t;
        t.kind = readPhase(item.at("kind"));
        require(t.kind > Phase::Done, "Invalid pending action");
        if (auto origin = item.find("origin")) {
            t.origin = readRef(*origin);
            require(s.spot >= 0, "Missing spot for pending action");
        }
        if (auto less = item.find("less")) t.less = less->as<bool>();
        if (t.kind == Phase::Up) t.n = item.at("n").integer(1,2);
        if (t.kind == Phase::Scroll) t.id = readCard(item.at("id"),Kind::Deck);
        if (t.kind == Phase::Lit) t.c = readColor(item.at("c"));
        if (t.kind == Phase::Credit) {
            const auto& fixed = item.at("fixed");
            for (int i = 0; i < 7; ++i)
                if (auto v = fixed.find(resourceName(i))) t.fixed[i] = v->integer(0,255);
        }
        if (t.kind == Phase::Pay) require(s.queue.empty(), "Invalid payment stack");
        s.queue.push_back(t);
    }

    // Rebuild the pending move from the preceding legal choices. Never execute
    // client-supplied costs, field indices or payment metadata directly.
    if (phase(s) == Phase::Pay) {
        auto pending = s.queue.pop_front();
        const auto& id = items[0].at("move").at("id").text();
        const auto options = choices(s);
        for (const auto& m : options) {
            if (m.ways > 1 && moveId(m) == id) {
                pending.move.op = m.op;
                pending.move.a = m.a;
                pending.move.b = m.b;
                pending.move.cost = m.cost;
                pending.move.ways = 0;
                s.queue.push_front(pending);
                return;
            }
        }
        throw std::invalid_argument("Unknown payment action");
    }
}

State readState(const Json& x) {
    State s;
    s.p = x.at("p").integer(0,1);
    s.first = x.at("first").integer(0,1);
    s.turn = x.at("turn").integer(0,24);
    s.phase = readPhase(x.at("phase"));
    require(s.phase <= Phase::Done && (s.turn == 24) == (s.phase == Phase::Done), "Bad turn or phase");
    s.swapped = x.at("swapped").as<bool>();
    s.spot = x.at("spot").integer(-1,5);
    load(x.at("ps"),s.ps,readPlayer);
    load(x.at("left"),s.left,readRef);
    load(x.at("starts"),s.starts,[](const Json& v){return readCard(v,Kind::Start);});
    load(x.at("actions"),s.actions,[](const Json& v){return readCard(v,Kind::Activation);});
    load(x.at("bases"),s.bases,[](const Json& v){return readCard(v,Kind::Location);});
    load(x.at("spots"),s.spots,[](const Json& xs) {
        List<Id,3> heap;
        load(xs,heap,readColor);
        return heap;
    });
    load(x.at("decks"),s.decks,[](const Json& xs) {
        List<Id,12> pile;
        load(xs,pile,[](const Json& v){return readCard(v,Kind::Deck,true);});
        return pile;
    });
    auto lamp = [](const Json& v){return readCard(v,Kind::Lantern,true);};
    load(x.at("lamps"),s.lamps,lamp);
    load(x.at("supply"),s.supply,lamp);
    load(x.at("paths"),s.paths,[](const Json& xs) {
        std::array<Id,2> path{};
        load(xs,path,[](const Json& v){return readCard(v,Kind::Climb);});
        return path;
    });
    const auto& yards = x.at("yards").items();
    const auto& goods = x.at("goods").items();
    require(yards.size() == 2 && goods.size() == 2, "Missing yard or goods pile");
    for (int i = 0; i < 2; ++i) {
        s.yards[i] = readCard(yards[i], i ? Kind::Elite : Kind::Basic);
        load(goods[i],s.goods[i],[i](const Json& v){return readCard(v,i ? Kind::Luxury : Kind::Common,true);});
    }
    load(x.at("gardens"),s.gardens,[](const Json& v){return readCard(v,Kind::Garden);});
    readQueue(x.at("queue"),s);
    return s;
}

SearchOptions readOptions(const Json& request) {
    SearchOptions options;
    options.wideReview = request.flag("wideReview");
    options.widerReview = request.flag("widerReview");
    const Json* rounds = request.find("reviewRounds");
    if (!rounds || std::holds_alternative<string>(rounds->data)) {
        require(!rounds || rounds->text() == "timed", "Invalid reviewRounds");
        options.timed = true;
        options.timeMs = 1000;
    } else {
        // Allow for all simulated turns across all candidates in stats.turns.
        const int count = options.widerReview ? widerCount : (options.wideReview ? wideCount : 3);
        options.reviewRounds = rounds->integer(0, std::numeric_limits<int>::max() / (24 * count));
    }
    if (const auto* ms = request.find("timeMs")) {
        options.timeMs = ms->as<double>();
        require(options.timeMs > 0, "timeMs must be positive");
        require(options.timed || options.reviewRounds, "A deadline requires margin review");
    }
    options.detail = request.flag("detail");
    options.challenge = request.flag("challenge");
    options.historyHeuristic = request.flag("historyHeuristic");
    options.valueModel = request.flag("valueModel");
    options.leafModel = request.flag("leafModel");
    options.pairLeaf = request.flag("pairLeaf");
    options.policy = request.flag("policy");
    options.endgame = request.flag("endgame");
    options.reviewCache = request.flag("reviewCache");
    options.deeperTree = request.flag("deeperTree");
    options.openingMultiPV = request.flag("openingMultiPV");
    options.transpositions = request.flag("transpositions");
    options.adaptiveTree = request.flag("adaptiveTree");
    options.mlmc = request.flag("mlmc");
    if (const auto* ms = request.find("treeMs")) options.treeMs = ms->as<double>();
    return options;
}

using Clock = std::chrono::steady_clock;
Json runPlan(const State& state, const SearchOptions& options) {
    const auto start = Clock::now();
    const auto answer = plan(state, options);
    const double ms = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
    const auto& v = answer.stats;
    Json::Object stats{{"visits",v.visits},{"nodes",v.nodes},{"rootMoves",v.rootMoves},
                       {"maxDepth",v.maxDepth},{"maxOutcomes",v.maxOutcomes},
                       {"turns",v.turns},{"completed",v.completed},{"changed",v.changed}};
    if (options.treeMs || options.wideReview || options.widerReview || options.deeperTree) stats.emplace("treeMs",v.treeMs);
    if (options.wideReview || options.widerReview || options.deeperTree) {
        stats.emplace("reviewed",v.reviewed);
        stats.emplace("chosenRank",v.chosenRank);
    }
    if (options.valueModel) stats.emplace("valueCalls",v.valueCalls);
    if (options.leafModel) stats.emplace("leafCalls",v.leafCalls);
    if (options.pairLeaf) stats.emplace("pairLeafCalls",v.pairLeafCalls);
    if (options.policy) stats.emplace("policyCalls",v.policyCalls);
    if (options.endgame) stats.emplace("wideReplies",v.wideReplies);
    if (options.adaptiveTree) stats.emplace("stable",v.stable);
    if (options.mlmc) {
        stats.emplace("corrections",v.corrections);
        stats.emplace("strongCalls",v.strongCalls);
        stats.emplace("strongHits",v.strongHits);
        stats.emplace("correctionMs",v.correctionMs);
        stats.emplace("corrected",v.corrected);
        stats.emplace("fastVar",v.fastVar);
        stats.emplace("strongVar",v.strongVar);
        stats.emplace("deltaVar",v.deltaVar);
    }
    stats.emplace("ttProbes",v.ttProbes);
    stats.emplace("ttHits",v.ttHits);
    if (v.openingLines) {
        stats.emplace("openingLines",v.openingLines);
        stats.emplace("openingDepth",v.openingDepth);
        stats.emplace("openingRounds",v.openingRounds);
        stats.emplace("openingChanged",v.openingChanged);
        stats.emplace("openingOriginal",v.openingOriginal);
        stats.emplace("openingScores",values(answer.openingScores));
    }
    if (options.challenge) {
        stats.emplace("challenged",v.challenged);
        stats.emplace("challengeRounds",v.challengeRounds);
        stats.emplace("challengeRejected",v.challengeRejected);
        stats.emplace("challengeReplies",v.challengeReplies);
        stats.emplace("challengeMs",v.challengeMs);
    }
    if (options.historyHeuristic) {
        stats.emplace("historyUpdates",v.historyUpdates);
        stats.emplace("historyReorders",v.historyReorders);
        stats.emplace("historyPromotions",v.historyPromotions);
    }
    Json::Object out{{"ms", ms}, {"path", values(answer.path)}, {"stats", std::move(stats)}};
    if (options.detail) {
        out.emplace("candidates", array(answer.candidates, [](const Path& path){return values(path);}));
        out.emplace("batches", array(answer.batches, [](const auto& row){return values(row);}));
        if (options.challenge)
            out.emplace("challengeBatches", array(answer.challengeBatches, [](const auto& row){return values(row);}));
        if (options.mlmc)
            out.emplace("deltas", array(answer.deltas, [](const auto& row){return values(row);}));
    }
    return out;
}

// The game owns the real deck order. Each plan masks it again. As in the
// browser, discard the tail of a plan after a draw unless only "end" remains.
Json selfPlay(State state, SearchOptions options) {
    for (const auto& pile : state.decks) require(!pile.contains(0), "Missing deck order");
    for (const auto& pile : state.goods) require(!pile.contains(0), "Missing goods order");
    require(!state.supply.contains(0), "Missing lantern order");
    options.detail = false;
    Path moves;
    Json::Array calls;
    int replans = 0;
    while (state.phase != Phase::Done) {
        const auto start = Clock::now();
        const auto answer = plan(state, options);
        const double ms = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
        require(!answer.path.empty() && moves.size() < 4096, "Self-play failed to advance");
        calls.push_back(Json{{"turn",state.turn}, {"p",state.p}, {"offset",moves.size()},
                             {"completed",answer.stats.completed}, {"changed",answer.stats.changed}, {"ms",ms}});
        for (size_t i = 0; i < answer.path.size(); ++i) {
            const auto before = state;
            moves.push_back(answer.path[i]);
            state = play(before, moves.back());
            if (i+2 < answer.path.size() && revealed(before,state)) {
                ++replans;
                break;
            }
        }
    }
    return {{"moves",values(moves)}, {"calls",std::move(calls)}, {"replans",replans}, {"final",snapshot(state)}};
}

State initial(const Json& request) {
    if (const auto* state = request.find("state")) return readState(*state);
    const auto* seed = request.find("seed");
    const auto* first = request.find("first");
    return create(seed ? seed->integer<std::uint32_t>(0,UINT32_MAX) : 1,
                  first ? first->integer(0,1) : 1, request.flag("promo"));
}

// Evaluate teacher paths with the same feature extractor and masked board
// used at tree leaves. A candidate ends immediately before the End action.
Json pairFeatures(const State& state, const Json& request) {
    const auto& paths = request.at("candidates").items();
    require(!paths.empty() && paths.size() <= 3, "Expected 1 to 3 candidates");
    const State start = publicState(state);
    const int who = start.p;
    require(phase(start) != Phase::Start && phase(start) != Phase::Done, "Expected an active turn");
    return {{"samples",array(paths,[&](const Json& path) {
        const auto& steps = path.items();
        require(!steps.empty() && steps.size() <= 32 && steps.back().text() == "end", "Incomplete turn");
        auto z = start;
        for (size_t i = 0; i + 1 < steps.size(); ++i) {
            require(steps[i].text() != "end", "Candidate spans multiple turns");
            z = play(z,steps[i].text());
        }
        require(phase(z) == Phase::Finish, "Incomplete candidate");
        const PairInput input(z);
        return Json{{"x",Json::Array{values(input.sides[who]),values(input.sides[1-who])}},
                    {"margin",who ? -input.margin : input.margin},
                    {"prediction",input.predict(who)},{"previous",ValueInput(z).predict(who)}};
    })}};
}

Json runZero(const State& s, const Json& request) {
    ZeroOptions options;
    if (const auto* n=request.find("simulations")) options.simulations=n->integer(1,8192);
    if (const auto* ms=request.find("timeMs")) {
        options.timeMs=ms->as<double>();
        require(options.timeMs>0 && !request.find("simulations"),"Specify one Zero budget");
    }
    if (const auto* seed=request.find("seed")) options.seed=seed->integer<std::uint32_t>(0,UINT32_MAX);
    options.noise=request.flag("noise");
    const auto start=Clock::now();
    const auto a=zeroPlan(s,options);
    const auto& t=a.stats;
    Json::Object stats{{"nodes",t.nodes},{"visits",t.visits},{"policyCalls",t.policyCalls},
        {"valueCalls",t.valueCalls},{"maxDepth",t.maxDepth},{"rootMoves",t.rootMoves},
        {"terminals",t.turns},{"maxOutcomes",t.maxOutcomes},{"completed",0}};
    Json::Object out{{"path",values(a.path)},{"stats",std::move(stats)},{"learned",a.learned},
        {"ms",std::chrono::duration<double,std::milli>(Clock::now()-start).count()}};
    if (request.flag("detail")) {
        out.emplace("visits",values(a.visits));
        out.emplace("priors",values(a.priors));
        out.emplace("q",values(a.q));
        out.emplace("candidates",array(a.candidates,[](const Path& p){return values(p);}));
        out.emplace("v",values(a.state));
        out.emplace("x",array(a.features,[](const auto& x){return values(x);}));
        out.emplace("prediction",a.prediction);
    }
    return out;
}

Json checkZero(const Json& request) {
    auto read=[](const Json& raw,auto& dst) {
        auto& xs=raw.items();
        require(xs.size()==dst.size(),"Wrong Zero feature dimensions");
        for (size_t i=0; i<xs.size(); ++i) dst[i]=xs[i].integer(-32768,32767);
    };
    ZeroState v;
    ZeroAction x;
    read(request.at("v"),v);
    read(request.at("x"),x);
    auto y=zeroPredict(v,x);
    return {{"logit",y[0]},{"value",y[1]}};
}

string dispatch(const Json& request) {
    const string& op = request.at("op").text();
    require(op == "create" || op == "replay" || op == "choices" || op == "score" ||
            op == "play" || op == "trace" || op == "plan" || op == "selfplay" ||
            op == "valueSamples" || op == "pairFeatures" || op == "policySamples" || op == "zeroPlan" || op == "zeroPredict", "Unknown operation");
    State state = initial(request);
    string out;
    const bool trace = op == "trace";
    Json::Array samples;
    if (trace) {
        out = "{\"trace\":[";
        write(out, snapshot(state));
    }
    if (const auto* moves = request.find("moves")) {
        require(moves->items().size() <= 4096, "Too many moves");
        for (const auto& id : moves->items()) {
            if (op == "valueSamples" && id.text() == "end" && state.turn < 23) {
                const ValueInput x(state);
                samples.emplace_back(Json{{"x",Json::Array{values(x.sides[0]),values(x.sides[1])}},
                    {"turn",state.turn},{"margin",x.margin},{"prediction",x.predict(0)},
                    {"heuristic",value(state,0)-value(state,1)}});
            }
            state = play(state, id.text());
            if (trace) {
                out += ',';
                write(out, snapshot(state));
            }
        }
    }
    if (trace) out += "]}";
    else if (op == "zeroPlan") write(out,runZero(state,request));
    else if (op == "zeroPredict") write(out,checkZero(request));
    else if (op == "policySamples") {
        Path path;
        for (const auto& step : request.at("path").items()) path.push_back(step.text());
        write(out, Json{{"samples",array(policySamples(state,path),[](const PolicySample& group) {
            PolicyInput::Anchor anchor;
            return Json{{"target",group.target},{"choices",array(group.choices,[&](const auto& choice) {
                return Json{{"id",choice.id},{"x",values(choice.input.x)},{"logit",choice.input.logit(&anchor)}};
            })}};
        })}});
    }
    else if (op == "pairFeatures") write(out, pairFeatures(state, request));
    else if (op == "valueSamples") {
        require(phase(state) == Phase::Done && samples.size() == 23, "Expected a complete game");
        write(out, Json{{"samples",std::move(samples)},
            {"points",Json::Array{score(state.ps[0]).total,score(state.ps[1]).total}}});
    }
    else if (op == "plan") write(out, runPlan(state, readOptions(request)));
    else if (op == "selfplay") write(out, selfPlay(state, readOptions(request)));
    else {
        if (op == "play") state = play(state, request.at("id").text());
        write(out, snapshot(state));
    }
    return out;
}

} // namespace

std::string handle(std::string_view input) {
    try {
        require(input.size() <= 8 * 1024 * 1024, "Request too large");
        Parser parser{input};
        const auto request = parser.parse();
        parser.spaces();
        require(parser.pos == input.size(), "Trailing JSON data");
        return dispatch(request);
    } catch (const std::exception& e) {
        string out;
        write(out, Json{{"error", e.what()}});
        return out;
    }
}

} // namespace himeji

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::string line;
    while (std::getline(std::cin, line))
        std::cout << himeji::handle(line) << '\n' << std::flush;
}
