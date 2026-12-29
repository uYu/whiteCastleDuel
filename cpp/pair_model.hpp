#pragma once
#include "value_model.hpp"

namespace himeji {

// Features of a completed candidate before passing the turn. All cards and
// player boards here are public. The network learns how to combine them.
struct PairInput {
    using Side = std::array<int, 48>;
    Side sides[2];
    int margin;

    explicit PairInput(const State& s) {
        const ValueInput base(s);
        margin = base.margin;
        const bool collect = s.turn >= 11;
        const auto a = score(s.ps[0]), b = score(s.ps[1]);
        const int basicLeft = db[s.yards[0]].capacity - a.basic - b.basic;
        const int eliteLeft = db[s.yards[1]].capacity - a.elite - b.elite;
        for (int seat = 0; seat < 2; ++seat) {
            const auto& p = s.ps[seat];
            const auto& v = seat ? b : a;
            const auto& opponent = seat ? a : b;
            // Points unlocked by one or two promotions, and by flipping each
            // unupgraded card against the player's current multipliers.
            auto promotion = [&](int steps) {
                auto promoted = p;
                promoted.step = std::min(7, p.step + steps);
                return score(promoted).parts[1] - v.parts[1];
            };
            int best = 0, second = 0, total = 0;
            for (Id id : unflipped(p)) {
                const auto& u = db[id].upgraded;
                int gain = u.flag*v.flagRate + u.katana*v.basic + u.kabuto*v.helmetRate
                    + u.blue*v.white + u.white*v.blue + u.blue*u.white + u.endPoints;
                total += gain;
                if (gain > best) std::swap(best, gain);
                second = std::max(second, gain);
            }
            // Count income available at playable spots, including the change
            // from placing tokens to collecting them at the halfway point.
            std::array<int,7> available{};
            int reachable = 0;
            for (int i = 0; i < 6; ++i) {
                const auto& pile = s.spots[i];
                const auto color = top(s,i);
                bool legal = collect && !pile.empty();
                if (!collect) for (int c = 0; c < 3; ++c)
                    legal |= p.tokens[c] && (pile.empty() ? c != color : !pile.contains(c));
                if (!legal) continue;
                ++reachable;
                const auto reward = income(p,color);
                for (int k = 0; k < 7; ++k) available[k] += reward[k];
            }
            const std::array<int,24> extra{
                v.flagRate, v.helmetRate, remaining(p), promotion(1), promotion(2),
                best, second, total, p.cards.size()-p.up.size(),
                basicLeft, eliteLeft, basicLeft*(v.katana+v.kabuto), 2*eliteLeft*v.kabuto,
                v.blue-opponent.blue, v.white-opponent.white, v.flag-opponent.flag,
                reachable, available[0], available[1], available[2], available[3],
                available[4], available[5], available[6]};
            auto out = std::copy(base.sides[seat].begin(), base.sides[seat].end(), sides[seat].begin());
            std::copy(extra.begin(),extra.end(),out);
        }
    }

    double predict(int who) const {
        static constexpr double weights[][2*std::tuple_size<Side>::value+2] = {
#include "pair_weights.inc"
        };
        return inferMargin(sides,margin,who,weights);
    }
};

} // namespace himeji
