#pragma once
// Unions of several types are std::variant. is<T>(v) tells whether v holds a T,
// as<T>(v) is that T (checked: a wrong guess throws, as a failed narrowing would be a bug).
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
namespace union_detail {
/** JavaScript's idea of a value that is true: not 0, NaN, "" or null */
template<typename T>
bool truthy(const T& value) {
  if constexpr (std::is_same_v<T, bool>) return value;
  else if constexpr (std::is_arithmetic_v<T>) return value != 0 && value == value;
  else if constexpr (std::is_pointer_v<T>) return value != nullptr;
  else if constexpr (requires { value.length(); }) return value.length() > 0;
  else return true;
}
}  // namespace union_detail

template<typename... Ts>
class Union : public std::variant<Ts...> {
  using Base = std::variant<Ts...>;
  template<typename U> static constexpr bool exact = (std::is_same_v<std::decay_t<U>, Ts> || ...);
  using Number = typename union_detail::FirstNumber<Ts...>::type;

public:
  Union() = default;

  /** `if (v)` and `!v`: whether the value it holds is true in JavaScript */
  explicit operator bool() const {
    return std::visit([](const auto& held) { return union_detail::truthy(held); }, static_cast<const Base&>(*this));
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
};

template<typename T, typename... Ts>
bool is(const std::variant<Ts...>& value) { return std::holds_alternative<T>(value); }

template<typename T, typename V>
bool is(const std::optional<V>& value) { return value.has_value() && is<T>(*value); }

template<typename T, typename... Ts>
T& as(std::variant<Ts...>& value) { return std::get<T>(value); }

template<typename T, typename... Ts>
const T& as(const std::variant<Ts...>& value) { return std::get<T>(value); }

template<typename T, typename V>
T& as(std::optional<V>& value) { return as<T>(*value); }

template<typename T, typename V>
const T& as(const std::optional<V>& value) { return as<T>(*value); }

namespace union_detail {
template<typename U, typename H> constexpr bool holds_type = false;
template<typename H, typename... Us> constexpr bool holds_type<Union<Us...>, H> = (std::is_same_v<H, Us> || ...);
}  // namespace union_detail

/** The same value as a union of some of the types, for where TypeScript has ruled the others out */
template<typename U, typename... Ts>
U narrow(const Union<Ts...>& value) {
  return std::visit([](const auto& held) -> U {
    if constexpr (union_detail::holds_type<U, std::decay_t<decltype(held)>>) return U(held);
    else throw std::logic_error("a union holds a type that was ruled out");
  }, static_cast<const std::variant<Ts...>&>(value));
}

template<typename U, typename V>
U narrow(const std::optional<V>& value) { return narrow<U>(*value); }

namespace union_detail {
template<typename T> constexpr bool is_smart_pointer = false;
template<typename T> constexpr bool is_smart_pointer<std::shared_ptr<T>> = true;
template<typename T> constexpr bool is_smart_pointer<std::unique_ptr<T>> = true;
}  // namespace union_detail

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

}  // namespace gs
