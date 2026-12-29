#pragma once
#include "search.hpp"

namespace himeji {

using ZeroState = std::array<int,104>;
using ZeroAction = std::array<int,208>;
struct ZeroOptions {
    int simulations = 128;
    double timeMs = 0;
    std::uint32_t seed = 1;
    bool noise = false;
};
struct ZeroResult {
    Path path;
    SearchStats stats;
    ZeroState state{};
    std::vector<ZeroAction> features;
    std::vector<Path> candidates;
    std::vector<int> visits;
    std::vector<double> priors, q;
    double prediction = 0;
    bool learned = false;
};
ZeroResult zeroPlan(const State& state, const ZeroOptions& options);
std::array<double,2> zeroPredict(const ZeroState& state, const ZeroAction& action);

} // namespace himeji
