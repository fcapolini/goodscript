#pragma once

/**
 * A closure that calls itself, for both memory modes.
 *
 * A C++ lambda cannot name itself. This passes it to itself on each call, as
 * its first parameter, so it holds no reference to itself: copies of it stay
 * valid wherever they go, and nothing is kept alive in a cycle.
 */

#include <utility>

namespace gs {

template<typename F>
class Recursive {
public:
  explicit Recursive(F body) : body_(std::move(body)) {}

  // The return type is spelled out so that only calls that fit are offered
  template<typename... Args>
  auto operator()(Args&&... args) const
      -> decltype(std::declval<const F&>()(
          std::declval<const Recursive&>(), std::declval<Args>()...)) {
    return body_(*this, std::forward<Args>(args)...);
  }

private:
  F body_;
};

} // namespace gs
