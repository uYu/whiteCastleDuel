#pragma once
#include <string>
#include <string_view>

namespace himeji {
// One complete request in, one complete response out. No game state is retained.
std::string handle(std::string_view request);
}
