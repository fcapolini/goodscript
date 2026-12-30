#pragma once

/**
 * Which values are true, as JavaScript has it: not false, 0, NaN, "", null or undefined.
 * Every object, array included, is true however empty.
 */

#include <cstddef>
#include <optional>
#include <type_traits>
#include <variant>

namespace gs {

/**
 * What a variable holds now: an argument or an operand is a reference in C++, which would
 * show what a later one does to the variable. (An array or an object is still the same one)
 */
template<typename T>
T valueNow(const T& value) { return value; }

template<typename T>
bool truthy(const T& value) {
  if constexpr (std::is_same_v<T, bool>) return value;
  else if constexpr (std::is_arithmetic_v<T>) return value != 0 && value == value;
  else if constexpr (std::is_same_v<T, std::nullptr_t> || std::is_same_v<T, std::monostate>) return false;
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

/** `v === null` or `v === undefined`, whatever TypeScript says v is */
template<typename T>
bool isNothing(const T& value) {
  if constexpr (std::is_same_v<T, std::nullptr_t> || std::is_same_v<T, std::nullopt_t> || std::is_same_v<T, std::monostate>) return true;
  else if constexpr (std::is_pointer_v<T>) return value == nullptr;
  else if constexpr (requires { value.has_value(); }) return !value.has_value() || isNothing(*value);
  // an `object` or an `unknown`
  else if constexpr (requires { value.isEmpty(); value.gs_typeof(); }) return value.isEmpty();
  // (what can be made of a C string, as a string or a bigint can, would take nullptr for one)
  else if constexpr (std::is_arithmetic_v<T> || std::is_constructible_v<T, const char*>) return false;
  // a function, a counted or weak reference
  else if constexpr (requires { value == nullptr; }) return value == nullptr;
  else return false;
}

/** Can a T be nothing by itself, as isNothing asks it: a pointer, a reference, a function or an optional? */
template<typename T>
constexpr bool holdsNothing = std::is_pointer_v<T> || std::is_same_v<T, std::monostate> || requires(const T& value) { value.has_value(); } ||
  requires(const T& value) { value.isEmpty(); value.gs_typeof(); } ||
  (!std::is_arithmetic_v<T> && !std::is_constructible_v<T, const char*> && requires(const T& value) { value == nullptr; });

/** What to write for nothing, which null and undefined are held as alike. (An optional field that holds it is left out) */
enum class Nothing { Unsaid, Null, Undefined, Omit };

/** What a type says that nothing is, in a value and in what the value holds */
template<Nothing Own, typename... Held>
struct Says {
  static constexpr Nothing own = Own;
};
using Unsaid = Says<Nothing::Unsaid>;

namespace nothing_detail {
template<std::size_t I, typename S> struct HeldBy { using type = Unsaid; };
template<Nothing Own, typename First, typename... Rest> struct HeldBy<0, Says<Own, First, Rest...>> { using type = First; };
template<std::size_t I, Nothing Own, typename First, typename... Rest>
  requires (I > 0)
struct HeldBy<I, Says<Own, First, Rest...>> : HeldBy<I - 1, Says<Own, Rest...>> {};
}
template<std::size_t I, typename S> using HeldBy = typename nothing_detail::HeldBy<I, S>::type;

/** A value for console.log, with what its type says: S::own is for when it holds nothing, unless it was not there at all */
template<typename S, typename T>
struct Shown {
  T value;
  bool missing;
};
template<typename S, typename T>
Shown<S, T> shown(const T& value, bool missing = false) { return {value, missing}; }

/** Tells the constructor that is given its parameters with their defaults from the one that is called */
struct WithDefaults {};

/** `T | undefined`, for whatever T is: a T that can be nothing needs no optional around it */
template<typename T>
using Maybe = std::conditional_t<holdsNothing<T>, T, std::optional<T>>;

/**
 * What is only ever null or undefined, as the T of `show(null)` and what `[null]` holds: an optional, of a
 * type that never matters, that is made of anything that stands for nothing
 */
struct Absent : std::optional<double> {
  Absent() = default;
  Absent(std::nullptr_t) {}
  Absent(std::nullopt_t) {}
  friend bool operator==(const Absent&, const Absent&) { return true; }
};

template<typename T> constexpr bool isOptional = false;
template<typename T> constexpr bool isOptional<std::optional<T>> = true;
template<> inline constexpr bool isOptional<Absent> = true;

/** `xs[i] === undefined`: there is no element, or character, at i */
template<typename C>
bool missingAt(const C& container, double index) {
  int i = static_cast<int>(index);
  if (!(index >= 0 && i == index && i < static_cast<int>(container.length()))) return true;
  if constexpr (requires { container.get_or_default(i); }) return isNothing(container.get_or_default(i));
  else return false;
}

/** `if (xs[i])` and `if (record[key])`: there is an element, or a value, and it is true */
template<typename C, typename K>
bool truthyIn(const C& container, const K& key) {
  if constexpr (requires { container.get_or_default(0); }) {
    int i = static_cast<int>(key);
    return key >= 0 && i == key && i < static_cast<int>(container.length()) && truthy(container.get_or_default(i));
  } else return container.has(key) && truthy(container.get(key));
}

/** `xs[i] ?? d`: the element or character at i, if there is one */
/** A value, if there is one: what is printed as undefined otherwise */
template<typename T>
std::optional<T> presentIf(bool present, const T& value) {
  return present ? std::optional<T>(value) : std::nullopt;
}

template<typename C>
auto elementAt(const C& container, double index) {
  int i = static_cast<int>(index);
  bool there = index >= 0 && i == index && i < static_cast<int>(container.length());
  if constexpr (requires { container.get_or_default(i); }) {
    using E = std::decay_t<decltype(container.get_or_default(i))>;
    if constexpr (requires(E e) { e.has_value(); }) return there ? container.get_or_default(i) : E{};
    else return there ? std::optional<E>(container.get_or_default(i)) : std::optional<E>();
  } else {
    using E = std::decay_t<decltype(container.charAt(i))>;
    return there ? std::optional<E>(container.charAt(i)) : std::optional<E>();
  }
}

/** The same, for one that may be handed on as nothing */
template<typename C>
auto maybeElementAt(const C& container, double index) {
  int i = static_cast<int>(index);
  using E = std::decay_t<decltype(container.get_or_default(i))>;
  bool there = index >= 0 && i == index && i < static_cast<int>(container.length());
  return there ? Maybe<E>(container.get_or_default(i)) : Maybe<E>();
}

/** `record[key] === undefined` */
template<typename M, typename K>
bool missingKey(const M& map, const K& key) {
  return !map.has(key) || isNothing(map.get(key));
}

} // namespace gs
