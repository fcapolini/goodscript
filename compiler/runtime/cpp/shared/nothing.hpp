#pragma once

/**
 * null and undefined are one value, an empty optional, so which of the two to write is
 * taken from the type: these are for one that says `T | null`, and not `| undefined`
 */

#include <optional>

namespace gs {

template <typename T>
inline String typeOf(const T& value);

template <typename T>
String orNull(const std::optional<T>& value) {
  return value ? String::from(*value) : String("null");
}

template <typename T>
String orNull(const std::optional<std::optional<T>>& value) {
  return value ? orNull(*value) : String("undefined");  // the outer one: nothing was there at all
}

/** typeof of what may be null and not undefined */
template <typename T>
String typeOfOrNull(const T& value) {
  return isNothing(value) ? String("object") : typeOf(value);
}

/** map.get(key) where the map may hold null, which a key it has not got does not give */
template <typename Map, typename Key>
String getOrNull(const Map& map, const Key& key) {
  return map.has(key) ? orNull(map.get(key)) : String("undefined");
}

}  // namespace gs
