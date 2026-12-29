#include "game.hpp"
#include <iterator>
#include <numeric>

namespace himeji {
namespace {
struct Column { int food, capacity; bool plant; Icons icons; };
struct Step { int pearl, move; };
}
#include "game_data.inc"
static_assert(std::size(columns)==6 && std::size(flagRates)==8 && std::size(lanternBase)==3);

std::string_view phaseName(Phase phase) {
  static constexpr std::string_view names[] = {
    "start", "move", "action", "finish", "done", "scroll", "pay", "discard", "any", "mixed", "well",
    "garden", "train", "court", "trade", "buy", "free", "light", "take", "combo", "up", "lit", "credit"
  };
  return names[static_cast<int>(phase)];
}
std::string_view colorName(int c) {
  static constexpr std::string_view names[] = {"coral", "black", "ivory"};
  return names[c];
}
std::string_view resourceName(int k) {
  static constexpr std::string_view names[] = {"food", "iron", "pearl", "coin", "seal", "swap", "points", "any", "mixed"};
  return names[k];
}
std::string refName(int ref) {
  return (ref < 6 ? "a" : "d") + std::to_string(ref < 6 ? ref : ref-6);
}
Id findId(std::string_view id) {
  for (int i=1; i<dbSize; ++i) if (db[i].id == id) return static_cast<Id>(i);
  throw std::invalid_argument("Unknown card or tile: " + std::string(id));
}
std::string moveId(const Move& m) {
  static constexpr std::string_view names[] = {
    "start", "swap", "put", "collect", "act", "well", "exchange", "discard", "gain", "use", "plant",
    "train", "climb", "buy", "goods", "light", "take", "up", "skip", "end", "pay", "back"
  };
  std::string s(names[static_cast<int>(m.op)]);
  switch (m.op) {
    case Op::Start: case Op::Up: return s + ":" + std::string(db[m.a].id);
    case Op::Swap: case Op::Train: case Op::Climb:
      return s + ":" + std::to_string(m.a) + ":" + std::to_string(m.b);
    case Op::Put: return s + ":" + std::to_string(m.a) + ":" + std::string(colorName(m.b));
    case Op::Act: case Op::Well: return s + ":" + refName(m.a);
    case Op::Exchange: case Op::Discard: case Op::Gain: return s + ":" + std::string(resourceName(m.a));
    case Op::Light: return s + ":" + std::string(colorName(m.a));
    case Op::Use: case Op::Skip: case Op::End: case Op::Back: return s;
    default: return s + ":" + std::to_string(m.a);
  }
}
Id& Player::operator[](int k) {
  switch (k) {
    case 0: return food;
    case 1: return iron;
    case 2: return pearl;
    case 3: return coin;
    case 4: return seal;
    case 5: return swap;
    case 6: return points;
    default: throw std::out_of_range("Invalid player resource");
  }
}
Id& Amount::operator[](int k) {
  switch (k) {
    case 0: return food;
    case 1: return iron;
    case 2: return pearl;
    case 3: return coin;
    case 4: return seal;
    case 5: return swap;
    case 6: return points;
    case 7: return any;
    case 8: return mixed;
    default: throw std::out_of_range("Invalid bill field");
  }
}

namespace {
template<class T>
void credit(T& target, const Amount& a) {
  auto add=[](Id& n, Id v) {
    if (n+v>UINT8_MAX) throw std::overflow_error("Resource counter overflow");
    n+=v;
  };
  add(target.food,a.food);
  add(target.iron,a.iron);
  add(target.pearl,a.pearl);
  add(target.coin,a.coin);
  add(target.seal,a.seal);
  add(target.swap,a.swap);
  add(target.points,a.points);
}
void addIcons(Icons& v, const Icons& i) {
  v.flag += i.flag;
  v.katana += i.katana;
  v.kabuto += i.kabuto;
  v.blue += i.blue;
  v.white += i.white;
  v.endPoints += i.endPoints;
}
}

Amount income(const Player& p, int c) {
  Amount a = lanternBase[c];
  for (auto id : p.lamps) if (db[id].color == c) credit(a,db[id].income);
  return a;
}
Score score(const Player& p) {
  Score v;
  for (auto id : p.up) addIcons(v, db[id].upgraded);
  for (auto col : p.garden) addIcons(v, columns[col].icons);
  for (auto id : p.goods) addIcons(v, db[id].icons);
  v.basic = static_cast<int>(std::count(p.training.begin(), p.training.end(), 0));
  v.elite = p.training.size() - v.basic;
  v.flagRate = flagRates[p.step];
  v.helmetRate = v.basic + 2*v.elite;
  v.parts = {p.points, v.flag*v.flagRate, v.katana*v.basic, v.kabuto*v.helmetRate,
             v.blue*v.white, (p.coin+p.seal)/5,
             resourceScore(p.food)+resourceScore(p.iron)+resourceScore(p.pearl), v.endPoints};
  v.total = std::accumulate(v.parts.begin(), v.parts.end(), 0);
  return v;
}
Result result(const State& s) {
  const auto& a=s.ps[0];
  const auto& b=s.ps[1];
  const int diffs[] = {score(a).total-score(b).total, remaining(b)-remaining(a), a.step-b.step};
  static constexpr std::string_view by[] = {"家族总分", "已放家徽数", "晋升高度"};
  for (int i=0; i<3; ++i) if (diffs[i]) return {int(diffs[i]<0), by[i]};
  return {-1,"共享胜利"};
}
List<Id,36> unflipped(const Player& p) {
  List<Id,36> ids;
  for (auto id : p.cards) if (!p.up.contains(id)) ids.push_back(id);
  return ids;
}

// Object.values(db) order and LCG arithmetic match web/engine.js exactly.
State create(std::uint32_t seed, int first, bool promo) {
  if (first != 0 && first != 1) throw std::invalid_argument("First seat must be 0 or 1");
  auto shuffle = [&](Kind kind, std::size_t minimum=0) {
    std::vector<Id> a;
    for (int i=1; i<dbSize; ++i)
      if (db[i].kind == kind && (promo || !db[i].promo)) a.push_back(static_cast<Id>(i));
    if (a.size()<minimum) throw std::logic_error("Insufficient setup items");
    for (std::size_t i=a.size(); i>1; --i) {
      seed = seed*1664525u + 1013904223u;
      const auto j = (std::uint64_t(seed)*i) >> 32;
      std::swap(a[i-1], a[j]);
    }
    return a;
  };
  const auto cards = shuffle(Kind::Deck,36);
  const auto lantern = shuffle(Kind::Lantern,3);
  const auto paths = shuffle(Kind::Climb,4);
  State s;
  s.p=1-first;
  s.first=first;
  const auto starts = shuffle(Kind::Start,3);
  for (int i=0; i<3; ++i) s.starts.push_back(starts[i]);
  std::copy_n(shuffle(Kind::Activation,6).begin(), 6, s.actions.begin());
  std::copy_n(shuffle(Kind::Location,6).begin(), 6, s.bases.begin());
  for (int i=0; i<36; ++i) s.decks[i/12].push_back(cards[i]);
  std::copy_n(lantern.begin(), 3, s.lamps.begin());
  for (std::size_t i=3; i<lantern.size(); ++i) s.supply.push_back(lantern[i]);
  for (int i=0; i<4; ++i) s.paths[i/2][i%2]=paths[i];
  s.yards[0]=shuffle(Kind::Basic,1)[0];
  s.yards[1]=shuffle(Kind::Elite,1)[0];
  std::copy_n(shuffle(Kind::Garden,6).begin(), 6, s.gardens.begin());
  for (auto id : shuffle(Kind::Common)) s.goods[0].push_back(id);
  for (auto id : shuffle(Kind::Luxury)) s.goods[1].push_back(id);
  return s;
}
State publicState(const State& s) {
  State z=s;
  auto hide=[](auto& piles) {
    for (auto& pile : piles)
      for (int i=1; i<pile.size(); ++i) pile[i]=0;
  };
  hide(z.decks);
  hide(z.goods);
  std::fill(z.supply.begin(), z.supply.end(), 0);
  return z;
}
bool revealed(const State& before, const State& after) {
  for (int i=0; i<3; ++i) {
    if (after.lamps[i] && after.lamps[i]!=before.lamps[i]) return true;
    if (after.decks[i].front() && after.decks[i].front()!=before.decks[i].front()) return true;
  }
  for (int i=0; i<2; ++i)
    if (after.goods[i].front() && after.goods[i].front()!=before.goods[i].front()) return true;
  return false;
}

namespace {
bool coversFixed(const Player& p, const Cost& c) {
  return p.food>=c.food && p.iron>=c.iron && p.pearl>=c.pearl && p.coin>=c.coin &&
         p.seal>=c.seal && p.swap>=c.swap && p.points>=c.points;
}

// Only pay menus need a vector of splits. While generating moves, retain
// the first bill and the number of ways, so the hot path avoids allocation.
// JS builds trade costs with "any" first and "mixed" second. For each key
// the amount of the first resource increases from zero.
template<class Emit>
void forPayments(const Player& p, const Cost& c, Emit emit) {
  if (!coversFixed(p,c)) return;
  if (!c.any && !c.mixed) { emit(c); return; }
  const int minCoin=std::max(0,c.mixed-p.seal), maxCoin=std::min(c.mixed,p.coin);
  if (minCoin>maxCoin) return;
  Cost bill=c;
  bill.any=bill.mixed=0;
  for (int f=std::max(0,c.any-p.iron-p.pearl); f<=std::min(c.any,p.food); ++f) {
    bill.food=c.food+f;
    const int left=c.any-f;
    for (int i=std::max(0,left-p.pearl); i<=std::min(left,int(p.iron)); ++i) {
      bill.iron=c.iron+i;
      bill.pearl=c.pearl+left-i;
      for (int coins=minCoin; coins<=maxCoin; ++coins) {
        bill.coin=c.coin+coins;
        bill.seal=c.seal+c.mixed-coins;
        emit(bill);
      }
    }
  }
}

// At most five goods are required by today's cards. Counts saturate by
// stock at five, so this table needs only 6^4 bytes, independent of money.
struct AnyCounts {
  static constexpr int maxAny=5;
  Id ways[maxAny+1][maxAny+1][maxAny+1][maxAny+1]{};
  constexpr AnyCounts() {
    for (int f=0; f<=maxAny; ++f) for (int i=0; i<=maxAny; ++i) for (int p=0; p<=maxAny; ++p)
      for (int a=0; a<=f; ++a) for (int b=0; b<=i; ++b) for (int c=0; c<=p && a+b+c<=maxAny; ++c)
        ++ways[a+b+c][f][i][p];
  }
  int count(const Player& p, int n) const {
    return ways[n][std::min<int>(p.food,maxAny)][std::min<int>(p.iron,maxAny)][std::min<int>(p.pearl,maxAny)];
  }
};
constexpr AnyCounts anyCounts;

// The first split minimizes food, then iron, then coins. The two groups
// are independent, so multiply their counts without enumerating the bills.
void priceMove(const Player& p, Move& m) {
  const auto& c=m.cost;
  if (c.any>AnyCounts::maxAny || c.mixed>3) {
    forPayments(p,c,[&](const Cost& bill){if (!m.ways++) m.bill=bill;});
    return;
  }
  if (!coversFixed(p,c)) return;
  if (!c.any && !c.mixed) { m.bill=c; m.ways=1; return; }
  const int coins=std::max(0,c.mixed-p.seal), last=std::min(c.mixed,p.coin);
  if (coins>last) return;
  const int count=c.any ? anyCounts.count(p,c.any) : 1;
  if (!count) return;
  m.ways=count*(last-coins+1);
  m.bill=c;
  m.bill.any=m.bill.mixed=0;
  const int pearl=std::min(c.any,p.pearl);
  const int iron=std::min<int>(c.any-pearl,p.iron);
  m.bill.food+=c.any-pearl-iron;
  m.bill.iron+=iron;
  m.bill.pearl+=pearl;
  m.bill.coin+=coins;
  m.bill.seal+=c.mixed-coins;
}

Cost single(int key, int amount) {
  Cost c{};
  c[key]=amount;
  return c;
}
template<std::size_t N>
int count(const List<Id,N>& entries, int value) {
  return static_cast<int>(std::count(entries.begin(),entries.end(),value));
}
}

std::vector<Cost> payments(const Player& p, const Cost& cost) {
  std::vector<Cost> out;
  forPayments(p,cost,[&](const Cost& bill){out.push_back(bill);});
  return out;
}

std::vector<Move> choices(const State& s, bool exchanges, bool swaps, std::vector<Move>* blocked) {
  std::vector<Move> out;
  choicesInto(out,s,exchanges,swaps,blocked);
  return out;
}

void choicesInto(std::vector<Move>& out, const State& s, bool exchanges, bool swaps, std::vector<Move>* blocked) {
  out.clear();
  const Phase kind=phase(s);
  if (kind==Phase::Done) return;
  const Player& p=actor(s);
  const Frame& t=menu(s);
  const int discount=(t.less==1);
  out.reserve(kind==Phase::Move ? 32 : 8);
  auto add=[&](Op op, int a=0, int b=0) {
    out.push_back({op,static_cast<Id>(a),static_cast<Id>(b)});
  };
  auto addPaid=[&](Op op, int a, int b, Cost cost) {
    Move m{op,static_cast<Id>(a),static_cast<Id>(b),cost,{},0};
    priceMove(p,m);
    if (m.ways) out.push_back(m);
    else if (blocked) blocked->push_back(m);
  };
  auto addFixed=[&](Op op, int a, int b, Cost cost, bool canPay) {
    if (canPay) out.push_back({op,static_cast<Id>(a),static_cast<Id>(b),cost,cost});
    else if (blocked) blocked->push_back({op,static_cast<Id>(a),static_cast<Id>(b),cost,{},0});
  };
  if (exchanges && p.seal>=2 && kind!=Phase::Start && kind!=Phase::Discard && kind!=Phase::Pay)
    for (int i=0; i<3; ++i) if (p[i]<7) addFixed(Op::Exchange,i,0,single(4,2),true);

  bool optional=false;
  switch (kind) {
    case Phase::Start:
      for (auto id : s.starts) add(Op::Start,id);
      break;
    case Phase::Move:
      if (swaps && p.swap && !s.swapped) {
        // All 15 pairs have the same unique payment, in (a,b) generation order.
        static constexpr auto pairs=[] {
          std::array<Move,15> moves{};
          Cost cost{};
          cost.swap=1;
          int i=0;
          for (Id a=0; a<5; ++a)
            for (Id b=a+1; b<6; ++b) moves[i++]={Op::Swap,a,b,cost,cost};
          return moves;
        }();
        out.insert(out.end(),pairs.begin(),pairs.end());
      }
      for (int i=0; i<6; ++i) {
        const auto& pile=s.spots[i];
        if (s.turn>=12) {
          if (!pile.empty()) add(Op::Collect,i);
        } else {
          for (Id c=0; c<3; ++c)
            if (p.tokens[c] && (pile.empty() ? c!=top(s,i) : !pile.contains(c))) add(Op::Put,i,c);
        }
      }
      break;
    case Phase::Action:
      for (auto r : s.left) {
        if (r<6) add(Op::Act,r);
        else if (const Id id=s.decks[r-6].front()) addPaid(Op::Act,r,0,db[id].price);
        add(Op::Well,r);
      }
      break;
    case Phase::Scroll:
      optional=true;
      addPaid(Op::Use,0,0,db[t.id].scrollCost);
      break;
    case Phase::Pay: {
      Id i=0;
      forPayments(p,t.move.cost,[&](const Cost& bill){out.push_back({Op::Pay,i++,0,{},bill,1});});
      break;
    }
    case Phase::Discard:
      if (p.coin) add(Op::Discard,3);
      if (p.seal) add(Op::Discard,4);
      break;
    case Phase::Any: case Phase::Mixed: case Phase::Well: {
      const int end=kind==Phase::Well ? 7 : kind==Phase::Any ? 3 : 5;
      for (int i=kind==Phase::Mixed ? 3 : 0; i<end; ++i) add(Op::Gain,i);
      break;
    }
    case Phase::Garden:
      optional=true;
      if (remaining(p))
        for (int i=0; i<6; ++i)
          if (count(s.ps[0].garden,i)+count(s.ps[1].garden,i)<columns[i].capacity) {
            const auto price=single(0,columns[i].food-discount);
            addFixed(Op::Plant,i,0,price,p.food>=price.food);
          }
      break;
    case Phase::Train:
      optional=true;
      if (remaining(p))
        for (int i=0; i<2; ++i) {
          const Card& yard=db[s.yards[i]];
          if (count(s.ps[0].training,i)+count(s.ps[1].training,i)<yard.capacity) {
            const auto price=single(1,yard.cost.iron-discount);
            for (int j=0; j<2; ++j) addFixed(Op::Train,i,j,price,p.iron>=price.iron);
          }
        }
      break;
    case Phase::Court:
      optional=true;
      for (int i=0; i<2; ++i) if (p.path<0 || p.path==i)
        for (const auto& step : steps) if (p.step+step.move<=7) {
          const auto price=single(2,step.pearl-discount);
          addFixed(Op::Climb,i,p.step+step.move,price,p.pearl>=price.pearl);
        }
      break;
    case Phase::Trade: case Phase::Buy: case Phase::Free:
      optional=true;
      for (int i=0; i<3; ++i) if (const Id id=s.decks[i].front()) {
        if (kind==Phase::Free) { add(Op::Buy,i); continue; }
        Cost c=db[id].price;
        if (kind==Phase::Trade) c.any=1-discount;
        addPaid(Op::Buy,i,0,c);
      }
      if (kind==Phase::Trade)
        for (int i=0; i<2; ++i) if (const Id id=s.goods[i].front())
          addPaid(Op::Goods,i,0,single(7,db[id].cost.any-discount));
      break;
    case Phase::Light:
      optional=true;
      for (int c=0; c<3; ++c) add(Op::Light,c);
      break;
    case Phase::Take: case Phase::Combo:
      optional=true;
      for (int i=0; i<3; ++i) if (s.lamps[i]) add(Op::Take,i);
      break;
    case Phase::Up:
      optional=true;
      for (auto id : unflipped(p)) add(Op::Up,id);
      break;
    case Phase::Finish: add(Op::End); break;
    default: throw std::logic_error("Unsettled or unknown phase");
  }
  if (t.origin>=0 || kind==Phase::Pay) add(Op::Back);
  else if (optional) add(Op::Skip);
}

namespace {
void capResources(Player& p) {
  p.food=std::min<int>(p.food,7);
  p.iron=std::min<int>(p.iron,7);
  p.pearl=std::min<int>(p.pearl,7);
  p.swap=std::min<int>(p.swap,2);
}

void grant(State& s, const Amount& fixed) {
  // This reward is next in line unless an existing surplus forces a discard.
  Player& p=actor(s);
  if (p.coin+p.seal<=10) {
    credit(p,fixed);
    capResources(p);
    return;
  }
  Frame frame{Phase::Credit};
  frame.fixed=fixed;
  s.queue.push_front(frame);
}
void enqueue(State& s, const Card::Effects& effects, int origin=-1) {
  auto& q=s.queue;
  if (q.size()+effects.size()>int(q.data.size())) throw std::length_error("Game queue overflow");
  // Consume immediate rewards in order. A new discard interrupts the chain.
  Player& p=actor(s);
  int first=0;
  while (first<effects.size() && p.coin+p.seal<=10) {
    const auto& e=effects[first];
    if (e.kind!=Phase::Credit && e.kind!=Phase::Lit) break;
    credit(p,e.kind==Phase::Lit ? income(p,e.c) : e.fixed);
    capResources(p);
    ++first;
  }
  const int n=effects.size()-first;
  if (!n) return;
  if (!q.empty()) std::move_backward(q.begin(),q.end(),q.end()+n);
  q.len+=n;
  for (int i=first; i<effects.size(); ++i) {
    const auto& effect=effects[i];
    Frame frame{effect.kind};
    frame.origin=static_cast<std::int8_t>(origin);
    frame.less=effect.less;
    frame.n=effect.n;
    frame.c=effect.c;
    frame.fixed=effect.fixed;
    q[i-first]=frame;
  }
}
void purchase(State& s, int i) {
  Frame scroll{Phase::Scroll};
  scroll.id=s.decks[i].pop_front();
  actor(s).cards.push_back(scroll.id);
  s.queue.push_front(scroll);
}
void settle(State& s) {
  Player& p=actor(s);
  auto& q=s.queue;
  for (;;) {
    if (p.coin+p.seal>10) {
      if (q.empty() || q.front().kind!=Phase::Discard) q.push_front({Phase::Discard});
      break;
    }
    if (q.empty()) break;
    const auto& t=q.front();
    if (t.kind==Phase::Lit || t.kind==Phase::Credit) {
      credit(p,t.kind==Phase::Lit ? income(p,t.c) : t.fixed);
      q.pop_front();
      capResources(p);
    } else if (t.origin<0 &&
        ((t.kind==Phase::Up && std::all_of(p.cards.begin(),p.cards.end(),[&](Id id){return p.up.contains(id);})) ||
         ((t.kind==Phase::Take || t.kind==Phase::Combo) && !s.lamps[0] && !s.lamps[1] && !s.lamps[2]))) {
      q.pop_front();
    } else break;
  }
  if (q.empty() && s.phase==Phase::Action && s.left.empty()) s.phase=Phase::Finish;
}
template<std::size_t N>
void removeId(List<Id,N>& list, Id id) {
  for (int i=0; i<list.size(); ++i) if (list[i]==id) { list.erase(i); return; }
  throw std::logic_error("Missing game reference");
}

void apply(State& s, const Move& m) {
  Player& p=actor(s);
  if (m.ways>1) {
    Frame pay{Phase::Pay};
    pay.move={m.op,m.a,m.b,m.cost,{},0};
    s.queue.push_front(pay);
    return;
  }
  // Payment menus defer both charging and taking the pending action.
  Op op=m.op;
  Id a=m.a,b=m.b;
  if (op==Op::Pay) {
    const auto pending=s.queue.pop_front();
    op=pending.move.op;
    a=pending.move.a;
    b=pending.move.b;
  }
  const Cost& c=m.bill;
  if (c.food | c.iron | c.pearl | c.coin | c.seal | c.swap | c.points) {
    p.food-=c.food;
    p.iron-=c.iron;
    p.pearl-=c.pearl;
    p.coin-=c.coin;
    p.seal-=c.seal;
    p.swap-=c.swap;
    p.points-=c.points;
  }
  if (op==Op::Exchange) { ++p[a]; return; }
  const auto t=s.queue.empty() ? Frame{} : s.queue.pop_front();
  switch (op) {
    case Op::Back:
      if (t.origin>=0) {
        const auto before=s.left;
        s.left.clear();
        for (auto ref : sides.at(s.spot)) if (ref==t.origin || before.contains(ref)) s.left.push_back(ref);
      }
      return;
    case Op::Start:
      p.lamps.push_back(a);
      removeId(s.starts,a);
      credit(p,db[a].initial);
      if (s.p==s.first) {
        s.phase=Phase::Move;
        s.starts.clear();
      } else s.p=s.first;
      break;
    case Op::Swap:
      std::swap(s.actions[a],s.actions[b]);
      s.swapped=true;
      break;
    case Op::Put: case Op::Collect: {
      const Id color=top(s,a);
      if (op==Op::Put) {
        --p.tokens[b];
        s.spots[a].push_back(b);
      } else ++p.tokens[s.spots[a].pop_back()];
      grant(s,income(p,color));
      s.spot=a;
      s.left.data=sides[a];
      s.left.len=2;
      s.phase=Phase::Action;
      break;
    }
    case Op::Act: case Op::Well:
      removeId(s.left,a);
      if (op==Op::Well) s.queue.push_front({Phase::Well,static_cast<std::int8_t>(a),0});
      else if (a<6) enqueue(s,db[s.actions[a]].action,a);
      else purchase(s,a-6);
      break;
    case Op::Discard: --p[a]; break;
    case Op::Gain: {
      if (p.coin+p.seal>10) { grant(s,single(a,1)); break; }
      auto& n=p[a];
      if (n==UINT8_MAX) throw std::overflow_error("Resource counter overflow");
      ++n;
      capResources(p);
      break;
    }
    case Op::Use: enqueue(s,db[t.id].scroll); break;
    case Op::Plant: {
      p.garden.push_back(a);
      const auto& tile=db[s.gardens[a]];
      enqueue(s,columns[a].plant ? tile.plant : tile.stone);
      break;
    }
    case Op::Train:
      p.training.push_back(a);
      enqueue(s,db[s.yards[a]].chooseOne[b]);
      break;
    case Op::Climb:
      p.path=a;
      s.ps[1-s.p].path=1-a;
      p.step=b;
      if (b==7) s.queue.push_front({Phase::Up,-1,-1,1});
      else {
        const auto& tile=db[s.paths[a][b>3 ? 1 : 0]];
        enqueue(s,(b>3 ? tile.upper : tile.lower)[(b-1)%3]);
      }
      break;
    case Op::Buy: purchase(s,a); break;
    case Op::Goods: p.goods.push_back(s.goods[a].pop_front()); break;
    case Op::Light: grant(s,income(p,a)); break;
    case Op::Take: {
      const Id id=s.lamps[a];
      p.lamps.push_back(id);
      s.lamps[a]=s.supply.empty() ? 0 : s.supply.pop_front();
      if (t.kind==Phase::Combo) grant(s,income(p,db[id].color));
      break;
    }
    case Op::Up:
      p.up.push_back(a);
      if (t.n>1) s.queue.push_front({Phase::Up,-1,-1,1});
      break;
    case Op::Skip: break;
    case Op::End:
      if (++s.turn==24) {
        s.phase=Phase::Done;
        return;
      }
      s.swapped=false;
      s.spot=-1;
      s.phase=Phase::Move;
      if (s.turn!=12) s.p=1-s.p;
      break;
    default: throw std::logic_error("Unknown move");
  }
  settle(s);
}
}

State branch(const State& s, const Move& m) {
  State next=s;
  apply(next,m);
  return next;
}
State play(const State& s, std::string_view id) {
  for (const auto& m : choices(s)) if (moveId(m)==id) return branch(s,m);
  throw std::invalid_argument("Illegal move: " + std::string(id));
}
} // namespace himeji
