#pragma once
#include "game.hpp"

namespace himeji {

// Both networks share a symmetric residual head. Folded input normalization
// is included in the exported rows.
template<std::size_t n, std::size_t h>
double inferMargin(const std::array<int,n> (&sides)[2], int margin, int who,
                   const double (&weights)[h][2*n+2]) {
    double extra = 0;
    for (const auto& row : weights) {
        double a = row[2*n], b = a;
        for (std::size_t j = 0; j < n; ++j) {
            a += row[j] * sides[0][j] + row[n+j] * sides[1][j];
            b += row[j] * sides[1][j] + row[n+j] * sides[0][j];
        }
        extra += row[2*n+1] * (std::max(0.,a) - std::max(0.,b));
    }
    return who == 0 ? margin + extra : -(margin + extra);
}

// At the end of a turn, before End. Read only the two public player boards.
// Training and native review must use the same feature order and perspective.
struct ValueInput {
    using Side = std::array<int, 24>;
    Side sides[2];
    int margin;

    explicit ValueInput(const State& s) : margin(0) {
        for (int seat = 0; seat < 2; ++seat) {
            const auto& p = s.ps[seat];
            const auto v = score(p);
            margin += seat ? -v.total : v.total;
            // The midpoint reversal occurs after an even number of turns,
            // so the opponent has the extra action whenever an odd number remain.
            const int left = (23 - s.turn + (seat != s.p)) / 2;
            Icons pending{};
            for (Id id : unflipped(p)) {
                const auto& u = db[id].upgraded;
                pending.flag += u.flag;
                pending.katana += u.katana;
                pending.kabuto += u.kabuto;
                pending.blue += u.blue;
                pending.white += u.white;
                pending.endPoints += u.endPoints;
            }
            sides[seat] = {left, p.food, p.iron, p.pearl, p.coin, p.seal, p.swap, p.step,
                v.flag, v.katana, v.kabuto, v.blue, v.white, v.basic, v.elite,
                v.parts[5], v.parts[6], p.lamps.size(), pending.flag, pending.katana,
                pending.kabuto, pending.blue, pending.white, pending.endPoints};
        }
    }

    // Tied weights ensure exchanging the seats negates the prediction.
    double predict(int who) const {
        constexpr int n = std::tuple_size<Side>::value;
        // One row per ReLU unit: own and opposing features, bias, output weight.
        static constexpr double weights[][2*n+2] = {
#include "value_weights.inc"
        };
        return inferMargin(sides, margin, who, weights);
    }
};

} // namespace himeji
