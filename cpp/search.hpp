#pragma once
#include "game.hpp"
#include <string>
#include <vector>

namespace himeji {

// The default tree uses 13/40 visits. A timed review includes the root
// search in the same soft deadline. Width and depth experiments are opt-in.
constexpr int wideCount = 6;
constexpr int widerCount = 12;
struct SearchOptions {
    int reviewRounds = 0;
    double timeMs = 0;
    bool timed = false;
    bool detail = false;
    // Optional sub-budget within timeMs, measured from the start of plan().
    double treeMs = 0;
    bool transpositions = false;
    bool adaptiveTree = false;
    bool mlmc = false;
    bool openingMultiPV = false;
    bool challenge = false, historyHeuristic = false;
    bool valueModel = false;
    bool leafModel = false;
    bool pairLeaf = false;
    bool policy = false;
    bool endgame = false;
    bool wideReview = false, widerReview = false, deeperTree = false;
    bool reviewCache = false; // policy review only, after sampling reveals
};

using Path = std::vector<std::string>;

struct SearchStats {
    int visits = 0, nodes = 0, rootMoves = 0, maxDepth = 0, maxOutcomes = 0;
    int completed = 0, turns = 0;
    bool changed = false;
    double treeMs = 0;
    int ttProbes = 0, ttHits = 0;
    bool stable = false;
    int corrections = 0, strongCalls = 0, strongHits = 0;
    double correctionMs = 0;
    bool corrected = false;
    double fastVar = 0, strongVar = 0, deltaVar = 0;
    int openingLines = 0, openingDepth = 0, openingRounds = 0;
    std::string openingOriginal;
    bool openingChanged = false;
    bool challenged = false, challengeRejected = false;
    int challengeRounds = 0, challengeReplies = 0;
    double challengeMs = 0;
    int historyUpdates = 0, historyReorders = 0, historyPromotions = 0;
    int valueCalls = 0;
    int leafCalls = 0;
    int pairLeafCalls = 0;
    int policyCalls = 0;
    int wideReplies = 0;
    int reviewed = 0, chosenRank = 0;
};

struct SearchResult {
    Path path;
    SearchStats stats;
    std::vector<Path> candidates;
    std::vector<std::vector<double>> batches;
    std::vector<std::vector<double>> deltas;
    std::vector<double> openingScores;
    std::vector<std::vector<double>> challengeBatches;
};

double value(const State& s, int who);
SearchResult plan(const State& state, const SearchOptions& options = {0, 1000, true});

} // namespace himeji
