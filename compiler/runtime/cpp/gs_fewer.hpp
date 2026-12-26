#pragma once

/**
 * A function given where one of more parameters, or of another result, is wanted, for both memory modes.
 *
 * JavaScript calls it with every argument, and it takes as many as it has. So does this.
 */

#include <cstdlib>
#include <optional>
#include <tuple>
#include <type_traits>
#include <utility>

namespace gs {

/** Tells a generic closure one of its types: C++ has no other way to say it that a wrapper passes on */
template<typename T>
struct Type {};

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

/** What a parameter is given out of a rest parameter's array: nothing past its end, where the parameter may be nothing */
template<bool Maybe, typename Rest>
auto restItem(const Rest& rest, int i) {
  using T = std::decay_t<decltype(rest.get_or_default(i))>;
  if constexpr (Maybe && !requires(const T& t) { t.has_value(); }) return i < static_cast<int>(rest.length()) ? std::optional<T>(rest.get_or_default(i)) : std::optional<T>();
  else return static_cast<T>(rest.get_or_default(i));
}

/**
 * A function given where one of a rest parameter is wanted, `(a, ...rest: T[]) => R`, which is one array
 * here: it is called with what it has parameters for, and with an array of its own of what comes after
 * those, if it has a rest parameter too. Maybe has a bit for each of its parameters that may be nothing
 */
template<std::size_t Fixed, std::size_t Given, bool HasRest, unsigned long long Maybe, typename F>
auto fromRest(F&& body) {
  return [body = std::decay_t<F>(std::forward<F>(body))]<typename... Args>(const Args&... args) -> decltype(auto) {
    const std::tuple<const Args&...> all(args...);
    const auto& rest = std::get<Fixed>(all);
    return [&]<std::size_t... I, std::size_t... J>(std::index_sequence<I...>, std::index_sequence<J...>) -> decltype(auto) {
      if constexpr (HasRest) return body(std::get<I>(all)..., restItem<(Maybe >> (Fixed + J) & 1) != 0>(rest, static_cast<int>(J))..., rest.slice(static_cast<int>(sizeof...(J))));
      else return body(std::get<I>(all)..., restItem<(Maybe >> (Fixed + J) & 1) != 0>(rest, static_cast<int>(J))...);
    }(std::make_index_sequence<(Given < Fixed ? Given : Fixed)>{}, std::make_index_sequence<(Given < Fixed ? 0 : Given - Fixed)>{});
  };
}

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
