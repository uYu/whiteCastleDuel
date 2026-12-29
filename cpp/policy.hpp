#pragma once

#include "game.hpp"

namespace himeji {

// Logit for a single legal action. Normalization is local to a single parent,
// never across boards. Training and root generation use identical features.
struct PolicyInput {
    static constexpr int ops = int(Op::Back)+1, phases = int(Phase::Credit)+1;
    static constexpr int dim = ops + 2*phases + 2*7 + 3 + 3*10 + 12 + 6;
    std::array<int,dim> x{};

    PolicyInput(const State& z, const Move& m, const State& child) {
        auto out = x.begin();
        out[int(m.op)] = 1;
        out += ops;
        out[int(phase(child))] = 1;
        out += phases;
        // Include the unresolved effects of both actions at the chosen spot.
        for (const auto& frame : child.queue) ++out[int(frame.kind)];
        for (Id ref : child.left) {
            if (ref < 6) {
                for (const auto& e : db[child.actions[ref]].action) ++out[int(e.kind)];
            } else ++out[int(Phase::Buy)];
        }
        out += phases;
        const auto& p = actor(z);
        const auto& q = actor(child);
        for (int k=0; k<7; ++k) *out++ = p[k];
        for (int k=0; k<7; ++k) *out++ = q[k] - p[k];
        for (int k=0; k<3; ++k) *out++ = q.tokens[k];
        auto profile = [](const Score& v) {
            return std::array<int,10>{v.flag,v.flagRate,v.katana,v.kabuto,v.basic,
                v.elite,v.blue,v.white,v.helmetRate,v.total};
        };
        const auto a = profile(score(p)), b = profile(score(q));
        for (int v : a) *out++ = v;
        for (int v : profile(score(z.ps[1-z.p]))) *out++ = v;
        for (int k=0; k<10; ++k) *out++ = b[k]-a[k];
        const std::array<int,12> context{z.turn,z.turn>=12,p.step,q.step-p.step,remaining(q),
            q.cards.size()-p.cards.size(),q.up.size()-p.up.size(),q.lamps.size()-p.lamps.size(),
            q.goods.size()-p.goods.size(),q.garden.size()-p.garden.size(),child.left.size(),child.queue.size()};
        out = std::copy(context.begin(),context.end(),out);
        // The visible upgrade icons of cards acquired by this action.
        if (q.cards.size()>p.cards.size()) {
            const auto& u = db[q.cards.back()].upgraded;
            const std::array<int,6> icons{u.flag,u.katana,u.kabuto,u.blue,u.white,u.endPoints};
            std::copy(icons.begin(),icons.end(),out);
        }
    }

    // Exported in blocks of 32 doubles. A 64-unit first layer has two
    // consecutive blocks per feature. The shallow format remains compatible.
    inline static constexpr double w[][32] = {
#include "policy_weights.inc"
    };
    static constexpr bool deep = std::size(w) != dim+2;
    static constexpr int blocks = deep ? 2 : 1;
    static constexpr int head = (dim+1)*blocks;
    static_assert(std::size(w)==head+(deep ? 66 : 1));
    using Hidden = std::array<double,32*blocks>;

    // The first sibling supplies a fixed reference for every other sibling.
    // Do not chain deltas across a path or across separate groups.
    struct Anchor {
        bool ready = false;
        std::array<int,dim> features;
        Hidden preActivation;
    };

    double logit(Anchor* anchor = nullptr) const {
        Hidden a;
        const bool reuse = deep && anchor && anchor->ready;
        if (reuse) a = anchor->preActivation;
        else for (int b=0; b<blocks; ++b)
            std::copy_n(w[dim*blocks+b],32,a.begin()+32*b);
        for (int i=0; i<dim; ++i) {
            const int delta = reuse ? x[i] - anchor->features[i] : x[i];
            if (!delta) continue;
            for (int b=0; b<blocks; ++b)
                for (int j=0; j<32; ++j) a[32*b+j] += w[i*blocks+b][j]*delta;
        }
        if (deep && anchor && !reuse) {
            anchor->preActivation = a;
            anchor->features = x;
            anchor->ready = true;
        }
        std::array<double,32> last;
        if constexpr (deep) {
            std::copy_n(w[head+64],32,last.begin());
            for (int k=0; k<64; ++k) if (a[k]>0)
                for (int j=0; j<32; ++j) last[j] += a[k]*w[head+k][j];
        } else std::copy_n(a.begin(),32,last.begin());
        double result = 0;
        for (int j=0; j<32; ++j) result += std::max(0.,last[j])*w[std::size(w)-1][j];
        return result;
    }

};

struct PolicySample {
    struct Choice { std::string id; PolicyInput input; };
    int target = -1;
    std::vector<Choice> choices;
};
std::vector<PolicySample> policySamples(const State&, const std::vector<std::string>& path);

} // namespace himeji
