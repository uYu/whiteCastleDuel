// Search-local ordering evidence. A full key check keeps unrelated actions
// separate even when two actions map to the same slot.
struct MoveHistory {
    struct Entry { std::uint32_t key = 0; double weight = 0; };
    std::array<Entry, 8192> table{};
    void clear() { table.fill(Entry{}); }

    static std::uint32_t key(int who, Step m) {
        return (std::uint32_t(who+1) << 24) | (std::uint32_t(m.op) << 16)
            | (std::uint32_t(m.a) << 8) | m.b;
    }
    Entry& slot(std::uint32_t k) { return table[(k * 2654435761u) >> 19]; }

    void order(Turns& plans, SearchStats& stats) {
        if (plans.size() < 2) return;
        const int who = plans.front().s.p;
        std::vector<std::pair<double,int>> ranks;
        ranks.reserve(plans.size());
        for (int i = 0; i < int(plans.size()); ++i) {
            const auto& path = plans[i].path;
            double sum = 0;
            for (Step m : path) {
                const auto k = key(who, m);
                const auto& e = slot(k);
                if (e.key == k) sum += e.weight;
            }
            // At most two rank units of credit or penalty. Keep the
            // generator's order for equal keys and its full candidate set.
            const double hint = sum / std::sqrt(double(std::max(1, path.size())));
            ranks.emplace_back(i - std::clamp(2 * hint, -2., 2.), i);
        }
        if (std::is_sorted(ranks.begin(), ranks.end())) return;
        std::sort(ranks.begin(), ranks.end());
        ++stats.historyReorders;
        stats.historyPromotions += ranks.front().second != 0;
        Turns ordered;
        ordered.reserve(plans.size());
        for (const auto& rank : ranks) ordered.push_back(std::move(plans[rank.second]));
        plans.swap(ordered);
    }

    // Apply credit only to actions that distinguish the winner from an
    // examined alternative. Count repeated actions once per comparison.
    void update(const Node& node, int count, int selected, bool tree, SearchStats& stats) {
        if (count < 2 || selected < 0 || selected >= count) return;
        std::unordered_set<std::uint32_t> good, bad;
        for (int i = 0; i < count; ++i) {
            const auto& edge = node.edges[i];
            if (tree && !edge.visits) continue;
            auto& keys = i == selected ? good : bad;
            for (Step m : edge.plan.path) keys.insert(key(node.who, m));
        }
        auto adjust = [&](std::uint32_t k, double bonus) {
            auto& e = slot(k);
            if (e.key != k) e = Entry{k, 0};
            const double old = e.weight;
            e.weight += bonus - std::abs(bonus) * old;
            stats.historyUpdates += old != e.weight;
        };
        const double step = tree ? .2 : .5;
        for (auto k : bad) if (!good.count(k)) adjust(k, -step);
        for (auto k : good) if (!bad.count(k)) adjust(k, step);
    }
    void learn(const Node& node, int count, int selected, SearchStats& stats) {
        update(node, count, selected, false, stats);
    }

    void learnTree(const Node& root, SearchStats& stats) {
        for (const auto& edge : root.edges) for (const auto& ptr : edge.outcomes) {
            const auto& node = *ptr;
            if (node.visits < 2) continue;
            learnTree(node, stats);
            int best = -1, tried = 0;
            double high = -std::numeric_limits<double>::infinity();
            double low = std::numeric_limits<double>::infinity();
            for (int i = 0; i < node.open; ++i) {
                const auto& child = node.edges[i];
                if (!child.visits) continue;
                ++tried;
                const double q = child.sum / child.visits;
                low = std::min(low, q);
                if (q > high) { high = q; best = i; }
            }
            if (tried >= 2 && high > low) update(node, node.open, best, true, stats);
        }
    }
};
