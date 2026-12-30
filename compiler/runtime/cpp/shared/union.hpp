#pragma once

#include "counted.hpp"
#include "truthy.hpp"
// Unions of several types are std::variant. is<T>(v) tells whether v holds a T,
// as<T>(v) is that T (checked: TypeScript takes a variable to hold what it was
// last seen to be given, and a function may have changed it since).
#include <optional>
#include <memory>
#include <variant>
#include <stdexcept>
#include <type_traits>
#include <utility>

namespace gs {

namespace union_detail {
template<typename T> constexpr bool is_number = std::is_arithmetic_v<T> && !std::is_same_v<T, bool>;

/** The first of the types that is a number, which an int or a float is converted to */
template<typename... Ts> struct FirstNumber { using type = void; };
template<typename T, typename... Ts> struct FirstNumber<T, Ts...> {
  using type = std::conditional_t<is_number<T>, T, typename FirstNumber<Ts...>::type>;
};
}  // namespace union_detail

/**
 * A union of several types: a std::variant that takes the value of any of them as it is,
 * and a number of any C++ type as the number among them (3 is not a double to std::variant)
 */
template<typename... Ts>
class Union : public std::variant<Ts...> {
  using Base = std::variant<Ts...>;
  template<typename U> static constexpr bool exact = (std::is_same_v<std::decay_t<U>, Ts> || ...);
  using Number = typename union_detail::FirstNumber<Ts...>::type;

public:
  using variant = Base;

  Union() = default;

  /** `if (v)` and `!v`: whether the value it holds is true in JavaScript */
  explicit operator bool() const {
    return std::visit([](const auto& held) { return gs::truthy(held); }, static_cast<const Base&>(*this));
  }
  Union(const Union&) = default;
  Union(Union&&) = default;
  Union& operator=(const Union&) = default;
  Union& operator=(Union&&) = default;

  template<typename U>
    requires (!std::is_base_of_v<Base, std::decay_t<U>> && exact<U>)
  Union(U&& value) : Base(std::in_place_type<std::decay_t<U>>, std::forward<U>(value)) {}

  template<typename U>
    requires (!std::is_base_of_v<Base, std::decay_t<U>> && !exact<U> &&
              union_detail::is_number<std::decay_t<U>> && !std::is_void_v<Number>)
  Union(U&& value) : Base(std::in_place_type<Number>, static_cast<Number>(value)) {}

  template<typename U>
    requires (!std::is_base_of_v<Base, std::decay_t<U>> && !exact<U> &&
              !(union_detail::is_number<std::decay_t<U>> && !std::is_void_v<Number>) &&
              std::is_constructible_v<Base, U>)
  Union(U&& value) : Base(std::forward<U>(value)) {}

  /** A union of the same types in another order, or of some of them */
  template<typename... Us>
    requires (!std::is_same_v<Union<Us...>, Union>)
  Union(const Union<Us...>& other)
      : Base(std::visit([](const auto& held) -> Base { return Union(held); }, static_cast<const std::variant<Us...>&>(other))) {}

  template<typename U>
    requires (!std::is_base_of_v<Base, std::decay_t<U>>)
  Union& operator=(U&& value) { return *this = Union(std::forward<U>(value)); }

  /** `v === "a"`: whether it holds a value of that type, and that one */
  template<typename U>
    requires (exact<U> || (union_detail::is_number<U> && !std::is_void_v<Number>))
  friend bool operator==(const Union& held, const U& value) {
    using T = std::conditional_t<exact<U>, U, Number>;
    const T* same = std::get_if<T>(static_cast<const Base*>(&held));
    return same && *same == static_cast<T>(value);
  }
};

template<typename T, typename... Ts>
bool is(const std::variant<Ts...>& value) { return std::holds_alternative<T>(value); }

template<typename T, typename V>
bool is(const std::optional<V>& value) { return value.has_value() && is<T>(*value); }

namespace detail { [[noreturn]] void throwChanged(const char* now); }

/** The value of an optional that is there, by what TypeScript has found out */
template<typename O>
decltype(auto) present(O&& value) {
  if constexpr (std::is_same_v<std::remove_cvref_t<O>, Absent>) {
    detail::throwChanged("nothing");
    return std::forward<O>(value);
  } else if constexpr (requires { value.has_value(); }) {
    if (!value) [[unlikely]] detail::throwChanged("nothing");
    return *std::forward<O>(value);
  } else {
    // (a Maybe<T> of a T that can be nothing by itself)
    if (isNothing(value)) [[unlikely]] detail::throwChanged("nothing");
    return std::forward<O>(value);
  }
}

namespace union_detail {
template<typename T>
constexpr const char* kind_of() {
  if constexpr (std::is_same_v<T, String>) return "a string";
  else if constexpr (std::is_same_v<T, bool>) return "a boolean";
  else if constexpr (std::is_arithmetic_v<T>) return "a number";
  else return "an object of another type";
}
template<typename... Ts>
[[noreturn, gnu::noinline, gnu::cold]] void changed(const std::variant<Ts...>& value) {
  std::visit([](const auto& held) { gs::detail::throwChanged(kind_of<std::decay_t<decltype(held)>>()); }, value);
  __builtin_unreachable();
}
}  // namespace union_detail

template<typename T, typename... Ts>
T& as(std::variant<Ts...>& value) {
  if (auto* held = std::get_if<T>(&value)) [[likely]] return *held;
  union_detail::changed(value);
}

template<typename T, typename... Ts>
const T& as(const std::variant<Ts...>& value) {
  if (auto* held = std::get_if<T>(&value)) [[likely]] return *held;
  union_detail::changed(value);
}

template<typename T, typename V>
T& as(std::optional<V>& value) {
  if (!value) [[unlikely]] detail::throwChanged("nothing");
  return as<T>(*value);
}

template<typename T, typename V>
const T& as(const std::optional<V>& value) {
  if (!value) [[unlikely]] detail::throwChanged("nothing");
  return as<T>(*value);
}

namespace union_detail {
template<typename U, typename H> constexpr bool holds_type = false;
template<typename H, typename... Us> constexpr bool holds_type<Union<Us...>, H> = (std::is_same_v<H, Us> || ...);
}  // namespace union_detail

/** The same value as a union of some of the types, for where TypeScript has ruled the others out */
template<typename U, typename... Ts>
U narrow(const Union<Ts...>& value) {
  return std::visit([](const auto& held) -> U {
    if constexpr (union_detail::holds_type<U, std::decay_t<decltype(held)>>) return U(held);
    else gs::detail::throwChanged(union_detail::kind_of<std::decay_t<decltype(held)>>());
  }, static_cast<const std::variant<Ts...>&>(value));
}

template<typename U, typename V>
U narrow(const std::optional<V>& value) {
  if (!value) [[unlikely]] detail::throwChanged("nothing");
  return narrow<U>(*value);
}

namespace union_detail {
template<typename T> constexpr bool is_smart_pointer = false;
template<typename T> constexpr bool is_smart_pointer<Counted<T>> = true;
template<typename T> constexpr bool is_smart_pointer<std::unique_ptr<T>> = true;
}  // namespace union_detail

namespace union_detail {
template<typename T> constexpr bool is_optional = false;
template<typename T> constexpr bool is_optional<std::optional<T>> = true;
template<typename T> constexpr bool is_union = false;
template<typename... Ts> constexpr bool is_union<Union<Ts...>> = true;
template<typename T> constexpr bool is_shared = false;
template<typename T> constexpr bool is_shared<Counted<T>> = true;
}  // namespace union_detail

/**
 * A value as the type a type guard has found it to be: out of an optional, as a subclass, or as
 * some of the types of a union. Nothing stays nothing.
 */
template<typename R, typename S>
R refine(const S& value) {
  using namespace union_detail;
  using std::dynamic_pointer_cast;  // (or that of gs::shared_ptr, by its argument)
  if constexpr (std::is_same_v<R, S>) return value;
  else if constexpr (is_optional<R> && is_optional<S>) return value ? R(refine<typename R::value_type>(*value)) : R();
  else if constexpr (is_optional<R> && (std::is_pointer_v<S> || is_shared<S>)) return value ? R(refine<typename R::value_type>(value)) : R();
  else if constexpr (is_optional<R>) return R(refine<typename R::value_type>(value));
  else if constexpr (is_optional<S>) return value ? refine<R>(*value) : R();
  else if constexpr ((std::is_pointer_v<R> || is_shared<R>) && requires { value.gs_exact(); }) {
    return errorAs<std::remove_cvref_t<decltype(*std::declval<R>())>>(value);  // one of the program's own, of an Error
  }
  else if constexpr (std::is_pointer_v<R> && std::is_pointer_v<S>) return dynamic_cast<R>(value);
  else if constexpr (is_shared<R> && is_shared<S>) return dynamic_pointer_cast<typename R::element_type>(value);
  else if constexpr (is_union<S> && is_union<R>) return narrow<R>(value);
  else if constexpr (is_union<S>) return as<R>(value);
  else if constexpr (requires { value.gs_typeof(); }) return as<R>(value);  // an `unknown`
  else return R(value);
}

/** The elements a type guard let through, as what it says they are */
template<typename R, typename A>
auto refineAll(const A& values) {
  return values.map([](const auto& value) { return refine<R>(value); });
}

/** What a union member is, as an object: through the pointer that holds it, or itself */
template<typename T>
decltype(auto) deref(T&& value) {
  using Held = std::remove_cvref_t<T>;
  if constexpr (std::is_pointer_v<Held> || union_detail::is_smart_pointer<Held>) return *value;
  else return (value);
}

/** Calls f with the value a union holds, whichever it is */
template<typename F, typename... Ts>
decltype(auto) visit(Union<Ts...>& value, F&& f) {
  return std::visit(std::forward<F>(f), static_cast<std::variant<Ts...>&>(value));
}

template<typename F, typename... Ts>
decltype(auto) visit(const Union<Ts...>& value, F&& f) {
  return std::visit(std::forward<F>(f), static_cast<const std::variant<Ts...>&>(value));
}

template<typename F, typename V>
decltype(auto) visit(const std::optional<V>& value, F&& f) { return visit(*value, std::forward<F>(f)); }

namespace union_detail {
template<typename F, typename U> struct GivesOne;
template<typename F, typename First, typename... Rest> struct GivesOne<F, Union<First, Rest...>> {
  static constexpr bool value = (std::is_same_v<std::invoke_result_t<F&, const First&>, std::invoke_result_t<F&, const Rest&>> && ...);
};
}  // namespace union_detail

/** A value as an R that can hold it: a string[] made by a method of string[] | number[] that gives a (string | number)[] */
template<typename R, typename S>
R widen(S&& value) {
  if constexpr (std::is_constructible_v<R, S>) return static_cast<R>(std::forward<S>(value));
  else return value.map([](const auto& element) { return widen<typename R::value_type>(element); });
}

/** One side of `a ?? b`, whichever way it may be absent, as the R that the whole comes to */
template<typename R, typename S>
R eitherAs(S&& value) {
  using V = std::remove_cvref_t<S>;
  if constexpr (std::is_same_v<V, R>) return std::forward<S>(value);
  else if constexpr (std::is_same_v<V, std::nullptr_t> || std::is_same_v<V, std::nullopt_t> || std::is_same_v<V, Absent>) {
    if constexpr (requires(R r) { r.has_value(); }) return R{};
    else detail::throwChanged("nothing");
  } else if constexpr (requires(R r) { r.has_value(); }) {
    if (isNothing(value)) return R{};
    return R(typename R::value_type(present(std::forward<S>(value))));
  } else return R(present(std::forward<S>(value)));
}

/** The b of `a ?? b` where TypeScript has found a to be there, unless a function took it away since */
template<typename R, typename S>
R ruledOut(S&&) { detail::throwChanged("nothing"); }

/** visit, where what f gives may be of another type for each that the union holds: they come to an R */
template<typename R, typename U, typename F>
decltype(auto) visitAs(const U& value, F&& f) {
  if constexpr (requires { value.has_value(); }) return visitAs<R>(*value, std::forward<F>(f));
  else if constexpr (union_detail::GivesOne<F, U>::value) return visit(value, std::forward<F>(f));
  else if constexpr (std::is_void_v<R>) visit(value, [&](auto& held) { (void)f(held); });
  else return visit(value, [&](auto& held) -> R {
    if constexpr (std::is_void_v<decltype(f(held))>) { f(held); return R{}; }
    else return widen<R>(f(held));
  });
}

}  // namespace gs
