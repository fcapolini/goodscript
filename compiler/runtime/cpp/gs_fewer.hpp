#pragma once

/**
 * A function given where one of more parameters, or of another result, is wanted, for both memory modes.
 *
 * JavaScript calls it with every argument, and it takes as many as it has. So does this.
 */

#include <cstdlib>
#include <tuple>
#include <type_traits>
#include <utility>

namespace gs {

template<typename F>
class Fewer {
public:
  explicit Fewer(F body) : body_(std::move(body)) {}

  template<typename... Args>
  decltype(auto) operator()(Args&&... args) const {
    return call(std::forward_as_tuple(std::forward<Args>(args)...), std::index_sequence_for<Args...>{});
  }

private:
  template<typename Tuple, std::size_t... I>
  decltype(auto) call(Tuple&& args, std::index_sequence<I...>) const {
    if constexpr (std::is_invocable_v<const F&, std::tuple_element_t<I, std::decay_t<Tuple>>...>) {
      return body_(std::get<I>(std::forward<Tuple>(args))...);
    } else {
      static_assert(sizeof...(I) > 0, "the function takes something else");
      return call(std::forward<Tuple>(args), std::make_index_sequence<sizeof...(I) - 1>{});
    }
  }

  F body_;
};

template<typename F>
Fewer<std::decay_t<F>> fewer(F&& body) { return Fewer<std::decay_t<F>>(std::forward<F>(body)); }

/** The value of what never gives one: a call that always throws */
template<typename T>
[[noreturn]] T never() { std::abort(); }

/** A function that always throws, where one that gives a T is wanted */
template<typename T, typename F>
auto throwing(F&& body) {
  return [body = fewer(std::forward<F>(body))]<typename... Args>(Args&&... args) -> T {
    body(std::forward<Args>(args)...);
    never<T>();
  };
}

/** A function that gives nothing, where one that gives an R, which may be nothing, is wanted */
template<typename R, typename F>
auto givingNothing(F&& body) {
  return [body = fewer(std::forward<F>(body))]<typename... Args>(Args&&... args) -> R {
    body(std::forward<Args>(args)...);
    return R{};
  };
}

}  // namespace gs
