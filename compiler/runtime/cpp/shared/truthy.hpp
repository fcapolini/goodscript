#pragma once

/**
 * Which values are true, as JavaScript has it: not false, 0, NaN, "", null or undefined.
 * Every object, array included, is true however empty.
 */

#include <cstddef>
#include <type_traits>

namespace gs {

template<typename T>
bool truthy(const T& value) {
  if constexpr (std::is_same_v<T, bool>) return value;
  else if constexpr (std::is_arithmetic_v<T>) return value != 0 && value == value;
  else if constexpr (std::is_same_v<T, std::nullptr_t>) return false;
  else if constexpr (std::is_pointer_v<T>) return value != nullptr;
  // a std::optional: there has to be a value, and it has to be true
  else if constexpr (requires { value.has_value(); }) return value.has_value() && truthy(*value);
  // a string
  else if constexpr (requires { value.charCodeAt(0); }) return value.length() > 0;
  // a bigint, a union, a function, a counted or weak reference
  else if constexpr (requires { static_cast<bool>(value); }) return static_cast<bool>(value);
  else return true;
}

/** The operand that `a || b` or `a && b` gives, as the type the whole expression has */
template<typename R, typename V>
R operand(const V& value) {
  if constexpr (std::is_same_v<R, V>) return value;
  else if constexpr (std::is_same_v<R, bool>) return truthy(value);
  else if constexpr (std::is_same_v<V, std::nullptr_t>) return R{};
  else if constexpr (requires { value.has_value(); } && !requires(R r) { r.has_value(); }) {
    return value.has_value() ? operand<R>(*value) : R{};
  }
  else if constexpr (std::is_constructible_v<R, const V&> && !std::is_pointer_v<V>) return R(value);
  else if constexpr (std::is_convertible_v<V, R>) return value;
  // (an object, which is never false, so this is not the operand given)
  else return R{};
}

} // namespace gs
