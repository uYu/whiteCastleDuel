// One policy/value checkpoint per native process. The supervisor starts fresh
// workers after promotion. A missing *configured* file is always an error.
template<int N> struct ZeroNet {
    float w[N][64], b[64], w2[64][32], b2[32], w3[32], b3;
    void load(std::istream& file) {
        auto read = [&](auto& a) {
            if (!file.read(reinterpret_cast<char*>(&a),sizeof(a)))
                throw std::runtime_error("Incomplete Zero weights");
        };
        read(w); read(b); read(w2); read(b2); read(w3); read(b3);
    }
    double operator()(const std::array<int,N>& x) const {
        double h[64], y[32];
        std::copy_n(b,64,h);
        std::copy_n(b2,32,y);
        for (int i=0; i<N; ++i) if (x[i])
            for (int j=0; j<64; ++j) h[j] += double(w[i][j])*x[i];
        for (int j=0; j<64; ++j) if (h[j]>0)
            for (int k=0; k<32; ++k) y[k] += h[j]*w2[j][k];
        double total = b3;
        for (int k=0; k<32; ++k) total += std::max(0.,y[k])*w3[k];
        if (!std::isfinite(total)) throw std::runtime_error("Invalid Zero output");
        return total;
    }
};

struct ZeroWeights {
    bool learned = false;
    ZeroNet<208> policy;
    ZeroNet<104> outcome;
    ZeroWeights() {
        const auto path = std::getenv("HIMEJI_ZERO_WEIGHTS");
        if (!path || !*path) return;
        std::ifstream file(path,std::ios::binary);
        policy.load(file);
        outcome.load(file);
        if (file.peek()!=std::char_traits<char>::eof()) throw std::runtime_error("Oversized Zero weights");
        learned = true;
    }
};

const ZeroWeights& zeroWeights() {
    static const ZeroWeights weights;
    return weights;
}

// Features use public player boards. Both the current state and the proposed
// change are encoded in the acting player's frame, even on consecutive turns.
ZeroState zeroState(const State& s, int who) {
    const PairInput base(s);
    ZeroState v{};
    auto it = v.begin();
    for (int p : {who,1-who}) it = std::copy(base.sides[p].begin(),base.sides[p].end(),it);
    const int margin = who ? -base.margin : base.margin;
    const std::array<int,8> extra{margin, s.turn, int(phase(s)), s.left.size(), s.queue.size(),
                                  s.ps[who].points,s.ps[1-who].points,s.spot+1};
    std::copy(extra.begin(),extra.end(),it);
    return v;
}
ZeroAction zeroAction(const ZeroState& before, const State& after, int who) {
    const auto v = zeroState(after,who);
    ZeroAction x;
    for (int j=0; j<104; ++j) {
        x[j]=before[j];
        x[104+j]=v[j]-before[j];
    }
    return x;
}

// The visible planning boundary is a turn end or the first new public card.
// Stop before selecting a move that could depend on a future reveal.
bool pendingReveal(const State& before, const State& after) {
    if (before.supply.size()!=after.supply.size()) return true;
    for (int i=0;i<3;++i)
        if (!after.decks[i].empty() && before.decks[i].size()!=after.decks[i].size()) return true;
    for (int i=0;i<2;++i)
        if (!after.goods[i].empty() && before.goods[i].size()!=after.goods[i].size()) return true;
    return false;
}
struct ZeroNode;
struct ZeroEdge {
    State next;
    double prior, sum = 0;
    int visits = 0;
    bool chance;
    std::vector<std::unique_ptr<ZeroNode>> children;
    ZeroEdge(State s, double p, bool draw) : next(std::move(s)), prior(p), chance(draw) {}
};
struct ZeroNode {
    int who, n = 0;
    double prediction;
    std::vector<ZeroEdge> edges;
    explicit ZeroNode(int side): who(side) {}
};

struct ZeroSearch {
    const ZeroWeights& net;
    const ZeroOptions& options;
    ZeroResult& out;
    std::mt19937 rng;
    ZeroSearch(const ZeroOptions& o,ZeroResult& r) : net(zeroWeights()),options(o),out(r),rng(o.seed) {}
    double random() {return std::generate_canonical<double,32>(rng);}

    void expand(ZeroNode& node, const State& s, bool root) {
        auto& stats=out.stats;
        ++stats.nodes;
        const int who = node.who;
        const auto v = zeroState(s,who);
        node.prediction = net.learned ? std::tanh(net.outcome(v)) :
            std::tanh(PairInput(s).predict(who)/12.);
        ++stats.valueCalls;
        if (root) {
            out.state=v;
            out.prediction=node.prediction;
        }
        const bool opening = phase(s)==Phase::Start;
        Turns plans;
        if (opening) {
            for (const auto& m:choices(s,false,false)) {
                Turn t{branch(s,m),{}};
                t.path.push_back({m.op,m.a,m.b});
                plans.push_back(t);
            }
        } else {
            // The beam provides legal proposals. Never use its numeric
            // evaluation as the visit target or add it to backed-up values.
            plans=turnPlans(s,root?expertWidth(s.turn):12,root?16:7,true,
                root && !net.learned && s.turn<terminalTurn ? &stats : nullptr);
        }
        std::unordered_set<std::string> prefixes;
        node.edges.reserve(plans.size());
        double maxLogit=-std::numeric_limits<double>::infinity();
        for (auto& plan:plans) {
            bool draw=pendingReveal(s,plan.s);
            bool end=!opening;
            if (draw) {
                State z=s;
                for (int i=0; i<plan.path.size(); ++i) {
                    const auto& m=plan.path[i];
                    z=play(z,moveId({m.op,m.a,m.b}));
                    if (!pendingReveal(s,z)) continue;
                    if (i+1 < plan.path.size()) {
                        while (plan.path.size()>i+1) plan.path.pop_back();
                        end=false;
                    }
                    plan.s=z;
                    break;
                }
                std::string key;
                addBytes(key,plan.path);
                if (!prefixes.insert(std::move(key)).second) continue;
            }
            const auto x=zeroAction(v,plan.s,who);
            // Generation zero only: warm-start from the established action
            // policy and an existing learned margin predictor.
            const double logit=net.learned ? net.policy(x) :
                (root ? .45*plan.logPrior : 0.) - (opening?0.:.22*node.edges.size());
            ++stats.policyCalls;
            maxLogit=std::max(maxLogit,logit);
            if (root) {
                out.features.push_back(x);
                auto path=ids(plan);
                if (!end) path.pop_back();
                out.candidates.push_back(std::move(path));
            }
            node.edges.emplace_back(end ? passTurn(plan.s) : plan.s,logit,draw);
        }
        if (node.edges.empty()) throw std::runtime_error("Zero search has no legal turn");
        double sum=0;
        for (auto& edge:node.edges) sum+=(edge.prior=std::exp(edge.prior-maxLogit));
        for (auto& edge:node.edges) {
            edge.prior/=sum;
            if (root) out.priors.push_back(edge.prior);
        }
        if (root && options.noise && node.edges.size()>1) {
            std::gamma_distribution<double> dirichlet(3./node.edges.size(),1.);
            std::vector<double> noise(node.edges.size());
            double total=0;
            for (auto& d:noise) total+=(d=dirichlet(rng));
            if (total>0) for (size_t j=0; j<noise.size(); ++j)
                node.edges[j].prior=.75*node.edges[j].prior+.25*noise[j]/total;
        }
    }

    // A traversal returns the value in the perspective of the player at
    // this node. Negate only when the actual player to act changes.
    double visit(ZeroNode& node, int depth) {
        out.stats.maxDepth=std::max(out.stats.maxDepth,depth);
        const double bonus=1.65*std::sqrt(1.+node.n);
        double max=-std::numeric_limits<double>::infinity();
        ZeroEdge* best=nullptr;
        for (auto& e:node.edges) {
            const double q=e.visits ? e.sum/e.visits : node.prediction-.08;
            const double u=q+bonus*e.prior/(1+e.visits);
            if (u>max) {max=u; best=&e;}
        }
        auto& e=*best;
        double value;
        if (phase(e.next)==Phase::Done) {
            int winner=result(e.next).winner;
            value=winner<0 ? 0 : (winner==node.who?1.:-1.);
            ++out.stats.turns;
        } else {
            const int count=int(e.children.size());
            const bool fresh = !count || (e.chance && std::int64_t(count)*count<=e.visits);
            if (fresh) {
                auto z=e.next;
                if (e.chance) sampleReveals(z,[&](){return random();});
                auto child=std::make_unique<ZeroNode>(z.p);
                expand(*child,z,false);
                value=child->prediction;
                e.children.push_back(std::move(child));
                out.stats.maxOutcomes=std::max(out.stats.maxOutcomes,count+1);
            } else {
                auto& child=*e.children[e.visits%count];
                value=visit(child,depth+1);
            }
            if (e.next.p!=node.who) value=-value;
        }
        ++node.n;
        ++e.visits;
        e.sum+=value;
        return value;
    }

    void search(const State& s, const Deadline& deadline) {
        out.learned=net.learned;
        if (phase(s)==Phase::Done) return;
        ZeroNode root(s.p);
        expand(root,s,true);
        out.stats.rootMoves=int(root.edges.size());
        if (root.edges.size()>1) {
            // Bound retained tree memory even on very cheap final positions.
            while ((!options.timeMs ? root.n<options.simulations : !deadline.expired())
                && out.stats.nodes<12000) {
                visit(root,1);
                if (options.timeMs && s.turn==lastTurn && out.stats.turns==root.n && root.n>=256) break;
            }
        }
        out.stats.visits=root.n;
        std::vector<double> weights;
        int pick=0;
        for (int i=0; i<int(root.edges.size()); ++i) {
            const auto& e=root.edges[i];
            out.visits.push_back(e.visits);
            out.q.push_back(e.visits?e.sum/e.visits:0.);
            const auto& current=root.edges[pick];
            if (e.visits>current.visits || (e.visits==current.visits && e.prior>current.prior)) pick=i;
            // Temperature decays during the game. The target always uses
            // the raw counts, independent of the action actually sampled.
            weights.push_back(std::pow(double(e.visits),s.turn<12 ? 1. : 3.));
        }
        if (options.noise && root.n>0)
            pick=std::discrete_distribution<int>(weights.begin(),weights.end())(rng);
        out.path=out.candidates[pick];
    }
};
