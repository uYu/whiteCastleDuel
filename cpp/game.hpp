#pragma once
#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace himeji {
using Id = std::uint8_t;  // 0 = masked card or empty lantern slot
constexpr int dbSize = 100;  // sentinel + 57 cards + 42 tiles
enum class Kind : Id { None, Deck, Lantern, Start, Common, Luxury, Activation, Location, Basic, Elite, Garden, Climb };
enum class Phase : Id {
  Start, Move, Action, Finish, Done, Scroll, Pay, Discard, Any, Mixed, Well, Garden,
  Train, Court, Trade, Buy, Free, Light, Take, Combo, Up, Lit, Credit
};
enum class Op : Id {
  Start, Swap, Put, Collect, Act, Well, Exchange, Discard, Gain, Use, Plant,
  Train, Climb, Buy, Goods, Light, Take, Up, Skip, End, Pay, Back
};
std::string_view phaseName(Phase phase);
std::string_view colorName(int c);
std::string_view resourceName(int k);
std::string refName(int ref);
Id findId(std::string_view id);

// Fixed storage makes a branch a single value copy. Cleared tails keep byte keys canonical.
template<typename T, std::size_t N>
struct List {
  static_assert(N > 0 && N <= UINT8_MAX);
  std::array<T,N> data{};
  Id len = 0;
  int size() const { return len; }
  bool empty() const { return !len; }
  T* begin() { return data.data(); }
  T* end() { return begin() + len; }
  const T* begin() const { return data.data(); }
  const T* end() const { return begin() + len; }
  T& operator[](int i) { return data[i]; }
  const T& operator[](int i) const { return data[i]; }
  // An empty pile or queue has a default first slot (hidden ID or empty frame).
  T& front() { return data[0]; }
  const T& front() const { return data[0]; }
  T& back() { return data[len-1]; }
  const T& back() const { return data[len-1]; }
  void push_back(T v) {
    if (len >= N) throw std::length_error("Game list overflow");
    data[len++] = v;
  }
  void push_front(T v) {
    if (len >= N) throw std::length_error("Game queue overflow");
    std::move_backward(begin(), end(), end()+1);
    ++len;
    data[0] = v;
  }
  T erase(int i) {
    if (i < 0 || i >= len) throw std::out_of_range("Missing game item");
    T v = data[i];
    std::move(begin()+i+1, end(), begin()+i);
    data[--len] = T{};
    return v;
  }
  T pop_front() { return erase(0); }
  T pop_back() { return erase(len-1); }
  void clear() { *this = {}; }
  bool contains(T v) const { return std::find(begin(),end(),v) != end(); }
};

// Field order defines numeric resources 0..6 (food through points).
struct Amount {
  Id food=0, iron=0, pearl=0, coin=0, seal=0, swap=0, points=0, any=0, mixed=0;
  Id& operator[](int k);
  Id operator[](int k) const { return const_cast<Amount&>(*this)[k]; }
};
using Cost = Amount;
struct Icons { int flag=0, katana=0, kabuto=0, blue=0, white=0, endPoints=0; };
// Effects are pre-expanded into queue entries by the data generator.
struct Effect {
  Phase kind=Phase::Credit;
  std::int8_t less=-1;  // missing, false, true
  Id n=0, c=0;
  Amount fixed{};
};
struct Card {
  std::string_view id;
  int number=0;
  Kind kind=Kind::None;
  bool promo=false;
  Id color=0;
  Amount income{}, initial{};
  Cost price{}, scrollCost{}, cost{};
  Icons upgraded{}, icons{};
  Id capacity=0;
  // scroll, action, chooseOne[i], stone/plant and lower/upper use named entries.
  using Effects = List<Effect, 6>;
  Effects scroll{}, action{}, stone{}, plant{};
  std::array<Effects,2> chooseOne{};
  std::array<Effects,3> lower{}, upper{};
};
extern const std::array<Card,dbSize> db;
// Side references are 0..5 for a0..a5 and 6..8 for d0..d2.
constexpr std::array<std::array<Id,2>,6> sides{{{0,1},{2,6},{6,3},{7,4},{4,5},{5,8}}};
struct Player {
  Id food=0, iron=0, pearl=0, coin=0, seal=0, swap=0, points=0;
  std::array<Id,3> tokens{2,2,2};
  List<Id,16> lamps{};
  List<Id,36> cards{}, up{};
  List<Id,8> goods{}, garden{}, training{};
  std::int8_t path=-1;
  Id step=0;
  Id& operator[](int k);
  Id operator[](int k) const { return const_cast<Player&>(*this)[k]; }
};
// a,b are move-id suffixes, e.g. put:2:black => 2,1, act:d0 => 6.
// A pay action carries its split. Other actions retain the first valid payment.
struct Move {
  Op op=Op::End;
  Id a=0, b=0;
  Cost cost{}, bill{};
  Id ways=1;
};
std::string moveId(const Move& m);
struct Frame {
  Phase kind=Phase::Credit;
  std::int8_t origin=-1, less=-1;
  Id n=0, id=0, c=0;
  Amount fixed{};
  Move move{};  // pay only: selected op/a/b and original cost
};
struct State {
  Id p=0, first=0, turn=0;
  Phase phase=Phase::Start;
  bool swapped=false;
  std::int8_t spot=-1;
  std::array<Player,2> ps{};
  List<Id,2> left{};
  List<Frame,8> queue{};
  List<Id,3> starts{};
  std::array<Id,6> actions{}, bases{}, gardens{};
  std::array<List<Id,3>,6> spots{};
  std::array<List<Id,12>,3> decks{};
  std::array<Id,3> lamps{};
  List<Id,12> supply{};
  std::array<std::array<Id,2>,2> paths{};
  std::array<Id,2> yards{};
  std::array<List<Id,4>,2> goods{};
};
struct Score : Icons {
  int flagRate=0, helmetRate=0, basic=0, elite=0, total=0;
  std::array<int,8> parts{};
};
struct Result { int winner; std::string_view by; };
inline const Player& actor(const State& s) { return s.ps[s.p]; }
inline Player& actor(State& s) { return s.ps[s.p]; }
inline int remaining(const Player& p) { return 8-p.garden.size()-p.training.size(); }
inline Phase phase(const State& s) { return s.queue.empty() ? s.phase : s.queue.front().kind; }
inline const Frame& menu(const State& s) { return s.queue.front(); }
inline Id top(const State& s, int i) { return s.spots[i].empty() ? db[s.bases[i]].color : s.spots[i].back(); }
List<Id,36> unflipped(const Player& p);
Amount income(const Player& p, int c);
inline int resourceScore(int n) { return n == 7 ? 2 : n >= 3; }
Score score(const Player& p);
Result result(const State& s);
State create(std::uint32_t seed=1, int first=1, bool promo=false);
State publicState(const State& s);
bool revealed(const State& before, const State& after);
std::vector<Cost> payments(const Player& p, const Cost& cost);
// Reuse the legal-move buffer. Unaffordable moves append to blocked, if supplied.
void choicesInto(std::vector<Move>& out, const State& s, bool exchanges=true, bool swaps=true, std::vector<Move>* blocked=nullptr);
std::vector<Move> choices(const State& s, bool exchanges=true, bool swaps=true, std::vector<Move>* blocked=nullptr);
// branch takes a move from choices(s). Use play for untrusted external action IDs.
State branch(const State& s, const Move& m);
State play(const State& s, std::string_view id);
} // namespace himeji
