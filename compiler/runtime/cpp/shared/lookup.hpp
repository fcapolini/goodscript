#pragma once

// `v[k]` where v is one of several containers (a union): the element at k of whichever it
// holds, as the type the whole expression has. Included after the rest of the runtime.

#include "dynamic.hpp"
#include "truthy.hpp"
#include "union.hpp"
#include <cstdlib>
#include <optional>
#include <string>
#include <type_traits>

namespace gs {

namespace lookup_detail {
/** The key as a number, if it is written as JavaScript writes that number: r['5'] is r[5] */
inline std::optional<double> numberWritten(const String& key) {
  const std::string text = key.toUtf8();
  char* end = nullptr;
  const double number = std::strtod(text.c_str(), &end);
  if (text.empty() || *end != '\0' || !(String::from(number) == key)) return std::nullopt;
  return number;
}

template<typename K>
std::optional<double> asNumber(const K& key) {
  if constexpr (std::is_arithmetic_v<K>) return static_cast<double>(key);
  else return numberWritten(key);
}

/** Gives `found` the entry of that key, or is false */
template<typename K, typename V, typename Asked, typename Found>
bool look(const Map<K, V>& map, const Asked& key, Found&& found) {
  const auto read = [&](const K& held) {
    const V* value = map[held];
    if (value) found(*value);
    return value != nullptr;
  };
  if constexpr (std::is_arithmetic_v<K>) {
    const auto number = asNumber(key);
    return number && read(static_cast<K>(*number));
  } else if constexpr (std::is_arithmetic_v<Asked>) return read(String::from(key));
  else return read(key);
}

/** The same of an array, or of a string, whose elements are its characters */
template<typename C, typename Asked, typename Found>
  requires requires(const C& list) { list.length(); }
bool look(const C& list, const Asked& key, Found&& found) {
  const auto index = asNumber(key);
  if (!index || !(*index >= 0 && *index < static_cast<double>(list.length()))) return false;
  const int i = static_cast<int>(*index);
  if (i != *index) return false;
  if constexpr (requires { list.get_or_default(i); }) found(list.get_or_default(i));
  else found(list.charAt(i));
  return true;
}

/** What a read of what is not there gives, as get_or_default does: an empty element */
template<typename K, typename V> V emptyOf(const Map<K, V>&) { return V{}; }
template<typename C>
  requires requires(const C& list) { list.length(); }
auto emptyOf(const C& list) {
  if constexpr (requires { list.get_or_default(0); }) return std::decay_t<decltype(list.get_or_default(0))>{};
  else return String("");
}

/** Calls f with what a union holds, unless it may be absent and is */
template<typename U, typename F>
void whichever(const U& value, F&& f) {
  if constexpr (requires { value.has_value(); }) {
    if (value) whichever(*value, f);
  } else visit(value, f);
}
}  // namespace lookup_detail

/** `v[k]` */
template<typename T, typename U, typename K>
T readIn(const U& value, const K& key) {
  std::optional<T> out;
  lookup_detail::whichever(value, [&](const auto& held) {
    const bool there = lookup_detail::look(held, key, [&](const auto& element) { out.emplace(refine<T>(element)); });
    if (there) return;
    if constexpr (holdsNothing<T>) out.emplace(T{});
    else out.emplace(refine<T>(lookup_detail::emptyOf(held)));
  });
  return out ? *out : T{};
}

/** `v[k] ?? d`, and v?.[k]: the element, or nothing */
template<typename T, typename U, typename K>
Maybe<T> findIn(const U& value, const K& key) {
  Maybe<T> out{};
  lookup_detail::whichever(value, [&](const auto& held) {
    lookup_detail::look(held, key, [&](const auto& element) { out = Maybe<T>(refine<T>(element)); });
  });
  return out;
}

namespace lookup_detail {
/** The value as an element of the container it goes to, which TypeScript has found that it can be */
template<typename E, typename V>
E asElement(const V& value) {
  if constexpr (std::is_convertible_v<const V&, E>) return value;
  else return refine<E>(value);
}

template<typename K, typename V, typename Asked, typename Value>
void put(const Map<K, V>& map, const Asked& key, const Value& value) {
  if constexpr (std::is_arithmetic_v<K>) {
    if (const auto number = asNumber(key)) map.set(static_cast<K>(*number), asElement<V>(value));
  } else if constexpr (std::is_arithmetic_v<Asked>) map.set(String::from(key), asElement<V>(value));
  else map.set(key, asElement<V>(value));
}
template<typename C, typename Asked, typename Value>
  requires requires(const C& list) { list.length(); }
void put(const C& list, const Asked& key, const Value& value) {
  // (the characters of a string are not written to)
  if constexpr (requires { list.get_or_default(0); }) {
    using E = std::decay_t<decltype(list.get_or_default(0))>;
    if (const auto index = asNumber(key)) list.set(static_cast<int>(*index), asElement<E>(value));
  }
}
}  // namespace lookup_detail

/** `v[k] = value`, which comes to the value */
template<typename U, typename K, typename Value>
Value writeIn(const U& container, const K& key, Value value) {
  lookup_detail::whichever(container, [&](const auto& held) { lookup_detail::put(held, key, value); });
  return value;
}

/** Is there nothing at that key, not even a null? */
template<typename U, typename K>
bool absentIn(const U& value, const K& key) {
  bool there = false;
  const auto look = [&](const auto& held) { there = lookup_detail::look(held, key, [](const auto&) {}); };
  if constexpr (requires { value.valueless_by_exception(); } || requires { value.has_value(); }) lookup_detail::whichever(value, look);
  else look(value);
  return !there;
}

/** `v[k] === undefined` */
template<typename U, typename K>
bool missingIn(const U& value, const K& key) {
  bool there = false;
  lookup_detail::whichever(value, [&](const auto& held) {
    lookup_detail::look(held, key, [&](const auto& element) { there = !isNothing(element); });
  });
  return !there;
}

namespace lookup_detail {
/** What an object said it holds, as the type T that TypeScript has found it to be */
template<typename T, typename Take>
bool asHeld(const AnyObject& value, Take&& take) {
  if constexpr (std::is_same_v<T, AnyObject>) return take(value), true;
  else if constexpr (union_detail::is_optional<T>) return asHeld<typename T::value_type>(value, take);
  else if constexpr (union_detail::is_number<T>) {
    const double* number = value.peek<double>();
    if (number) take(static_cast<T>(*number));
    return number != nullptr;
  } else if constexpr (std::is_pointer_v<T> || union_detail::is_shared<T>) {
    const T found = value.find<T>();
    if (found) take(found);
    return found != nullptr;
  } else {
    const T* found = value.peek<T>();
    if (found) take(*found);
    return found != nullptr;
  }
}
template<typename T> struct HeldAs {
  static T from(const AnyObject& value) {
    std::optional<T> out;
    if constexpr (holdsNothing<T>) {
      if (value.isEmpty()) return T{};
    }
    if constexpr (union_detail::is_optional<T>) return T(HeldAs<typename T::value_type>::from(value));
    else {
      asHeld<T>(value, [&](const auto& held) { out.emplace(held); });
      if (!out) throw std::runtime_error("a value of the object is not of the type it was said to be");
      return *out;
    }
  }
};
template<typename... Ts> struct HeldAs<Union<Ts...>> {
  static Union<Ts...> from(const AnyObject& value) {
    std::optional<Union<Ts...>> out;
    (asHeld<Ts>(value, [&](const auto& held) { out.emplace(held); }) || ...);
    if (!out) throw std::runtime_error("a value of the object is not of the type it was said to be");
    return *out;
  }
};

/** Calls take(key, value) for each property that Object.keys lists, the value as a T */
template<typename T, typename V, typename Take>
void eachOf(const V& value, Take&& take) {
  if constexpr (std::is_same_v<V, String>) {
    for (int i = 0; i < static_cast<int>(value.length()); ++i) take(String::from(i), refine<T>(value.charAt(i)));
  } else if constexpr (std::is_same_v<V, AnyObject>) {
    const auto entries = value.entries();
    for (int i = 0; i < static_cast<int>(entries.length()); ++i) {
      const auto entry = entries.get_or_default(i);
      take(std::get<0>(entry), HeldAs<T>::from(std::get<1>(entry)));
    }
  } else if constexpr (requires { value.has_value(); }) {
    if (value) eachOf<T>(*value, take);
  } else if constexpr (requires { value.valueless_by_exception(); }) {
    gs::visit(value, [&](const auto& held) { eachOf<T>(held, take); });
  } else if constexpr (requires { V::isRecord; }) {
    value.list([&](const auto& key, const auto& held) { take(String::from(key), asElement<T>(held)); });
  } else if constexpr (requires { value.length(); value.get_or_default(0); }) {
    for (int i = 0; i < static_cast<int>(value.length()); ++i) take(String::from(i), asElement<T>(value.get_or_default(i)));
  } else eachOf<T>(AnyObject::of(value), take);
}

/** The same of the keys alone */
template<typename V, typename Take>
void eachKey(const V& value, Take&& take) {
  if constexpr (std::is_same_v<V, String> || requires { value.length(); value.get_or_default(0); }) {
    for (int i = 0; i < static_cast<int>(value.length()); ++i) take(String::from(i));
  } else if constexpr (std::is_same_v<V, AnyObject>) {
    const auto keys = value.keys();
    for (int i = 0; i < static_cast<int>(keys.length()); ++i) take(keys.get_or_default(i));
  } else if constexpr (requires { value.has_value(); }) {
    if (value) eachKey(*value, take);
  } else if constexpr (requires { value.valueless_by_exception(); }) {
    gs::visit(value, [&](const auto& held) { eachKey(held, take); });
  } else if constexpr (requires { V::isRecord; }) {
    value.list([&](const auto& key, const auto&) { take(String::from(key)); });
  } else eachKey(AnyObject::of(value), take);
}
}  // namespace lookup_detail

/** `Object.keys(v)`, of a value that itself knows what it has: one of several types, or of a class that is extended */
template<typename V>
Array<String> keysOf(const V& value) {
  Array<String> out;
  lookup_detail::eachKey(value, [&](const String& key) { out.push(key); });
  return out;
}

/** `Object.values(v)`: T is what any of them may be */
template<typename T, typename V>
Array<T> valuesOf(const V& value) {
  Array<T> out;
  lookup_detail::eachOf<T>(value, [&](const String&, const T& held) { out.push(held); });
  return out;
}

/** `Object.entries(v)` */
template<typename T, typename V>
Array<std::tuple<String, T>> entriesOf(const V& value) {
  Array<std::tuple<String, T>> out;
  lookup_detail::eachOf<T>(value, [&](const String& key, const T& held) { out.push(std::make_tuple(key, held)); });
  return out;
}

}  // namespace gs
