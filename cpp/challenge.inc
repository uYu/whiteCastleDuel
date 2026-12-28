// Compare only the incumbent and the proposed replacement. Quantiles are
// shared across all four continuations, but not with the screening stage.
int verifyChallenger(const State& s, const Node& root, int challenger, Rng rng,
                     const Deadline& deadline, const SearchOptions& options, SearchResult& out) {
    auto& stats = out.stats;
    const auto start = Clock::now();
    stats.challenged = true;
    std::array<double,4> sums{};
    auto round = [&]() {
        std::array<std::vector<double>,24> draws;
        std::array<double,4> batch{};
        int alternatives = 0;
        for (int i = 0; i < 2; ++i) {
            const auto& plan = root.edges[i ? challenger : 0].plan;
            auto advance = [&](const State& z) {
                auto next = passTurn(z);
                auto& shared = draws[next.turn];
                std::size_t at = 0;
                sampleReveals(next, [&]() {
                    if (at == shared.size()) shared.push_back(rng());
                    return shared[at++];
                });
                return next;
            };
            // At the midpoint the mover can act again before the opponent.
            auto next = advance(plan.s);
            while (next.p == s.p && next.turn < lastTurn) {
                if (deadline.expired()) return false;
                auto own = turnPlans(next, 12, 1);
                if (own.empty()) return false;
                next = advance(own[0].s);
            }
            if (deadline.expired()) return false;
            auto replies = turnPlans(next, 32, 2);
            if (replies.empty()) return false;
            if (replies.size() == 2) ++alternatives;
            for (int j = 0; j < int(replies.size()); ++j) {
                auto z = replies[j].s;
                while (z.turn < lastTurn) {
                    if (deadline.expired()) return false;
                    auto moves = turnPlans(advance(z), 12, 1);
                    if (moves.empty()) return false;
                    z = moves[0].s;
                }
                batch[2*i+j] = value(z,s.p) - value(z,1-s.p);
            }
            if (replies.size() == 1) batch[2*i+1] = batch[2*i];
        }
        for (int j = 0; j < 4; ++j) sums[j] += batch[j];
        stats.challengeReplies += alternatives;
        ++stats.challengeRounds;
        if (options.detail) out.challengeBatches.emplace_back(batch.begin(), batch.end());
        return true;
    };
    while (options.timed || stats.challengeRounds < options.reviewRounds)
        if (deadline.expired() || !round()) break;
    // Compare two reply policies after averaging, without selecting the
    // opponent's move based on the future of each individual rollout.
    stats.challengeRejected = stats.challengeRounds > 0 &&
        std::min(sums[2], sums[3]) <= std::min(sums[0], sums[1]);
    stats.challengeMs = std::chrono::duration<double,std::milli>(Clock::now()-start).count();
    stats.changed = !stats.challengeRejected;
    return stats.changed ? challenger : 0;
}
